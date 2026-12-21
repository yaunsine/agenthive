"""Multi-agent runtime: streaming LLM tool-loop + zero-config demo engine.

Orchestration strategies
------------------------
* supervisor: the lead agent receives a ``delegate_to_agent`` tool and decides
  which sub-agents to call. Demo mode approximates this with keyword routing.
* pipeline: sub-agents run in configured order; their outputs are fed into the
  lead agent for a final synthesis.
"""
from __future__ import annotations

import ast
import asyncio
import hashlib
import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Awaitable, Callable
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from ..config import DEMO_DELAY
from ..models import McpServer, utcnow
from .graph import AgentGraph, NodeConfig
from .knowledge import format_search_context, search_knowledge, search_summary, split_sentences, tokenize
from .llm import LLMConfig, LLMError, resolve_engine, stream_chat
from .mcp_client import call_server_tool, list_server_tools

logger = logging.getLogger("agenthive.runtime")

EmitFn = Callable[[dict[str, Any]], Awaitable[None]]

MAX_DEPTH = 3
MAX_TOTAL_CALLS = 24
MAX_LLM_STEPS = 6

DEMO_FOOTER = (
    "> 💡 当前内容由内置演示引擎基于规则与知识库检索生成。接入 DeepSeek、通义千问等大模型后，可获得完整的推理与创作能力。"
)

BUILTIN_DEMO_TOOL_NAMES = ["calculator", "current_time", "get_weather", "text_stats"]
TOOL_LABELS = {
    "calculator": "数学计算",
    "current_time": "当前时间",
    "get_weather": "天气查询",
    "text_stats": "文本统计",
}


@dataclass
class AgentResult:
    answer: str
    engine: str
    usage: dict[str, int] = field(default_factory=lambda: {"prompt_tokens": 0, "completion_tokens": 0})
    error: str | None = None


class RunContext:
    def __init__(self, db: Session, emit: EmitFn, *, demo_delay: float | None = None):
        self.db = db
        self.emit_raw = emit
        self.demo_delay = DEMO_DELAY if demo_delay is None else demo_delay
        self.total_calls = 0

    async def emit(self, event: dict[str, Any]) -> None:
        event.setdefault("ts", round(time.time(), 3))
        await self.emit_raw(event)


def _meta(node: NodeConfig, depth: int) -> dict[str, Any]:
    return {"agent_id": node.id, "agent_name": node.name, "agent_emoji": node.emoji, "depth": depth}


async def _emit(ctx: RunContext, node: NodeConfig, depth: int, event_type: str, **payload: Any) -> None:
    await ctx.emit({"type": event_type, **_meta(node, depth), **payload})


def _clip(text: str, limit: int) -> str:
    text = (text or "").strip()
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rstrip() + "…"


def _one_line(text: str, limit: int = 240) -> str:
    return _clip(re.sub(r"\s+", " ", text or "").strip(), limit)


def _today_str() -> str:
    try:
        return datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d")
    except Exception:  # noqa: BLE001
        return datetime.now().strftime("%Y-%m-%d")


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------
async def execute_agent(
    graph: AgentGraph,
    node_id: str,
    user_text: str,
    ctx: RunContext,
    *,
    stream: bool = False,
    depth: int = 0,
    history: list[dict[str, str]] | None = None,
) -> AgentResult:
    node = graph.node(node_id)
    if not node:
        return AgentResult(answer="> ⚠️ 找不到对应的智能体配置。", engine="none", error="missing_agent")

    ctx.total_calls += 1
    if depth > MAX_DEPTH or ctx.total_calls > MAX_TOTAL_CALLS:
        return AgentResult(
            answer="> ⚠️ 子智能体协作层级或调用次数超出上限，已中止本次调用。",
            engine="guard",
            error="limit_exceeded",
        )

    user_text = (user_text or "").strip()
    engine = resolve_engine(ctx.db, node)
    engine_name = "demo" if engine is None else "llm"

    if depth == 0:
        await _emit(
            ctx,
            node,
            depth,
            "status",
            text=("演示引擎正在分析任务…" if engine is None else f"正在调用 {engine.model}…"),
            engine=engine_name,
        )

    try:
        if engine is None:
            return await _run_demo(graph, node, user_text, ctx, stream=stream, depth=depth)

        # --- Real LLM path -------------------------------------------------
        pipeline_results: list[dict[str, Any]] = []
        if node.strategy == "pipeline" and node.children:
            pipeline_results = await _run_pipeline_children(graph, node, user_text, ctx, depth)

        allow_delegate = node.strategy != "pipeline" and bool(node.children)
        return await _run_llm(
            graph,
            node,
            user_text,
            ctx,
            engine=engine,
            stream=stream,
            depth=depth,
            history=history,
            allow_delegate=allow_delegate,
            pipeline_results=pipeline_results,
        )
    except LLMError as exc:
        message = (
            f"> ⚠️ **模型调用失败**：{exc}\n>\n> 请到「模型配置」检查 API Key、Base URL 与模型名称，"
            "或在智能体编辑页切换为演示模式后重试。"
        )
        if stream and depth == 0:
            await _emit(ctx, node, depth, "error", message=str(exc))
        return AgentResult(answer=message, engine=engine_name, error=str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.exception("Agent runtime failure (agent=%s)", node.name)
        message = (
            "> ⚠️ 运行过程中出现异常，请稍后重试。若问题持续，请检查模型配置、MCP 连接或知识库配置。"
        )
        if depth == 0 and stream:
            await _emit(ctx, node, depth, "error", message="运行异常")
        return AgentResult(answer=message, engine=engine_name, error=str(exc) or exc.__class__.__name__)


# ---------------------------------------------------------------------------
# Demo engine
# ---------------------------------------------------------------------------
_GREETING_RE = re.compile(r"^(你好|您好|嗨|哈喽|hello|hi|hey|在吗|早上好|下午好|晚上好|早安)+[\s!！。,.，~～?？]*$", re.I)


def _is_greeting(text: str) -> bool:
    clean = text.strip().lower()
    if len(clean) > 20:
        return False
    return bool(_GREETING_RE.match(clean))


def _greeting_answer(node: NodeConfig, include_footer: bool) -> str:
    base = (node.welcome_message or "").strip()
    if not base:
        base = f"你好，我是 **{node.name}**。{node.description or '很高兴为你服务。'}"
    if node.suggested_prompts:
        base += "\n\n你可以直接告诉我你的目标，也可以试试：\n" + "\n".join(f"- {p}" for p in node.suggested_prompts[:3])
    if include_footer:
        base += "\n\n" + DEMO_FOOTER
    return base


def _select_children(node: NodeConfig, query: str, graph: AgentGraph) -> list[str]:
    q_tokens = set(tokenize(query))
    q_lower = query.lower()
    scored: list[tuple[float, int, str]] = []
    for pos, cid in enumerate(node.children):
        child = graph.node(cid)
        if not child:
            continue
        score = 0.0
        if child.name and child.name.lower() in q_lower:
            score += 10.0
        child_text = f"{child.name} {child.description} {' '.join(child.tags)} {' '.join(child.suggested_prompts[:2])}"
        c_tokens = set(tokenize(child_text))
        overlap = q_tokens & c_tokens
        score += sum(1.2 for t in overlap if len(t) >= 2) + sum(0.25 for t in overlap if len(t) == 1)
        scored.append((score, pos, cid))
    positive = sorted([item for item in scored if item[0] > 0], key=lambda x: (-x[0], x[1]))
    if positive:
        chosen = {cid for _, _, cid in positive[:2]}
        return [cid for cid in node.children if cid in chosen]
    if any(word in query for word in ("团队", "协作", "一起", "分工", "全部")) and node.children:
        return node.children[:2]
    if len(node.children) == 1 and len(query) >= 10:
        return [node.children[0]]
    return []


async def _delegate(
    ctx: RunContext,
    graph: AgentGraph,
    parent: NodeConfig,
    child_id: str,
    task: str,
    depth: int,
    *,
    mode: str,
) -> dict[str, Any]:
    child = graph.node(child_id)
    if not child:
        return {
            "node": NodeConfig(id=child_id, name="未知子智能体", emoji="❓"),
            "answer": "子智能体不存在。",
            "ok": False,
            "summary": "子智能体不存在",
        }
    await _emit(
        ctx,
        parent,
        depth,
        "delegate_start",
        child_id=child.id,
        child_name=child.name,
        child_emoji=child.emoji,
        task=_clip(task, 500),
        mode=mode,
    )
    result = await execute_agent(graph, child.id, task, ctx, stream=False, depth=depth + 1, history=None)
    ok = result.error is None
    summary = _one_line(result.answer, 240)
    await _emit(
        ctx,
        parent,
        depth,
        "delegate_end",
        child_id=child.id,
        child_name=child.name,
        child_emoji=child.emoji,
        ok=ok,
        summary=summary,
        content=_clip(result.answer, 1800),
        engine=result.engine,
    )
    return {"node": child, "answer": result.answer, "ok": ok, "summary": summary}


async def _run_pipeline_children(
    graph: AgentGraph, node: NodeConfig, query: str, ctx: RunContext, depth: int
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    previous: list[tuple[str, str]] = []
    for index, cid in enumerate(node.children):
        child = graph.node(cid)
        if not child:
            continue
        task = f"总任务：{query}\n\n请作为「{child.name}」完成你负责的部分，输出简洁、具体、可直接用于汇总的成果。"
        if previous:
            task += _context_block(previous, limit=600)
        result = await _delegate(ctx, graph, node, cid, task, depth, mode="pipeline")
        results.append(result)
        previous.append((child.name, result["answer"]))
    return results


def _parse_demo_task(text: str) -> tuple[str, str]:
    """Split an internal delegation task into (clean_query, previous_results)."""
    raw = (text or "").strip()
    clean = raw
    previous = ""
    marker = "前序子智能体成果"
    idx = raw.find(marker)
    if idx != -1:
        previous = raw[idx:]
        clean = raw[:idx].strip()
    if "总任务：" in clean:
        clean = clean.split("总任务：", 1)[1].strip()
    lines: list[str] = []
    for line in clean.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith(("请你作为", "请作为", "前序子智能体")):
            continue
        lines.append(stripped)
    cleaned = "\n".join(lines).strip() or raw
    return cleaned, previous


def _context_block(previous: list[tuple[str, str]], limit: int = 700) -> str:
    context_text = "\n\n".join(f"【{name}】\n{_clip(_strip_demo_footer(ans), limit)}" for name, ans in previous)
    return f"\n\n前序子智能体成果（供参考，避免重复）：\n{context_text}"


async def _run_demo(
    graph: AgentGraph, node: NodeConfig, query: str, ctx: RunContext, *, stream: bool, depth: int
) -> AgentResult:
    include_footer = depth == 0
    if depth == 0 and _is_greeting(query):
        answer = _greeting_answer(node, include_footer)
        if stream:
            await _stream_demo_text(ctx, answer, node, depth)
        return AgentResult(
            answer=answer,
            engine="demo",
            usage={"prompt_tokens": 0, "completion_tokens": max(1, len(answer) // 2)},
        )

    # Sub-agents receive a wrapped task (overall goal + role hint + sibling
    # results). The demo engine works on the clean goal and uses sibling
    # results to avoid repeating the same knowledge-base retrieval.
    query, previous_text = _parse_demo_task(query)
    previous_has_kb = bool(previous_text) and ("知识库依据" in previous_text or "—— 来源：" in previous_text)

    children_results: list[dict[str, Any]] = []
    if node.strategy == "pipeline" and node.children:
        children_results = await _run_pipeline_children(graph, node, query, ctx, depth)

    kb_results: list[dict[str, Any]] = []
    kb_errors: list[str] = []
    if node.knowledge_ids and not previous_has_kb:
        await _emit(ctx, node, depth, "status", text="正在检索知识库…")
        await _emit(
            ctx,
            node,
            depth,
            "tool_call",
            kind="kb",
            tool="search_knowledge",
            label="检索知识库",
            arguments={"query": _clip(query, 120), "top_k": 4},
        )
        kb_results, kb_errors = await search_knowledge(ctx.db, node.knowledge_ids, query, top_k=4)
        summary = f"找到 {len(kb_results)} 条相关内容" if kb_results else "未检索到相关内容"
        if kb_errors:
            summary += f"；{len(kb_errors)} 个外部知识库不可用"
        await _emit(
            ctx,
            node,
            depth,
            "tool_result",
            kind="kb",
            tool="search_knowledge",
            label="检索知识库",
            ok=bool(kb_results) or not kb_errors,
            summary=summary,
            results=search_summary(kb_results),
            errors=kb_errors,
        )

    tool_calls = await _demo_mcp_calls(ctx, node, query, depth)

    if node.strategy != "pipeline" and node.children:
        selected = _select_children(node, query, graph)
        previous: list[tuple[str, str]] = []
        for cid in selected:
            child = graph.node(cid)
            if not child:
                continue
            task = (
                f"总任务：{query}\n\n请你作为「{child.name}」，完成你职责范围内的部分，"
                "输出简洁、具体、可直接供主管汇总的成果。"
            )
            if previous:
                task += _context_block(previous)
            result = await _delegate(ctx, graph, node, cid, task, depth, mode="supervisor")
            children_results.append(result)
            previous.append((child.name, result["answer"]))

    answer = _compose_demo_answer(
        node,
        query,
        kb_results=kb_results,
        kb_errors=kb_errors,
        tool_calls=tool_calls,
        children_results=children_results,
        include_footer=include_footer,
    )
    if stream:
        await _stream_demo_text(ctx, answer, node, depth)
    return AgentResult(
        answer=answer,
        engine="demo",
        usage={"prompt_tokens": 0, "completion_tokens": max(1, len(answer) // 2)},
    )


async def _stream_demo_text(ctx: RunContext, text: str, node: NodeConfig, depth: int) -> None:
    step = 3
    for i in range(0, len(text), step):
        await _emit(ctx, node, depth, "token", content=text[i : i + step])
        if ctx.demo_delay > 0:
            await asyncio.sleep(ctx.demo_delay)


def _strip_demo_footer(text: str) -> str:
    lines = [line for line in (text or "").splitlines() if not line.strip().startswith("> 💡 当前内容由内置演示引擎")]
    return "\n".join(lines).strip()


def _extract_kb_points(results: list[dict[str, Any]], query: str, limit: int = 4) -> list[dict[str, str]]:
    q_tokens = set(tokenize(query))
    candidates: list[tuple[float, int, dict[str, str]]] = []
    seen: set[str] = set()
    order = 0
    for rank, res in enumerate(results[:4]):
        for raw in split_sentences(res.get("content") or ""):
            point = re.sub(r"^[#>\-*•\s\d.、)）]+", "", raw).strip()
            point = re.sub(r"\s+", " ", point)
            if len(point) < 16 or point.startswith("|") or set(point) <= set("-|: "):
                continue
            if point.endswith("：") or point.endswith(":"):
                continue
            clipped = _clip(point, 210)
            key = clipped[:40]
            if key in seen:
                continue
            seen.add(key)
            tokens = set(tokenize(clipped))
            score = len(q_tokens & tokens) * 1.4 + (0.4 if rank == 0 else 0.0) + min(len(clipped), 160) / 400
            candidates.append(
                (
                    score,
                    order,
                    {"text": clipped, "doc_name": res.get("doc_name") or "未知文档", "kb_name": res.get("kb_name") or "知识库"},
                )
            )
            order += 1
    candidates.sort(key=lambda x: (-x[0], x[1]))
    picked = candidates[:limit]
    picked.sort(key=lambda x: x[1])
    return [item[2] for item in picked]


def _framework_for(node: NodeConfig, query: str) -> str:
    q = query
    head = f"收到你的问题：「{_clip(q, 80)}」。作为 **{node.name}**，我先给出一个可直接落地的思考框架："
    if any(k in q for k in ("计划", "规划", "安排", "时间表", "复习", "学习", "备考", "择校", "考研", "研究生", "日程", "课表", "打卡")):
        return (
            f"{head}\n\n"
            "### 1. 明确目标与约束\n"
            "- 最终目标是什么？截止时间、每周可用时间和当前基础如何？\n"
            "- 先确定 1 个主目标，再列出 2 个必须守住的底线。\n\n"
            "### 2. 把目标拆成阶段里程碑\n"
            "- **第一阶段（打基础）**：补齐核心知识框架，建立每日固定节奏。\n"
            "- **第二阶段（强输出）**：围绕高频重点做专项训练，每周至少一次模拟或复盘。\n"
            "- **第三阶段（冲刺）**：查漏补缺、限时演练，把错题与薄弱点压缩到最短清单。\n\n"
            "### 3. 一周执行模板\n"
            "- 周一至周五：2 段专注学习（每段 50 分钟）+ 20 分钟复盘；\n"
            "- 周六：整块时间做综合练习或模拟；\n"
            "- 周日：整理错题、更新下周计划，并留出半天休息。\n\n"
            "### 4. 检查点\n"
            "每周日回答三个问题：完成了什么？哪里卡住了？下周只改哪一件事？"
        )
    if any(k in q for k in ("文案", "卖点", "营销", "推广", "标题", "翻译", "多语种", "跨境", "种草")):
        return (
            f"{head}\n\n"
            "### 1. 先锁定受众与场景\n"
            "- 目标用户是谁？他在什么场景下、为什么痛点而购买？\n"
            "- 用一句话写出核心承诺：**帮助谁，在多短时间内，获得什么可感知的结果**。\n\n"
            "### 2. 卖点提炼公式\n"
            "- **场景 + 利益 + 证据**：先说用户能感知的结果，再给参数、认证或真实评价作为支撑。\n"
            "- 主打 1 个核心卖点，搭配 2 个辅助卖点，避免信息过载。\n\n"
            "### 3. 文案结构（AIDA）\n"
            "1. **Attention**：用痛点或反差开场；\n"
            "2. **Interest**：描述使用场景，让用户看到自己；\n"
            "3. **Desire**：给出利益与证据，消除顾虑；\n"
            "4. **Action**：用清晰、低门槛的 CTA 收尾。\n\n"
            "### 4. 本地化检查\n"
            "- 单位、尺码、支付方式与节日节点是否符合目标市场；\n"
            "- 避免绝对化用语与未经证实的功效宣称；\n"
            "- 至少准备 3 个标题版本，用小流量测试后迭代。"
        )
    if any(k in q for k in ("代码", "评审", "review", "重构", "bug", "性能", "安全", "函数", "接口")):
        return (
            f"{head}\n\n"
            "### 1. 正确性与边界\n"
            "- 输入为空、超长、并发、异常路径时行为是否符合预期？\n"
            "- 关键不变量是否被测试覆盖？\n\n"
            "### 2. 安全与稳定性\n"
            "- 外部输入是否校验，SQL/命令/模板是否可能被注入？\n"
            "- 失败时是否能回滚或优雅降级，日志是否足以定位问题？\n\n"
            "### 3. 可维护性\n"
            "- 命名是否表达意图，函数是否只做一件事，重复逻辑能否抽取？\n"
            "- 复杂度是否可控，热点路径是否存在不必要的 I/O 或循环？\n\n"
            "### 4. 评审输出格式\n"
            "- 按 **Blocker / Major / Minor / Nit** 分级；\n"
            "- 每条意见写出：位置、风险、可执行的修改建议；\n"
            "- 先肯定做得好的部分，再给出最关键的 3 条改进项。"
        )
    if any(k in q for k in ("质检", "客服", "投诉", "话术", "服务", "沟通", "对话")):
        return (
            f"{head}\n\n"
            "### 1. 事实还原\n"
            "- 用户的核心诉求、情绪变化与客服的关键回应分别是什么？\n\n"
            "### 2. 标准对照\n"
            "- 开场与身份确认是否清晰；\n"
            "- 是否准确识别需求并给出可执行的解决方案；\n"
            "- 是否体现共情、承担应有责任并守住合规边界；\n"
            "- 是否明确下一步与跟进时间。\n\n"
            "### 3. 改进建议\n"
            "- 先共情再解释，避免使用「这是规定」等对抗性表达；\n"
            "- 用「确认问题 → 给出方案 → 说明时限 → 征询意见」四步收尾；\n"
            "- 针对高频问题沉淀标准话术，但保留个性化表达空间。"
        )
    if any(k in q.replace("研究生", "") for k in ("分析", "研究", "调研", "行业", "市场", "趋势", "机会", "洞察", "竞品")):
        return (
            f"{head}\n\n"
            "### 1. 先把问题定义清楚\n"
            "- 研究对象、时间范围与地域边界分别是什么？\n"
            "- 决策者要用这个结论做什么决定？成功标准是什么？\n\n"
            "### 2. 四个关键分析维度\n"
            "- **现状与规模**：需求从哪里来，市场处于什么阶段，关键数据与口径是否一致。\n"
            "- **驱动因素**：政策、技术、供应链、渠道与用户习惯中，哪些因素正在加速或减速。\n"
            "- **竞争格局**：头部玩家、替代方案与新进入者的优势壁垒分别在哪里。\n"
            "- **风险与不确定性**：列出 3 个最可能推翻结论的假设，并给出验证方式。\n\n"
            "### 3. 建议的交付结构\n"
            "1. 一页纸摘要：3 个核心发现 + 2 个主要风险 + 1 个行动建议；\n"
            "2. 证据附件：每个关键结论至少对应 2 个独立信息来源；\n"
            "3. 下一步验证清单：明确负责人、时间节点与判断标准。"
        )
    return (
        f"{head}\n\n"
        "### 1. 明确目标\n"
        "- 你希望最终得到什么结果？给出一句话的成功标准。\n"
        "- 有哪些时间、预算或范围上的限制？\n\n"
        "### 2. 收集关键信息\n"
        "- 列出已知事实、待验证假设与仍然缺失的信息。\n"
        "- 优先补齐会改变决策的那 20% 信息。\n\n"
        "### 3. 形成备选方案\n"
        "- 至少给出 2 个可选路径，并比较收益、成本与风险。\n"
        "- 选择阻力最小、可逆性最好的下一步先行动。\n\n"
        "### 4. 执行与复盘\n"
        "- 把下一步拆成 24 小时内可以开始的小任务；\n"
        "- 约定检查点，根据反馈快速调整。"
    )


def _compose_demo_answer(
    node: NodeConfig,
    query: str,
    *,
    kb_results: list[dict[str, Any]],
    kb_errors: list[str],
    tool_calls: list[dict[str, Any]],
    children_results: list[dict[str, Any]],
    include_footer: bool,
) -> str:
    sections: list[str] = []
    if children_results:
        sections.append(
            f"已调度 **{len(children_results)}** 个子智能体协作完成本次任务，以下是「{node.name}」汇总后的成果："
        )
        for item in children_results:
            child: NodeConfig = item["node"]
            body = _strip_demo_footer(item["answer"])
            sections.append(f"### {child.emoji} {child.name}\n{body}")

    points = _extract_kb_points(kb_results, query) if kb_results else []
    if points:
        lines = ["### 知识库依据", "以下要点检索自已连接的知识库，建议正式使用前核对原文："]
        for i, p in enumerate(points, 1):
            lines.append(f"{i}. {p['text']} —— 来源：《{p['doc_name']}》（{p['kb_name']}）")
        sections.append("\n".join(lines))

    if tool_calls:
        lines = ["### 工具调用结果"]
        for tc in tool_calls:
            icon = "✅" if tc["ok"] else "⚠️"
            lines.append(f"- {icon} **{tc['label']}**（`{tc['tool']}`）：{tc['output']}")
        sections.append("\n".join(lines))

    if not sections:
        sections.append(_framework_for(node, query))
    elif children_results:
        sections.append(
            "### 下一步建议\n"
            "- 核对关键事实与数据来源，确认口径与时效性；\n"
            "- 把结论拆解为可执行清单，明确负责人和时间节点；\n"
            "- 先小范围验证，再根据反馈迭代方案。"
        )

    if kb_errors:
        sections.append("> 部分外部知识库暂时不可用：" + "；".join(kb_errors))
    if include_footer:
        sections.append(DEMO_FOOTER)
    return "\n\n".join(sections)


# ---------------------------------------------------------------------------
# Demo MCP heuristics (built-in toolkit)
# ---------------------------------------------------------------------------
_KNOWN_CITIES = [
    "北京", "上海", "广州", "深圳", "杭州", "成都", "重庆", "武汉", "西安", "南京", "苏州", "天津",
    "长沙", "郑州", "青岛", "厦门", "福州", "济南", "合肥", "昆明", "沈阳", "大连", "哈尔滨", "长春",
    "南昌", "贵阳", "南宁", "海口", "太原", "石家庄", "兰州", "银川", "西宁", "乌鲁木齐", "拉萨",
    "呼和浩特", "香港", "澳门", "台北", "新加坡", "东京", "纽约", "伦敦", "巴黎",
]


def _extract_expression(text: str) -> str | None:
    normalized = (
        text.replace("（", "(")
        .replace("）", ")")
        .replace("×", "*")
        .replace("÷", "/")
        .replace("^", "**")
    )
    candidates = re.findall(r"[0-9(][0-9\s+\-*/().,%]*", normalized)
    best: str | None = None
    for cand in sorted(candidates, key=len, reverse=True):
        expr = cand.strip().strip(",，").rstrip("+-*/% ").strip()
        if len(expr) < 3 or not re.search(r"\d", expr) or not re.search(r"[+\-*/%]", expr):
            continue
        if not re.search(r"[0-9)]$", expr):
            continue
        # Avoid treating a date range such as "2025-2026" as arithmetic.
        if re.fullmatch(r"\d{4}\s*-\s*\d{4}", expr):
            continue
        try:
            ast.parse(expr, mode="eval")
        except SyntaxError:
            continue
        best = expr
        break
    return best


def _extract_weather_city(text: str) -> str | None:
    for city in _KNOWN_CITIES:
        if city in text:
            return city
    match = re.search(r"(?:查|查询|看看|问一下)?\s*([\u4e00-\u9fa5]{2,5}?)(?:今天|明天|现在|今日|的)?天气", text)
    if match:
        city = re.sub(r"^(帮我|请|查一下|查询|看看|想知道)", "", match.group(1))
        if city and city not in {"今天", "明天", "现在", "这里", "那里", "什么", "怎么"}:
            return city
    return None


def _available_demo_tools(ctx: RunContext, node: NodeConfig) -> dict[str, tuple[McpServer, int]]:
    available: dict[str, tuple[McpServer, int]] = {}
    for item in node.mcp_servers:
        try:
            sid = int(item["server_id"])
        except (TypeError, ValueError, KeyError):
            continue
        server = ctx.db.get(McpServer, sid)
        if not server:
            continue
        cached = server.tools_cache_json or []
        if cached:
            names = [t.get("name") for t in cached if isinstance(t, dict)]
        elif server.is_builtin:
            names = list(BUILTIN_DEMO_TOOL_NAMES)
        else:
            names = []
        selected = item.get("tools")
        for name in names:
            if not name:
                continue
            if selected is not None and name not in selected:
                continue
            if name in TOOL_LABELS and name not in available:
                available[name] = (server, sid)
    return available


async def _demo_mcp_calls(ctx: RunContext, node: NodeConfig, query: str, depth: int) -> list[dict[str, Any]]:
    available = _available_demo_tools(ctx, node)
    if not available:
        return []
    calls: list[dict[str, Any]] = []
    called: set[str] = set()

    async def invoke(tool_name: str, arguments: dict[str, Any]) -> None:
        if tool_name in called or tool_name not in available:
            return
        called.add(tool_name)
        server, _sid = available[tool_name]
        label = TOOL_LABELS[tool_name]
        await _emit(
            ctx,
            node,
            depth,
            "tool_call",
            kind="mcp",
            tool=tool_name,
            label=label,
            server=server.name,
            arguments=arguments,
        )
        output, is_error = await call_server_tool(server, tool_name, arguments)
        output = output.strip()
        await _emit(
            ctx,
            node,
            depth,
            "tool_result",
            kind="mcp",
            tool=tool_name,
            label=label,
            server=server.name,
            ok=not is_error,
            summary=_clip(output, 320),
            output=_clip(output, 3000),
        )
        calls.append(
            {
                "tool": tool_name,
                "label": label,
                "server": server.name,
                "arguments": arguments,
                "output": output,
                "ok": not is_error,
            }
        )

    # calculator
    expr = _extract_expression(query)
    if expr and "calculator" in available:
        await invoke("calculator", {"expression": expr})

    # weather
    if "天气" in query and "get_weather" in available:
        city = _extract_weather_city(query)
        if city:
            date = "明天" if "明天" in query else "今天"
            await invoke("get_weather", {"city": city, "date": date})

    # current time
    if "current_time" in available and re.search(
        r"(现在|当前|今天).{0,8}(几点|时间|日期|几号|星期几|周几)|几点钟?|现在时间|当前时间|今天星期几|今天几号",
        query,
    ):
        tz = "UTC" if "UTC" in query.upper() else "Asia/Shanghai"
        await invoke("current_time", {"timezone": tz})

    # text stats
    if "text_stats" in available and any(k in query for k in ("字数", "多少字", "字符数", "文本统计", "朗读时间", "统计一下这段")):
        target = ""
        quote = re.search(r"[「“\"']([^」”\"']{2,})[」”\"']", query)
        if quote:
            target = quote.group(1)
        elif "：" in query or ":" in query:
            target = re.split(r"[：:]", query, maxsplit=1)[1].strip()
        if not target:
            target = query
        await invoke("text_stats", {"text": target})

    return calls


# ---------------------------------------------------------------------------
# Real LLM tool loop
# ---------------------------------------------------------------------------
def _safe_tool_name(server_id: int, raw_name: str, used: set[str]) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", raw_name)[:38].strip("_") or "tool"
    base = f"mcp_{server_id}_{cleaned}"[:60]
    candidate = base
    if candidate in used:
        suffix = hashlib.md5(f"{server_id}:{raw_name}".encode()).hexdigest()[:4]
        candidate = f"{base[:55]}_{suffix}"
    index = 2
    while candidate in used:
        candidate = f"{base[:54]}_{index}"
        index += 1
    used.add(candidate)
    return candidate


async def _build_llm_runtime(
    ctx: RunContext,
    graph: AgentGraph,
    node: NodeConfig,
    allow_delegate: bool,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], list[str]]:
    tools: list[dict[str, Any]] = []
    mapping: dict[str, dict[str, Any]] = {}
    notices: list[str] = []
    used_names: set[str] = set()

    if node.knowledge_ids:
        name = "search_knowledge"
        used_names.add(name)
        tools.append(
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": "检索当前智能体已挂载的知识库，返回与问题最相关的原文片段与来源。涉及专业知识、内部资料或事实依据时，先调用本工具再回答。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "query": {"type": "string", "description": "检索关键词或问题"},
                            "top_k": {"type": "integer", "description": "返回条数，1-8，默认 4"},
                        },
                        "required": ["query"],
                    },
                },
            }
        )
        mapping[name] = {"kind": "kb"}

    for link in node.mcp_servers:
        try:
            server_id = int(link["server_id"])
        except (KeyError, TypeError, ValueError):
            continue
        server = ctx.db.get(McpServer, server_id)
        if not server:
            notices.append("有 MCP 服务已被删除，已自动跳过。")
            continue
        cached = server.tools_cache_json or []
        if not cached:
            try:
                cached = await list_server_tools(server)
                server.tools_cache_json = cached
                server.last_status = "ok"
                server.last_error = ""
                server.last_connected_at = utcnow()
            except Exception as exc:  # noqa: BLE001
                notices.append(f"MCP 服务「{server.name}」暂时无法连接：{_clip(str(exc), 120)}")
                continue
        selected = link.get("tools")
        for tool in cached:
            if not isinstance(tool, dict) or not tool.get("name"):
                continue
            raw_name = tool["name"]
            if selected is not None and raw_name not in selected:
                continue
            safe_name = _safe_tool_name(server_id, raw_name, used_names)
            description = (tool.get("description") or f"{server.name} 提供的工具").strip()
            description = _clip(description, 500)
            schema = tool.get("input_schema") or {"type": "object", "properties": {}}
            if not isinstance(schema, dict) or schema.get("type") != "object":
                schema = {"type": "object", "properties": {}}
            schema.setdefault("properties", {})
            tools.append(
                {
                    "type": "function",
                    "function": {
                        "name": safe_name,
                        "description": f"[MCP 服务：{server.name}] {description}",
                        "parameters": schema,
                    },
                }
            )
            mapping[safe_name] = {"kind": "mcp", "server_id": server_id, "raw_name": raw_name}

    if allow_delegate and node.children:
        labels: dict[str, str] = {}
        lines = []
        used_labels: set[str] = set()
        for cid in node.children:
            child = graph.node(cid)
            if not child:
                continue
            label = child.name
            if label in used_labels:
                label = f"{child.name}（{child.id}）"
            used_labels.add(label)
            labels[label] = cid
            lines.append(f"- {label}：{_clip(child.description or '暂无描述', 160)}")
        if labels:
            enum = list(labels.keys())
            name = "delegate_to_agent"
            used_names.add(name)
            tools.append(
                {
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": "将子任务委派给下属子智能体并获取它的成果。可用子智能体：\n"
                        + "\n".join(lines)
                        + "\n复杂任务可以先拆解，再按需委派给一个或多个子智能体。",
                        "parameters": {
                            "type": "object",
                            "properties": {
                                "agent": {"type": "string", "enum": enum, "description": "要委派的子智能体名称"},
                                "task": {"type": "string", "description": "清晰、具体、可独立执行的子任务说明"},
                            },
                            "required": ["agent", "task"],
                        },
                    },
                }
            )
            mapping[name] = {"kind": "delegate", "labels": labels}

    return tools, mapping, notices


def _system_prompt(
    node: NodeConfig,
    *,
    has_kb_tool: bool,
    has_mcp_tools: bool,
    allow_delegate: bool,
    pipeline_results: list[dict[str, Any]] | None,
) -> str:
    base = (node.system_prompt or "").strip() or f"你是「{node.name}」。{node.description}"
    today = _today_str()
    base = base.replace("{current_date}", today).replace("{agent_name}", node.name).replace("{agent_description}", node.description)
    notes = [
        "## 运行环境与协作说明",
        f"- 当前日期：{today}（Asia/Shanghai）。",
        f"- 你的身份是「{node.name}」。" + (f"角色定位：{node.description}" if node.description else ""),
        "- 默认使用简体中文回答，除非用户明确要求其他语言。回答应准确、具体，并使用清晰的 Markdown 结构。",
        "- 不要编造工具结果、数据或来源；不确定时请明确说明。",
    ]
    if has_kb_tool:
        notes.append("- 你已连接知识库检索工具 search_knowledge。涉及专业知识、资料依据或事实核查时，先检索再回答，并在关键结论后注明来源文档名。")
    if has_mcp_tools:
        notes.append("- 你可以调用已连接的 MCP 工具。请根据工具的参数说明传入合法参数；若工具返回错误，请如实说明并尝试其他可行方式。")
    if allow_delegate:
        notes.append(
            "- 你是主管智能体，可使用 delegate_to_agent 将子任务委派给子智能体。先判断任务需要哪些能力，再按需委派；"
            "收到子智能体结果后，请整合成一份完整、连贯的最终答复。简单问题可以直接回答，不必强行委派。"
        )
    if pipeline_results:
        notes.append("- 子智能体已按流水线顺序完成各自任务，成果见下方。请整合、去重、补充后直接回答用户，不要再次委派。")
    system = base + "\n\n" + "\n".join(notes)
    if pipeline_results:
        chunks = []
        for item in pipeline_results:
            child: NodeConfig = item["node"]
            chunks.append(f"### {child.emoji} {child.name}\n{_clip(_strip_demo_footer(item['answer']), 3500)}")
        system += (
            "\n\n## 子智能体协作结果（流水线）\n"
            "以下是前序子智能体的输出，请以其为素材完成最终答复（保留关键细节，去掉重复内容）：\n\n"
            + "\n\n".join(chunks)
        )
    return system


async def _run_llm(
    graph: AgentGraph,
    node: NodeConfig,
    query: str,
    ctx: RunContext,
    *,
    engine: LLMConfig,
    stream: bool,
    depth: int,
    history: list[dict[str, str]] | None,
    allow_delegate: bool,
    pipeline_results: list[dict[str, Any]] | None = None,
) -> AgentResult:
    tools, mapping, notices = await _build_llm_runtime(ctx, graph, node, allow_delegate)
    for notice in notices:
        await _emit(ctx, node, depth, "notice", text=notice)

    system = _system_prompt(
        node,
        has_kb_tool="search_knowledge" in mapping,
        has_mcp_tools=any(m.get("kind") == "mcp" for m in mapping.values()),
        allow_delegate=allow_delegate,
        pipeline_results=pipeline_results,
    )
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for item in (history or [])[-12:]:
        role = item.get("role")
        content = item.get("content")
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": str(content)[:4000]})
    messages.append({"role": "user", "content": query})

    usage = {"prompt_tokens": 0, "completion_tokens": 0}

    for step in range(MAX_LLM_STEPS):
        step_tools = tools if (tools and step < MAX_LLM_STEPS - 1) else None
        content = ""
        tool_calls: list[dict[str, Any]] = []
        async for chunk in stream_chat(engine, messages, step_tools):
            if chunk["type"] == "token":
                if stream and depth == 0:
                    await _emit(ctx, node, depth, "token", content=chunk["content"])
            elif chunk["type"] == "done":
                content = chunk.get("content") or ""
                tool_calls = chunk.get("tool_calls") or []
                for key in ("prompt_tokens", "completion_tokens"):
                    usage[key] += int((chunk.get("usage") or {}).get(key) or 0)
        if usage["prompt_tokens"] == 0:
            usage["prompt_tokens"] = max(1, len(system + query) // 2)
        if usage["completion_tokens"] == 0 and content:
            usage["completion_tokens"] = max(1, len(content) // 2)

        if not tool_calls:
            final = (content or "").strip()
            if not final:
                final = "抱歉，我暂时没有生成有效回复，请换一种说法或补充一些背景信息后再试。"
                if stream and depth == 0:
                    await _emit(ctx, node, depth, "token", content=final)
            return AgentResult(answer=final, engine="llm", usage=usage)

        normalized_calls = []
        for idx, call in enumerate(tool_calls):
            fn = call.get("function") or {}
            arguments = fn.get("arguments") or "{}"
            if not isinstance(arguments, str):
                arguments = json.dumps(arguments, ensure_ascii=False)
            normalized_calls.append(
                {
                    "id": call.get("id") or f"call_{step}_{idx}",
                    "type": "function",
                    "function": {"name": fn.get("name") or "", "arguments": arguments},
                }
            )
        messages.append({"role": "assistant", "content": content or "", "tool_calls": normalized_calls})

        for call in normalized_calls:
            fn = call["function"]
            name = fn["name"]
            call_id = call["id"]
            raw_args = fn["arguments"]
            try:
                args = json.loads(raw_args or "{}")
                if not isinstance(args, dict):
                    args = {}
            except json.JSONDecodeError:
                args = {}
            meta = mapping.get(name)
            if not meta:
                result_text = f"错误：不存在名为 {name} 的工具。"
                messages.append({"role": "tool", "tool_call_id": call_id, "name": name, "content": result_text})
                continue

            kind = meta["kind"]
            if kind == "kb":
                q = str(args.get("query") or query).strip()[:500] or query
                try:
                    top_k = max(1, min(8, int(args.get("top_k") or 4)))
                except (TypeError, ValueError):
                    top_k = 4
                await _emit(
                    ctx, node, depth, "tool_call", kind="kb", tool="search_knowledge",
                    label="检索知识库", arguments={"query": q, "top_k": top_k},
                )
                results, errors = await search_knowledge(ctx.db, node.knowledge_ids, q, top_k=top_k)
                summary = f"找到 {len(results)} 条相关内容" if results else "未检索到相关内容"
                if errors:
                    summary += f"；{len(errors)} 个外部知识库不可用"
                await _emit(
                    ctx, node, depth, "tool_result", kind="kb", tool="search_knowledge", label="检索知识库",
                    ok=bool(results) or not errors, summary=summary, results=search_summary(results), errors=errors,
                )
                result_text = format_search_context(results)
                if errors:
                    result_text += "\n\n注意：" + "；".join(errors)
                messages.append(
                    {"role": "tool", "tool_call_id": call_id, "name": name, "content": _clip(result_text, 8000)}
                )

            elif kind == "mcp":
                server = ctx.db.get(McpServer, meta["server_id"])
                raw_name = meta["raw_name"]
                if not server:
                    result_text = "错误：MCP 服务已不存在。"
                    messages.append({"role": "tool", "tool_call_id": call_id, "name": name, "content": result_text})
                    continue
                label = TOOL_LABELS.get(raw_name, raw_name)
                await _emit(
                    ctx, node, depth, "tool_call", kind="mcp", tool=raw_name, label=label,
                    server=server.name, arguments=args,
                )
                output, is_error = await call_server_tool(server, raw_name, args)
                output = output.strip()
                await _emit(
                    ctx, node, depth, "tool_result", kind="mcp", tool=raw_name, label=label, server=server.name,
                    ok=not is_error, summary=_clip(output, 320), output=_clip(output, 3000),
                )
                result_text = output if not is_error else f"工具返回错误：{output}"
                messages.append(
                    {"role": "tool", "tool_call_id": call_id, "name": name, "content": _clip(result_text, 8000)}
                )

            elif kind == "delegate":
                labels: dict[str, str] = meta["labels"]
                agent_arg = str(args.get("agent") or "").strip()
                child_id = labels.get(agent_arg)
                if not child_id:
                    lower_map = {k.lower(): v for k, v in labels.items()}
                    child_id = lower_map.get(agent_arg.lower())
                if not child_id:
                    for label, cid in labels.items():
                        if agent_arg and (agent_arg in label or label in agent_arg):
                            child_id = cid
                            break
                task = str(args.get("task") or "").strip()
                if not child_id or not task:
                    result_text = "委派失败：请提供可用的子智能体名称（agent）和具体任务（task）。"
                    messages.append({"role": "tool", "tool_call_id": call_id, "name": name, "content": result_text})
                    continue
                child_result = await _delegate(ctx, graph, node, child_id, task, depth, mode="supervisor")
                result_text = child_result["answer"]
                if not child_result["ok"]:
                    result_text = f"（子智能体返回了错误）\n{result_text}"
                messages.append(
                    {"role": "tool", "tool_call_id": call_id, "name": name, "content": _clip(result_text, 8000)}
                )

    fallback = "抱歉，任务步骤较多，本次未能收敛出最终答案。请尝试把问题拆小一些，或减少同时启用的工具后重试。"
    if stream and depth == 0:
        await _emit(ctx, node, depth, "token", content=fallback)
    return AgentResult(answer=fallback, engine="llm", usage=usage)
