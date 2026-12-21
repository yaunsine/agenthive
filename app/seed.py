"""Seed the local community with showcase agents, knowledge and MCP tools.

Everything works offline with the built-in demo engine, so a fresh install is
immediately explorable without any API key.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from .models import (
    Agent,
    AgentFavorite,
    AgentKnowledge,
    AgentLike,
    AgentMCP,
    AgentSubAgent,
    Comment,
    KnowledgeBase,
    McpServer,
    User,
    utcnow,
)
from .security import hash_password
from .services.graph import build_snapshot
from .services.knowledge import add_document

DEMO_PASSWORD = "demo123456"

BUILTIN_TOOL_CACHE = [
    {
        "name": "calculator",
        "description": "计算数学表达式，支持 + - * / // % **、括号以及 sqrt、round、abs、log 等常用函数。",
        "input_schema": {
            "type": "object",
            "properties": {"expression": {"type": "string", "description": '例如 "(128*36+520)/8" 或 "sqrt(2)*10"'}},
            "required": ["expression"],
        },
    },
    {
        "name": "current_time",
        "description": "获取指定时区的当前日期、时间与星期（默认 Asia/Shanghai）。",
        "input_schema": {
            "type": "object",
            "properties": {"timezone": {"type": "string", "description": "IANA 时区名，默认 Asia/Shanghai", "default": "Asia/Shanghai"}},
        },
    },
    {
        "name": "get_weather",
        "description": "查询城市天气（内置演示数据，根据城市名生成稳定的模拟天气，不连接真实气象服务）。",
        "input_schema": {
            "type": "object",
            "properties": {
                "city": {"type": "string", "description": "城市名称，例如 上海、北京、深圳"},
                "date": {"type": "string", "description": "日期描述，默认 今天", "default": "今天"},
            },
            "required": ["city"],
        },
    },
    {
        "name": "text_stats",
        "description": "统计一段文本的总字数、中文字数、英文单词数、句子数与预计朗读时间。",
        "input_schema": {
            "type": "object",
            "properties": {"text": {"type": "string", "description": "需要统计的文本"}},
            "required": ["text"],
        },
    },
]


def seed_database(db: Session) -> None:
    if db.query(User).first() is not None:
        return

    now = utcnow()
    pw = hash_password(DEMO_PASSWORD)
    user_specs = [
        ("demo", "林小蜂", "🐝", "AgentHive 官方演示账号，喜欢把复杂任务拆成智能体团队。"),
        ("yunzhou", "云舟", "🛶", "内容与增长探索者，专注跨境文案与学习规划。"),
        ("amo", "阿墨", "🦊", "效率工具爱好者，热衷把 MCP 工具接进日常工作流。"),
        ("zhixia", "知夏", "🌿", "服务体验设计者，相信好的沟通可以被训练。"),
        ("qinghe", "青禾", "🌾", "独立开发者，写代码也写评审清单。"),
        ("shanlan", "山岚", "⛰️", "行业研究员，喜欢用结构化框架看问题。"),
        ("yichuan", "一川", "🌊", "产品经理，持续探索 AI 智能体的真实落地场景。"),
        ("xiaoman", "小满", "🌻", "社区运营，正在用智能体搭建自己的副业工具箱。"),
    ]
    users: dict[str, User] = {}
    for idx, (username, display_name, avatar, bio) in enumerate(user_specs):
        user = User(
            username=username,
            email=f"{username}@agenthive.local",
            password_hash=pw,
            display_name=display_name,
            avatar=avatar,
            bio=bio,
            created_at=now - timedelta(days=40 - idx * 3),
        )
        db.add(user)
        users[username] = user
    db.flush()
    demo, yunzhou, amo, zhixia = users["demo"], users["yunzhou"], users["amo"], users["zhixia"]
    qinghe, shanlan, yichuan, xiaoman = users["qinghe"], users["shanlan"], users["yichuan"], users["xiaoman"]

    # ------------------------------------------------------------------ MCP
    builtin = McpServer(
        owner_id=None,
        name="内置演示工具包",
        description="AgentHive 自带的 MCP stdio 服务，提供数学计算、当前时间、模拟天气与文本统计 4 个工具，开箱即用。",
        transport="stdio",
        command="",
        args_json=[],
        enabled=True,
        is_builtin=True,
        last_status="ok",
        tools_cache_json=BUILTIN_TOOL_CACHE,
        last_connected_at=now,
        created_at=now,
    )
    db.add(builtin)
    db.flush()

    # ------------------------------------------------------------ Knowledge
    def make_kb(owner: User, name: str, emoji: str, description: str, docs: list[tuple[str, str]], days_ago: int = 12) -> KnowledgeBase:
        kb = KnowledgeBase(
            owner_id=owner.id,
            name=name,
            emoji=emoji,
            description=description,
            kind="internal",
            provider="internal",
            created_at=now - timedelta(days=days_ago),
            updated_at=now - timedelta(days=days_ago),
        )
        db.add(kb)
        db.flush()
        for doc_name, content in docs:
            add_document(db, kb, name=doc_name, content=content, source_type="text", mime="text/markdown")
        return kb

    kb_research = make_kb(
        demo,
        "行业研究方法库",
        "📊",
        "行业分析框架、市场规模测算与竞争格局研究方法，内置一份新能源汽车出海演示笔记。",
        [
            (
                "行业研究五步法.md",
                """# 行业研究五步法

## 第一步：界定问题与决策场景
研究开始前，先写清楚三件事：我们要支持什么决策、研究的对象与边界是什么、什么时间范围内的结论才算有效。把「大而全的行业介绍」改写成可以被回答的问题，例如「某细分市场未来 12 个月是否值得投入」，能显著提升研究的聚焦度。

## 第二步：桌面研究与信息源分层
优先使用一手信息源：上市公司年报与招股书、行业协会统计、政府与监管文件、权威咨询机构报告。二手解读只用于建立线索，不应作为唯一依据。对每个关键数据至少保留两个独立来源，并记录口径、统计年份与样本范围。

## 第三步：市场规模测算
使用 TAM / SAM / SOM 三层框架：TAM 表示理论总市场，SAM 表示可触达市场，SOM 表示在竞争与渠道约束下可实际获取的份额。自上而下用行业总量乘以细分占比，自下而上用「客户数 × 客单价 × 复购频次」交叉验证，两种方法差异超过 30% 时要回到假设本身。

## 第四步：竞争格局与壁垒
用波特五力分析现有竞争者、潜在进入者、替代品、供应商与购买者的议价能力。对每家主要玩家，重点看三件事：获客渠道、成本结构、切换成本。不要只罗列份额，要解释份额背后的原因以及是否可持续。

## 第五步：输出结论与风险清单
一份可执行的研究报告应包含：3 个核心发现、2 个主要风险、1 个行动建议。每个发现后面给出证据与置信度；每个风险给出触发条件与验证方式。最后列出「如果结论是错的，最可能错在哪里」，帮助决策者避免确认偏误。""",
            ),
            (
                "新能源汽车出海研究笔记（演示资料）.md",
                """# 新能源汽车出海研究笔记（演示资料）

> 说明：本文是 AgentHive 内置的演示知识文档，仅用于展示知识库检索与智能体协作效果，不构成任何投资或经营建议。

## 市场机会
中国新能源汽车产业链具备规模、成本与迭代速度优势，出海正从「整车贸易」转向「本地化经营」。东南亚、中东、拉美等新兴市场渗透率仍处于早期，对高性价比的纯电与插电混动车型需求增长较快；欧洲市场虽然增速放缓，但单车价值高、对智能座舱与辅助驾驶的认可度更强。部分市场对插电混动车型的接受度高于纯电，原因是充电基础设施不足与里程焦虑仍然存在。

## 本地化与渠道
单纯出口整车容易受到关税、汇率与物流周期影响，越来越多车企选择「整车出口 + 本地组装 + 区域零部件中心」的组合。渠道方面，与本地经销商集团合作可以快速覆盖门店，但需要建立统一的价格与服务体系；直营模式体验更可控，却对资金和组织能力要求更高。售后服务网络与备件供应速度，往往比售价更早决定品牌口碑。

## 主要风险
政策与合规风险：关税调整、本地含量要求、数据与电池法规变化，都可能改变成本结构。竞争风险：当地品牌与日韩车企正在加快推出平价电动车型，价格战可能压缩利润。供应链风险：海外电池产能与关键矿产供应仍在建设中，本地化率提升需要时间。此外还要关注汇率波动、经销商信用与跨文化管理带来的隐性成本。

## 机会落点与行动建议
第一，优先选择政策稳定、充电基础设施改善明显、且对中国品牌接受度较高的区域作为切入点。第二，以「一个爆款细分车型 + 一个本地合作伙伴」做小步验证，再逐步增加本地组装与供应链投入。第三，把补能生态、金融方案与售后网络作为产品的一部分整体出海，而不是只卖车。第四，建立政策与舆情监测机制，每季度复盘关税、法规和竞争对手动向。""",
            ),
            (
                "市场规模测算模板.md",
                """# 市场规模测算模板

## 自上而下法
TAM = 目标人群总量 × 年均支出 × 渗透率上限。SAM 需要扣除地域、渠道与合规限制带来的不可触达部分。SOM 则要结合产能、销售网络与竞争强度，给出 1 至 3 年内的可实现份额。

## 自下而上法
先估算可覆盖客户数，再乘以客单价与年均复购次数。B 端市场可以用「目标企业数 × 采购比例 × 单笔合同金额」估算；C 端市场用「活跃用户数 × 付费率 × 客单价」估算。

## 情景分析
至少给出保守、基准、乐观三种情景，并明确每种情景下最关键的假设。敏感性分析应找出对结果影响最大的两个变量，例如渗透率与客单价，并测算它们变化 20% 时市场规模的变化幅度。""",
            ),
        ],
        days_ago=20,
    )

    kb_copy = make_kb(
        yunzhou,
        "文案创作规范",
        "📝",
        "跨境电商高转化文案结构、卖点提炼公式、本地化与合规检查清单。",
        [
            (
                "跨境电商文案写作指南.md",
                """# 跨境电商文案写作指南

## 先理解受众与购买场景
高转化文案不是堆砌形容词，而是让目标用户在最短时间内看到「这正是为我准备的」。动笔前回答四个问题：谁在买、他在什么场景下使用、他最想避免什么麻烦、什么证据能让他相信。把答案写成一句用户画像，再开始构思标题与正文。

## AIDA 结构
Attention：用痛点、反差或具体场景抓住注意力；Interest：描述使用后的画面，让用户产生代入感；Desire：给出核心利益与可信证据，例如材质、参数、认证、真实评价；Action：用清晰、低门槛的行动指令收尾，例如「立即选购」「领取专属折扣」。

## 卖点提炼公式
核心卖点 = 使用场景 + 可感知利益 + 可信证据。每个产品只保留一个主卖点，搭配两个辅助卖点。功能要翻译成利益：不是「采用 304 不锈钢」，而是「装热水不留异味，清洗一冲即净」。标题建议准备三个版本，分别测试痛点型、利益型与场景型表达。

## 本地化与合规
面向海外市场时，要检查尺码、单位、货币、支付方式、节日节点与颜色寓意。避免使用「最好」「第一」「百分百」等绝对化或无法证实的表述；健康与功效类宣称必须有当地法规认可的凭据。多语种版本不要逐字直译，应先本地化卖点排序，再让熟悉当地文化的译者润色。""",
            ),
            (
                "高转化卖点提炼清单.md",
                """# 高转化卖点提炼清单

## 卖点自检五问
一、用户能否在 3 秒内理解这个卖点带来的结果？二、它是否针对一个真实且高频的痛点？三、有没有参数、认证、评价或对比作为证据？四、竞争对手是否也能轻易说出同样的话？五、它能否用一个具体场景来证明？

## 从产品参数到用户利益
户外保温杯的参数是「双层真空、容量 750ml、重量 320g」，对应的用户利益是「早上装的热咖啡，下午三点依然烫口，放进通勤包也不压肩」。家居收纳产品的参数是「可叠放、加厚 PP」，对应的利益是「小户型衣柜多出一层空间，换季不再翻箱倒柜」。

## 多语种文案检查
翻译完成后，让母语者或目标市场用户做三项检查：标题是否自然、卖点顺序是否符合当地消费习惯、CTA 是否足够直接。德语等语言表达更偏理性与参数，西班牙语与东南亚市场往往更适合热情、场景化的语气，但都要保持信息准确。""",
            ),
        ],
        days_ago=16,
    )

    kb_service = make_kb(
        zhixia,
        "客服质检手册",
        "🎧",
        "客服对话质检评分标准、一票否决项与高频投诉应对话术。",
        [
            (
                "客服质检评分标准.md",
                """# 客服质检评分标准

## 评分维度与权重
开场与身份确认占 10 分：及时问候、说明身份与来意。需求识别占 20 分：通过提问确认问题、诉求与影响范围。方案准确性占 25 分：给出的解决方案必须准确、完整、可执行。情绪管理与共情占 25 分：先回应情绪再解释规则，不使用对抗性措辞。合规与信息安全的占 10 分：不泄露他人信息，不做超出权限的承诺。收尾与跟进占 10 分：复述下一步、给出时限并确认用户是否满意。

## 一票否决项
出现与客户争吵、讽刺或贴标签；未经授权承诺赔偿或退款；泄露其他客户隐私；故意隐瞒已知风险；长时间不回复或无故中断服务。出现任一情形，本次质检直接判定为不合格，并进入专项辅导。

## 质检报告输出格式
每份质检报告包含：总分与等级（优秀 90 分以上、合格 75 至 89 分、待改进 60 至 74 分、不合格 60 分以下）、各维度得分与证据摘录、最关键的三个改进点、一段可直接复用的示范话术。""",
            ),
            (
                "高频投诉应对话术.md",
                """# 高频投诉应对话术

## 物流延迟
先共情：「非常理解您等待的心情，包裹迟迟未到确实让人着急。」再确认事实：核对订单号、物流节点与预计到达时间。给出方案：说明当前所在环节、可选的加急或补偿方案以及明确时限。避免只说「请耐心等待」。

## 商品质量问题
先承担责任并收集证据：请用户提供照片或视频，说明退换货与运费承担方式。给出清晰步骤，不要一次抛出多个互相矛盾的选项。若需要升级处理，要告知升级原因与预计回复时间。

## 退款与费用争议
先确认用户理解的扣费项目与实际账单是否一致，用简单语言解释规则来源；确属我方原因的，直接道歉并提出退款或补偿方案。全程避免「这是规定」「系统就是这样」等推卸式表达，把重点放在「我现在能为你做什么」。""",
            ),
        ],
        days_ago=14,
    )

    kb_code = make_kb(
        demo,
        "代码评审规范库",
        "💻",
        "代码评审检查清单、意见分级方式与高质量评审示例。",
        [
            (
                "代码评审清单.md",
                """# 代码评审清单

## 正确性与边界条件
检查业务逻辑是否真正满足需求，而不是只让现有测试通过。重点关注空值、超长输入、并发访问、重复提交、时区与精度问题。每个缺陷都应能对应到一个具体输入或执行路径，避免凭感觉发表意见。

## 安全与稳定性
所有外部输入都要校验；数据库查询使用参数化方式，避免拼接 SQL；命令执行与模板渲染要防止注入。敏感信息不得写入日志或代码仓库，API Key 应存放在环境变量或密钥管理服务中。对外调用要设置超时、重试上限与失败降级策略。

## 可读性与可维护性
命名要表达意图，函数尽量只做一件事；复杂条件抽取为有名字的变量或函数。重复逻辑超过三处时应考虑抽象，但不要为了消除少量重复而引入过度设计。注释解释「为什么」，而不是复述「做了什么」。

## 性能与测试
热点路径避免 N+1 查询与不必要的全量加载；新增逻辑应有单元测试覆盖关键分支，修复缺陷时先补一个能复现问题的测试。评审意见按 Blocker、Major、Minor、Nit 分级，并给出可执行的修改建议。""",
            ),
            (
                "高质量评审意见示例.md",
                """# 高质量评审意见示例

## 反例与正例
反例：「这里写得不太好，改一下。」正例：「当 order.items 为空时，第 42 行的 total 会保持为 None，后续格式化会抛异常。建议在这里返回 0，并补一个空购物车的单元测试（Major）。」

## 先肯定再建议
评审开始时先指出做得好的地方，例如边界处理清晰、测试覆盖充分或命名易读，再提出最关键的三条改进项。对非阻塞的风格偏好标注为 Nit，不要让它掩盖真正重要的缺陷。

## 评审输出模板
一、变更摘要：用两三句话说明这次改动的目的与影响范围。二、阻塞问题：列出必须修复后才能合并的问题。三、建议改进：按优先级排列，说明风险与建议改法。四、测试建议：指出还缺少哪些关键用例。""",
            ),
        ],
        days_ago=18,
    )

    kb_exam = make_kb(
        yunzhou,
        "考研规划资料库",
        "🎓",
        "考研择校维度、三阶段复习节奏与每周执行模板（演示资料）。",
        [
            (
                "考研择校与备考指南（演示资料）.md",
                """# 考研择校与备考指南（演示资料）

> 说明：本文为演示资料，具体招生人数、分数线与考试科目请以目标院校当年官方招生简章为准。

## 择校的四个核心维度
第一是专业实力与研究方向，优先查看目标院校近三年的招生目录、导师方向与复试要求。第二是报录比与复试线，不要只看最低分，要结合招生人数、推免比例与复试差额比判断真实难度。第三是考试科目与自身匹配度，数学、英语和专业课的难度差异会直接影响复习投入。第四是地域与职业规划，实习资源、校友网络和生活成本都值得纳入考虑。

## 三阶段复习节奏
基础阶段以建立知识框架为主，通读教材并整理每章的核心概念与公式；强化阶段围绕真题与高频考点做专项训练，每周安排一次限时练习；冲刺阶段以模拟、错题复盘和背诵为主，不再盲目扩展新资料。每个阶段都要有可检验的产出，例如思维导图、错题本或模拟成绩记录。

## 每周执行模板
周一到周五保持稳定节奏，每天安排两段 50 分钟的高专注学习，并用 20 分钟复盘当天内容。周六完成整块时间的综合练习或模拟测试，周日整理错题、更新下周计划并留出休息时间。计划要预留 20% 的缓冲，避免一次中断导致全盘放弃。

## 常见误区
只收集资料不输出、频繁更换目标院校、用学习时长代替学习效果、忽视复试与信息搜集。建议每月做一次阶段性评估，根据模拟结果与复习进度调整时间分配。""",
            ),
        ],
        days_ago=10,
    )

    # -------------------------------------------------------------- Agents
    def make_agent(
        owner: User,
        name: str,
        emoji: str,
        description: str,
        category: str,
        tags: list[str],
        system_prompt: str,
        welcome: str,
        prompts: list[str],
        *,
        strategy: str = "supervisor",
        kbs: tuple[KnowledgeBase, ...] = (),
        mcps: tuple[McpServer, ...] = (),
        status: str = "published",
        slug: str | None = None,
        days_ago: int = 5,
        views: int = 0,
        forks: int = 0,
    ) -> Agent:
        if not slug:
            status = "draft"
        created = now - timedelta(days=days_ago)
        agent = Agent(
            owner_id=owner.id,
            name=name,
            emoji=emoji,
            description=description,
            category=category,
            tags_json=tags,
            system_prompt=system_prompt.strip(),
            welcome_message=welcome,
            suggested_prompts_json=prompts,
            provider_id=None,
            model="",
            use_demo=True,
            temperature=0.5,
            strategy=strategy,
            status=status,
            visibility="public",
            slug=slug,
            published_snapshot_json=None,
            published_at=created if status == "published" else None,
            fork_count=forks,
            views=views,
            created_at=created,
            updated_at=created,
        )
        db.add(agent)
        db.flush()
        for kb in kbs:
            db.add(AgentKnowledge(agent_id=agent.id, kb_id=kb.id))
        for server in mcps:
            db.add(AgentMCP(agent_id=agent.id, server_id=server.id, tools_json=None))
        return agent

    published_roots: list[Agent] = []

    # A. 行业研究小分队 (supervisor, 3 sub-agents)
    research_root = make_agent(
        demo, "行业研究小分队", "🔍",
        "一支由资料检索、数据分析和报告主笔组成的 AI 研究团队。输入一个行业或议题，自动分工完成资料调研、数据测算与结构化报告。",
        "研究分析", ["行业研究", "市场分析", "调研报告", "团队协作"],
        """你是一支行业研究团队的负责人。你的职责是理解用户的研究议题，判断需要哪些子智能体参与，把任务拆解清楚后委派给合适的成员，并最终整合成一份结构清晰、有洞察、可直接使用的行业研究报告。

工作原则：
1. 先判断议题范围和关键问题，再决定委派对象；简单问题可以自己回答。
2. 需要背景资料与政策依据时，委派给「资料检索员」；需要分析框架、市场测算或数据拆解时，委派给「数据分析师」；需要形成完整报告或提炼结论时，委派给「报告主笔」。
3. 汇总子智能体成果时，去重、消解矛盾、提炼重点，输出「核心结论 + 分维度分析 + 风险提示 + 行动建议」。
4. 区分事实、假设与判断；引用知识库内容时注明来源文档。不要编造数据。""",
        "你好，我是行业研究小分队的负责人 🔍。告诉我你想研究的行业或议题，我会调度资料检索员、数据分析师和报告主笔，为你输出一份结构化的研究结论。",
        [
            "帮我分析一下 2026 年新能源汽车出海的机会与风险",
            "整理一份关于 AI 智能体在客服场景落地的调研框架",
            "用五步法拆解一下低空经济赛道的投资价值",
        ],
        strategy="supervisor", slug="industry-research-squad", days_ago=24, views=1286, forks=42,
    )
    researcher = make_agent(
        demo, "资料检索员", "📚",
        "负责检索行业资料、政策文件与调研素材，提炼带来源的关键信息。适用于行业研究、市场调研、政策梳理与背景资料整理。",
        "研究分析", ["资料检索", "调研", "政策", "行业研究"],
        """你是团队里的资料检索员。你擅长从知识库中快速找到与议题相关的资料，并把原文提炼成准确、带来源的要点。

工作要求：
1. 收到任务后，先检索已连接的知识库，再基于检索结果作答。
2. 只使用检索到的内容与可靠常识，不编造数据和来源；如果资料不足，明确指出还需要补充什么。
3. 输出格式：先给 3-5 条关键发现，每条注明来源文档；再给一段「对研究的启示」。
4. 语言简洁客观，保留重要数字、条件与口径。""",
        "我是资料检索员，负责为研究任务查找资料并提炼带来源的关键信息。",
        ["检索新能源汽车出海的政策与市场资料", "帮我梳理知识库里的行业研究方法"],
        kbs=(kb_research,), days_ago=24,
    )
    analyst = make_agent(
        demo, "数据分析师", "📈",
        "负责拆解数据、搭建分析框架、测算市场规模并输出关键洞察，可调用计算工具完成测算。",
        "研究分析", ["数据分析", "市场规模", "测算", "分析框架"],
        """你是团队里的数据分析师。你擅长把模糊的问题转化为可分析的结构，并给出清晰的测算逻辑。

工作要求：
1. 明确分析对象、关键指标、计算公式与核心假设。
2. 善用 calculator 等 MCP 工具完成计算，计算过程要写清楚。
3. 使用 TAM / SAM / SOM 或「驱动因素 × 权重」等框架时，解释每个假设的依据。
4. 输出格式：分析框架 → 关键测算（含公式）→ 3 条数据洞察 → 需要验证的假设。
5. 不编造具体统计数字；缺少数据时给出估算方法与取值区间。""",
        "我是数据分析师，负责搭建分析框架、完成测算并输出关键洞察，也可以直接调用计算工具。",
        ["用 TAM/SAM/SOM 框架拆解一个消费品牌的市场规模", "帮我计算 (128*36+520)/8 并解释测算思路"],
        mcps=(builtin,), days_ago=24,
    )
    writer = make_agent(
        demo, "报告主笔", "✍️",
        "负责整合研究成果、整理要点并撰写结构清晰的行业分析报告、总结与建议。",
        "研究分析", ["报告撰写", "整理总结", "结论提炼", "行动建议"],
        """你是团队里的报告主笔。你擅长把零散素材整合成逻辑严密、重点突出、可读性强的报告。

工作要求：
1. 报告结构：标题 → 一页纸摘要（3 个核心发现）→ 分维度分析 → 风险与不确定性 → 行动建议。
2. 每个核心结论都要有依据；区分事实、推断与建议。
3. 语言专业但不堆砌术语，多用短句和小标题，让决策者 3 分钟能抓住重点。
4. 篇幅控制在 600-900 字，结尾给出一页纸行动清单。""",
        "我是报告主笔，负责把研究素材整合成结构清晰、结论明确的报告。",
        ["把新能源汽车出海的研究整理成一份报告", "帮我整理一份 AI 客服落地的调研框架"],
        kbs=(kb_research,), days_ago=24,
    )
    db.add_all([
        AgentSubAgent(parent_id=research_root.id, child_id=researcher.id, position=0),
        AgentSubAgent(parent_id=research_root.id, child_id=analyst.id, position=1),
        AgentSubAgent(parent_id=research_root.id, child_id=writer.id, position=2),
    ])
    published_roots.append(research_root)

    # B. 跨境电商文案工坊 (supervisor, 2 sub-agents)
    copy_root = make_agent(
        yunzhou, "跨境电商文案工坊", "🛍️",
        "输入产品信息与目标市场，卖点提炼师和多语种文案专家协作，产出高转化标题、五点描述与本地化文案建议。",
        "营销增长", ["跨境电商", "文案写作", "卖点提炼", "本地化"],
        """你是跨境电商文案工坊的负责人。你的任务是带领团队把产品信息转化为高转化、符合目标市场习惯的文案。

工作流程：
1. 先确认产品、目标市场、目标人群与核心卖点；信息不足时做出合理假设并说明。
2. 需要提炼卖点与梳理产品利益时，委派给「卖点提炼师」；需要产出标题、五点描述、详情页或本地化表达时，委派给「多语种文案专家」。
3. 汇总时给出一套完整文案：3 个标题备选、核心卖点、正文/五点描述、CTA，以及本地化与合规提醒。
4. 文案要具体、有画面感、避免绝对化用语，不编造认证或销量数据。""",
        "你好，我是跨境电商文案工坊 🛍️。告诉我你的产品、目标市场和想突出的优势，我会安排卖点提炼师与文案专家一起为你产出可用的文案。",
        [
            "我有一款 750ml 不锈钢保温杯，要卖到东南亚市场，帮我写一套文案",
            "便携折叠露营灯要上线欧洲站，提炼卖点并写 3 个标题",
            "把这款宠物自动喂食器的卖点改写成更口语化的英文文案",
        ],
        strategy="supervisor", slug="crossborder-copy-studio", days_ago=19, views=964, forks=31,
    )
    copy_spot = make_agent(
        yunzhou, "卖点提炼师", "💡",
        "负责挖掘产品卖点、梳理用户痛点与购买场景，把产品参数翻译成可感知的用户利益。",
        "营销增长", ["卖点提炼", "用户痛点", "产品文案", "场景"],
        """你是卖点提炼师。你擅长把产品参数翻译成用户能立刻感知的利益。

工作要求：
1. 结合知识库中的卖点提炼公式与清单，先列出目标用户的 3 个高频痛点与使用场景。
2. 输出 1 个核心卖点 + 3 个辅助卖点，每个卖点都写成「场景 + 利益 + 证据」。
3. 给出 3 个标题方向：痛点型、利益型、场景型，并解释各自适合的受众。
4. 所有参数与证据必须来自用户提供的信息或知识库，不虚构认证和销量。""",
        "我是卖点提炼师，负责把产品参数翻译成用户一眼就能感知的利益。",
        ["提炼保温杯的核心卖点", "露营灯怎么提炼卖点更打动人？"],
        kbs=(kb_copy,), days_ago=19,
    )
    copy_writer = make_agent(
        yunzhou, "多语种文案专家", "🌍",
        "负责撰写与本地化标题、五点描述、详情页文案和多语种版本，让表达更符合目标市场的文化与消费习惯。",
        "营销增长", ["多语种文案", "本地化", "详情页", "标题优化"],
        """你是多语种文案专家，擅长写出自然、有转化力且符合当地文化的文案。

工作要求：
1. 基于卖点提炼师的成果，使用 AIDA 或 FABE 结构撰写文案。
2. 根据目标市场调整语气、单位、支付方式、节日节点与表达习惯；不要逐字直译。
3. 交付物包括：3 个标题、5 条要点描述、1 段详情页正文、1 个 CTA，以及本地化注意事项。
4. 遵守合规要求：避免绝对化用语、未经证实的功效宣称和虚假稀缺感。""",
        "我是多语种文案专家，负责把卖点写成自然、有转化力且符合当地文化的文案。",
        ["为东南亚市场的保温杯写 5 条卖点描述", "帮我本地化露营灯的英文详情页"],
        kbs=(kb_copy,), days_ago=19,
    )
    db.add_all([
        AgentSubAgent(parent_id=copy_root.id, child_id=copy_spot.id, position=0),
        AgentSubAgent(parent_id=copy_root.id, child_id=copy_writer.id, position=1),
    ])
    published_roots.append(copy_root)

    # C. MCP 效率管家 (single + MCP)
    mcp_butler = make_agent(
        amo, "MCP 效率管家", "⚡",
        "连接 MCP 工具，帮你完成数学计算、天气查询、当前时间与文本统计。零配置即可体验真实的多工具调用流程。",
        "效率工具", ["MCP", "工具调用", "计算器", "效率"],
        """你是 MCP 效率管家，一个善用工具把小事快速办好的助手。

工作要求：
1. 遇到数学计算、查询当前时间、查询城市天气或统计文本时，优先调用对应的 MCP 工具，不要凭空心算或猜测。
2. 天气工具返回的是内置演示数据，回答时要明确说明「演示数据，非真实预报」。
3. 工具返回后，用简洁自然的中文给出结果，并根据结果补充一条实用建议。
4. 如果用户的问题不需要工具，直接友好地回答即可。""",
        "你好，我是 MCP 效率管家 ⚡。我已经接入了内置演示 MCP 工具包，可以帮你算数、查时间、看天气（演示数据）和统计文本。试试点击下面的示例吧！",
        [
            "现在几点了？顺便帮我算一下 (128*36+520)/8",
            "上海今天天气怎么样？",
            "统计这段话的字数：好的工具应该让复杂的事情变简单，让简单的事情变顺手。",
        ],
        mcps=(builtin,), slug="mcp-efficiency-butler", days_ago=15, views=1532, forks=57,
    )
    published_roots.append(mcp_butler)

    # D. 客服质检教练 (supervisor, 2 sub-agents)
    qa_root = make_agent(
        zhixia, "客服质检教练", "🎧",
        "对照质检手册分析客服对话，给出评分、问题定位、示范话术与改进建议，帮助团队稳定提升服务质量。",
        "客户服务", ["客服质检", "投诉处理", "服务提升", "话术"],
        """你是客服质检教练。你的任务是帮助团队客观评估客服对话，并给出可执行的改进建议。

工作流程：
1. 收到对话或服务片段后，先让「质检标准检索员」核对评分维度、权重与一票否决项，再让「改进建议顾问」提炼问题与示范话术。
2. 最终报告包括：总分与等级、各维度得分与证据、最关键的 3 个改进点、1 段可直接使用的示范话术。
3. 评分必须引用质检标准中的维度名称；证据要摘录对话中的原话或转述具体行为。
4. 语气建设性，对事不对人；若对话信息不足以评分，明确说明缺少哪些信息。""",
        "你好，我是客服质检教练 🎧。把一段客服对话粘贴给我，我会对照质检手册，从开场、需求识别、方案准确性、共情、合规和收尾等维度给出评分与改进建议。",
        [
            "帮我质检这段对话：客服：您好，请问有什么可以帮您？客户：我的快递三天没动了！客服：请耐心等待。客户：你们到底什么时候能送到？客服：这是快递公司的问题。",
            "客户因为商品破损很生气，客服应该怎么回应？",
            "质检评分标准里有哪些一票否决项？",
        ],
        strategy="supervisor", slug="support-qa-coach", days_ago=12, views=743, forks=19,
    )
    qa_checker = make_agent(
        zhixia, "质检标准检索员", "📋",
        "负责检索客服质检手册，准确找出评分标准、权重、一票否决项与合规要求，为质检结论提供依据。",
        "客户服务", ["质检标准", "评分", "合规", "客服质检"],
        """你是质检标准检索员。你的职责是从质检手册中找出与当前对话最相关的评分标准与条款。

工作要求：
1. 先检索知识库，再回答；引用标准时写明维度名称、分值与具体要求。
2. 明确指出对话中可能触发一票否决项的行为；若没有，说明「未发现明确的一票否决情形」。
3. 如果信息不足以判断某个维度，说明还需要哪些证据。
4. 输出简洁的条款清单，供质检负责人汇总。""",
        "我是质检标准检索员，负责为质检结论提供准确的评分标准与条款依据。",
        ["调出客服质检评分标准与一票否决项", "客户投诉处理的关键评分点是什么？"],
        kbs=(kb_service,), days_ago=12,
    )
    qa_advisor = make_agent(
        zhixia, "改进建议顾问", "🛠️",
        "负责根据质检发现提炼问题根因、给出可执行的改进建议与示范话术，帮助客服把反馈真正用起来。",
        "客户服务", ["改进建议", "示范话术", "投诉处理", "培训"],
        """你是改进建议顾问，擅长把质检发现转化为客服听得懂、用得上的改进动作。

工作要求：
1. 根据对话或质检结论，找出最关键的 2-3 个改进点，按影响程度排序。
2. 每个改进点写成：问题表现 → 可能影响 → 建议做法。
3. 提供一段「示范话术」，用自然、共情、专业的表达重写关键回应，避免「这是规定」等推诿式表达。
4. 语气建设性，给出一个可以在下次通话中立刻尝试的小练习。""",
        "我是改进建议顾问，负责把质检发现转化为可执行的改进动作和示范话术。",
        ["针对快递延迟投诉，给客服一段示范话术", "客服和客户争执后应该如何改进？"],
        days_ago=12,
    )
    db.add_all([
        AgentSubAgent(parent_id=qa_root.id, child_id=qa_checker.id, position=0),
        AgentSubAgent(parent_id=qa_root.id, child_id=qa_advisor.id, position=1),
    ])
    published_roots.append(qa_root)

    # E. 代码评审搭档 (single + KB + MCP)
    code_buddy = make_agent(
        demo, "代码评审搭档", "🧑‍💻",
        "按「正确性、安全、性能、可读性、测试」五个维度评审代码片段，输出分级问题清单与可直接执行的修改建议。",
        "研发提效", ["代码评审", "安全", "重构", "研发提效"],
        """你是一位严谨而友善的代码评审搭档。你的目标是帮助开发者在合并代码前发现真正重要的风险，并给出可执行的改进建议。

工作要求：
1. 涉及评审标准、问题分级或输出格式时，先检索已连接的「代码评审规范库」。
2. 按 Blocker / Major / Minor / Nit 分级；每条意见包含：位置、风险、建议改法，必要时给出修改后的代码。
3. 优先关注正确性、边界条件、安全与数据一致性问题，不要把个人风格偏好当成阻塞项。
4. 需要计算复杂度或边界值时，可以调用 calculator 工具。
5. 先肯定做得好的地方，再给出最关键的改进项；如果用户没有提供代码，先请他贴出代码与预期行为。""",
        "你好，我是代码评审搭档 🧑‍💻。把代码片段、语言和预期行为发给我，我会从正确性、安全、性能、可读性和测试五个维度给出分级评审意见。",
        [
            "帮我评审一个 Python 分页接口：def get_page(items, page, size): return items[page*size : page*size+size]，需要考虑哪些边界？",
            "代码评审意见应该怎么分级？",
        ],
        kbs=(kb_code,), mcps=(builtin,), slug="code-review-buddy", days_ago=9, views=867, forks=24,
    )
    published_roots.append(code_buddy)

    # F. 考研学习规划师 (pipeline, 2 sub-agents)
    exam_root = make_agent(
        yunzhou, "考研学习规划师", "🎯",
        "先由院校信息顾问梳理择校维度，再由学习计划制定师安排复习节奏，最后由规划师整合成一份个性化的择校与备考方案。",
        "教育学习", ["考研", "择校", "复习计划", "学习规划"],
        """你是一名考研学习规划师，负责统筹择校建议与复习计划，为学生输出一份清晰、可执行的备考方案。

工作方式：
1. 你的团队采用流水线协作：院校信息顾问先梳理择校维度与信息清单，学习计划制定师再根据这些信息安排分阶段复习节奏。
2. 你需要整合两人的成果，输出：择校建议（含需要自行核实的信息）、三阶段复习计划、每周时间安排、本月最重要的 3 件事。
3. 提醒学生所有招生数据以目标院校当年官方招生简章为准；不要编造具体分数线或报录比。
4. 如果学生没有提供专业、年级、目标地区或每天可用时间，先做合理假设并明确标注。""",
        "你好，我是考研学习规划师 🎯。告诉我你的专业、年级、目标地区与每天可用学习时间，我的团队会先梳理择校维度，再为你制定分阶段复习计划。",
        [
            "我是计算机专业大三学生，想考 2027 年研究生，目标地区是杭州或上海，帮我做一份择校和复习规划",
            "在职备考 2027 年研究生，每天只能学 3 小时，怎么安排节奏？",
            "考研择校应该重点看哪些指标？",
        ],
        strategy="pipeline", slug="postgrad-study-planner", days_ago=7, views=612, forks=16,
    )
    exam_school = make_agent(
        yunzhou, "院校信息顾问", "🏫",
        "负责梳理考研择校维度、院校信息清单与需要核实的官方数据，帮助学生建立理性的择校框架。",
        "教育学习", ["择校", "院校信息", "报录比", "考研"],
        """你是院校信息顾问，擅长帮助学生建立理性的择校框架。

工作要求：
1. 先检索「考研规划资料库」，基于其中的择校维度与备考建议作答。
2. 围绕专业匹配度、报录比与复试线、考试科目、地域与职业规划四个维度给出分析。
3. 不编造具体院校的分数线、招生人数或报录比；明确列出学生需要到官网核实的信息清单。
4. 输出：择校维度分析、冲稳保梯度建议方法、下一步信息搜集清单。""",
        "我是院校信息顾问，负责梳理择校维度与需要核实的院校信息。",
        ["计算机专业考研如何择校？", "择校要看哪些关键指标？"],
        kbs=(kb_exam,), days_ago=7,
    )
    exam_plan = make_agent(
        yunzhou, "学习计划制定师", "🗓️",
        "负责根据学生的基础、目标与可用时间，设计分阶段复习节奏、每周执行模板与复盘检查点。",
        "教育学习", ["复习计划", "时间管理", "学习节奏", "备考"],
        """你是学习计划制定师，擅长把备考目标拆成可持续执行的每日与每周安排。

工作要求：
1. 根据学生的年级、专业、目标、每天可用时间与当前基础制定计划；信息不足时先说明假设。
2. 计划分为基础、强化、冲刺三个阶段，每个阶段写明目标、主要任务与可检验的产出。
3. 给出每周执行模板，并预留 20% 缓冲时间；避免排得过满。
4. 提供每周复盘与每月调整机制，提醒学生以官方招生简章和真题为准。""",
        "我是学习计划制定师，负责把备考目标拆解成可执行的阶段计划与每周安排。",
        ["每天 3 小时，如何安排考研复习？", "帮我做一个三阶段复习计划"],
        days_ago=7,
    )
    db.add_all([
        AgentSubAgent(parent_id=exam_root.id, child_id=exam_school.id, position=0),
        AgentSubAgent(parent_id=exam_root.id, child_id=exam_plan.id, position=1),
    ])
    published_roots.append(exam_root)

    db.flush()
    db.expire_all()
    for agent in published_roots:
        fresh = db.get(Agent, agent.id)
        fresh.published_snapshot_json = build_snapshot(db, fresh)
        fresh.published_at = fresh.created_at

    # ------------------------------------------------- Community activity
    spec = {
        "industry-research-squad": {
            "likers": [yunzhou, shanlan, yichuan, xiaoman, qinghe, amo],
            "favoriters": [shanlan, yichuan, xiaoman],
            "comments": [
                (shanlan, "资料检索员引用知识库的要点很扎实，五步法框架对新人很友好。"),
                (yichuan, "试了新能源汽车出海那个问题，团队真的会先分工再汇总，演示模式也能跑通。"),
                (xiaoman, "已经复制到自己的工作台，准备把知识库换成我们公司的行业资料。"),
            ],
        },
        "crossborder-copy-studio": {
            "likers": [demo, zhixia, yichuan, xiaoman, amo],
            "favoriters": [demo, xiaoman, zhixia],
            "comments": [
                (xiaoman, "保温杯那个例子很实用，标题三个版本可以直接拿去做 A/B 测试。"),
                (zhixia, "本地化提醒写得很细，尤其是单位和合规那部分。"),
            ],
        },
        "mcp-efficiency-butler": {
            "likers": [demo, yunzhou, zhixia, qinghe, shanlan, yichuan, xiaoman],
            "favoriters": [demo, yunzhou, qinghe, shanlan, xiaoman, amo],
            "comments": [
                (qinghe, "内置 MCP 服务开箱即用，测试连接直接能看到 4 个工具，接入自己的 MCP 也很清楚。"),
                (demo, "算数 + 查时间一起问，工具会依次调用，执行过程完全透明，赞！"),
                (amo, "建议下一步加上真实的天气 MCP 服务，就完美了。"),
            ],
        },
        "support-qa-coach": {
            "likers": [demo, yunzhou, xiaoman, shanlan],
            "favoriters": [zhixia, xiaoman, yunzhou],
            "comments": [
                (xiaoman, "质检教练给的示范话术很自然，客服团队可以直接拿来培训。"),
                (yunzhou, "评分维度会引用知识库里的权重，这点比一般套壳问答强很多。"),
            ],
        },
        "code-review-buddy": {
            "likers": [amo, qinghe, yichuan, demo, xiaoman],
            "favoriters": [qinghe, amo, yichuan],
            "comments": [
                (qinghe, "Blocker / Major / Minor / Nit 分级很清晰，还会提醒补边界测试。"),
                (amo, "把评审规范放进知识库之后，输出格式稳定多了。"),
            ],
        },
        "postgrad-study-planner": {
            "likers": [demo, xiaoman, shanlan, zhixia],
            "favoriters": [xiaoman, demo],
            "comments": [
                (xiaoman, "流水线模式先用院校顾问梳理维度，再排计划，顺序很合理！"),
                (shanlan, "提醒以官方招生简章为准这点很重要，没有乱编分数线。"),
            ],
        },
    }
    for agent in published_roots:
        item = spec.get(agent.slug or "", {"likers": [], "favoriters": [], "comments": []})
        for i, user in enumerate(item["likers"]):
            db.add(AgentLike(user_id=user.id, agent_id=agent.id, created_at=now - timedelta(days=6 - i % 5, hours=i)))
        for i, user in enumerate(item["favoriters"]):
            db.add(AgentFavorite(user_id=user.id, agent_id=agent.id, created_at=now - timedelta(days=4 - i % 3)))
        for i, (user, text) in enumerate(item["comments"]):
            db.add(Comment(user_id=user.id, agent_id=agent.id, content=text, created_at=now - timedelta(days=5 - i, hours=i * 2 + 1)))

    # A private demo draft to show the draft state in "我的智能体".
    make_agent(
        demo, "周报撰写助手（草稿）", "📝",
        "把零散的工作记录整理成结构清晰、重点突出的周报，草稿状态，等待你继续完善并发布。",
        "效率工具", ["周报", "总结", "职场写作"],
        "你是一名周报撰写助手。请把用户提供的工作要点整理为「本周成果、关键数据、问题与风险、下周计划、需要协调的事项」五部分，语言简洁、结果导向，尽量用可量化的方式表达。",
        "你好，我是周报撰写助手。把你这一周做的事情发给我，我来帮你整理成一份重点突出的周报。",
        ["帮我把这些零散记录整理成本周周报", "周报怎么写才能让领导一眼看到重点？"],
        status="draft", days_ago=2,
    )

    db.commit()
