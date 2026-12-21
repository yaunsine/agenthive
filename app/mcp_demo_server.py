"""Built-in demo MCP server (stdio).

Run standalone for debugging:
    python -m app.mcp_demo_server

It intentionally avoids printing to stdout so the stdio JSON-RPC stream stays clean.
"""
from __future__ import annotations

import ast
import hashlib
import json
import math
import operator
import re
from datetime import datetime
from zoneinfo import ZoneInfo

from mcp.server.fastmcp import FastMCP

mcp = FastMCP(
    "AgentHive Demo Toolkit",
    instructions="一组零配置的演示工具：计算、时间、天气（模拟数据）与文本统计。",
)

_BIN_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY_OPS = {ast.UAdd: operator.pos, ast.USub: operator.neg}
_FUNCS = {
    "sqrt": math.sqrt,
    "abs": abs,
    "round": round,
    "min": min,
    "max": max,
    "log": math.log,
    "log10": math.log10,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "ceil": math.ceil,
    "floor": math.floor,
}
_CONSTANTS = {"pi": math.pi, "e": math.e}


def _safe_eval(node: ast.AST):
    if isinstance(node, ast.Expression):
        return _safe_eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN_OPS:
        left = _safe_eval(node.left)
        right = _safe_eval(node.right)
        if isinstance(node.op, ast.Pow) and (abs(right) > 100 or abs(left) > 1e6):
            raise ValueError("指数或底数过大")
        return _BIN_OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
        return _UNARY_OPS[type(node.op)](_safe_eval(node.operand))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS:
        if node.keywords:
            raise ValueError("函数不支持关键字参数")
        args = [_safe_eval(arg) for arg in node.args]
        return _FUNCS[node.func.id](*args)
    if isinstance(node, ast.Name) and node.id in _CONSTANTS:
        return _CONSTANTS[node.id]
    raise ValueError("表达式包含不支持的语法")


def _format_number(value) -> str:
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            raise ValueError("计算结果不是有效数字")
        if abs(value - round(value)) < 1e-10 and abs(value) < 1e15:
            return str(int(round(value)))
        return f"{value:.10g}"
    return str(value)


@mcp.tool()
def calculator(expression: str) -> str:
    """计算数学表达式，支持 + - * / // % **、括号以及 sqrt、round、abs、log 等常用函数。

    Args:
        expression: 例如 "(128*36+520)/8" 或 "sqrt(2)*10"。
    """
    normalized = (
        expression.replace("×", "*")
        .replace("÷", "/")
        .replace("（", "(")
        .replace("）", ")")
        .replace("，", ",")
        .replace("^", "**")
    )
    normalized = re.sub(r"[^0-9a-zA-Z_+\-*/%.(),\s]", "", normalized).strip()
    if not normalized:
        return "错误：表达式为空"
    if len(normalized) > 200:
        return "错误：表达式过长"
    try:
        tree = ast.parse(normalized, mode="eval")
        result = _safe_eval(tree)
        return f"{normalized} = {_format_number(result)}"
    except Exception as exc:  # noqa: BLE001 - tool should return readable errors
        return f"计算失败：{exc}"


@mcp.tool()
def current_time(timezone: str = "Asia/Shanghai") -> str:
    """获取指定时区的当前日期、时间与星期（默认 Asia/Shanghai）。

    Args:
        timezone: IANA 时区名，例如 Asia/Shanghai、UTC、America/New_York。
    """
    try:
        tz = ZoneInfo((timezone or "Asia/Shanghai").strip())
    except Exception:  # noqa: BLE001
        tz = ZoneInfo("Asia/Shanghai")
        timezone = "Asia/Shanghai"
    now = datetime.now(tz)
    weekdays = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"]
    return f"{now.strftime('%Y-%m-%d %H:%M:%S')} {weekdays[now.weekday()]}（{timezone}）"


@mcp.tool()
def get_weather(city: str, date: str = "今天") -> str:
    """查询城市天气（内置演示数据，根据城市名生成稳定的模拟天气，不连接真实气象服务）。

    Args:
        city: 城市名称，例如 上海、北京、深圳。
        date: 日期描述，例如 今天、明天；仅用于展示。
    """
    city = (city or "").strip() or "北京"
    digest = hashlib.sha256(city.encode("utf-8")).digest()
    conditions = ["晴", "多云", "阴", "小雨", "阵雨", "晴转多云"]
    condition = conditions[digest[0] % len(conditions)]
    low = 8 + digest[1] % 18
    high = low + 3 + digest[2] % 8
    windy = digest[3] % 3
    wind = ["微风", "3 级", "4-5 级"][windy]
    tip = {
        "晴": "适合出行，注意防晒补水。",
        "多云": "体感舒适，适合户外活动。",
        "阴": "光线较弱，出门可带薄外套。",
        "小雨": "记得带伞，路面湿滑注意安全。",
        "阵雨": "雨具随身，注意短时强降水。",
        "晴转多云": "早晚温差略大，建议叠穿。",
    }[condition]
    return json.dumps(
        {
            "city": city,
            "date": date or "今天",
            "condition": condition,
            "temperature": f"{low}~{high}°C",
            "wind": wind,
            "tip": tip,
            "note": "演示数据，非真实气象预报",
        },
        ensure_ascii=False,
    )


@mcp.tool()
def text_stats(text: str) -> str:
    """统计一段文本的总字数、中文字数、英文单词数、句子数与预计朗读时间。

    Args:
        text: 需要统计的文本。
    """
    content = text or ""
    total = len(re.sub(r"\s", "", content))
    chinese = len(re.findall(r"[\u4e00-\u9fff]", content))
    words = len(re.findall(r"[A-Za-z0-9]+", content))
    sentences = len([s for s in re.split(r"[。！？!?.\n]+", content) if s.strip()])
    read_seconds = max(1, round(total / 4.2)) if total else 0
    return json.dumps(
        {
            "总字数(不含空白)": total,
            "中文字数": chinese,
            "英文单词/数字数": words,
            "句子数": sentences,
            "预计朗读时间": f"约 {read_seconds} 秒",
        },
        ensure_ascii=False,
    )


if __name__ == "__main__":
    mcp.run()
