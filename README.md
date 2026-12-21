<p align="center">
  <img src="app/static/img/logo.svg" alt="AgentHive logo" width="88" height="88">
</p>

<h1 align="center">AgentHive · 蜂巢智体</h1>

<p align="center"><strong>面向中文用户的开源多智能体设计工坊</strong><br>像搭积木一样设计智能体：写提示词、连知识库、接 MCP 工具、编排子智能体团队，一键发布到社区并分享给所有人体验。</p>

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-e0a020.svg"></a>
  <img alt="Python" src="https://img.shields.io/badge/Python-3.11%2B-3776AB.svg?logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-0.118-009688.svg?logo=fastapi&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local--first-003B57.svg?logo=sqlite&logoColor=white">
  <img alt="Frontend" src="https://img.shields.io/badge/Frontend-Vanilla%20ES%20Modules-f7df1e.svg">
  <img alt="Tests" src="https://img.shields.io/badge/tests-29%20passing-2ea44f.svg">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能特性">功能特性</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#mcp-配置示例">MCP 配置</a> ·
  <a href="docs/architecture.md">架构文档</a> ·
  <a href="docs/development.md">开发指南</a>
</p>

![AgentHive 社区广场](docs/screenshots/community.png)

---

## 这是什么？

**AgentHive（蜂巢智体）** 是一个开箱即用的多智能体（Multi-Agent）设计与分享平台：

- **零代码设计**：在可视化「设计工坊」里完成提示词、模型、欢迎语、推荐问题、知识库与 MCP 工具的配置，随时保存草稿。
- **真正的多智能体团队**：支持「主管调度」与「流水线」两种协作策略，主智能体可以调度多个拥有独立提示词、知识库和工具的子智能体。
- **知识库与 MCP**：内置文档上传、解析、分块与检索，可接入外部 RAGFlow / Dify 知识库；内置真正的 MCP 客户端（`stdio` / `streamable_http` / `sse`），附带一个演示 MCP 服务。
- **发布与分享**：智能体可发布为公开（进入社区广场）或「仅链接可见」，分享页自带免登录在线体验；支持点赞、收藏、评论、Fork、浏览统计与配置包导入导出。
- **零配置体验**：没有 API Key 也能玩——内置「演示引擎」会如实执行知识库检索、MCP 工具调用与子智能体委派，并流式展示完整轨迹；填入任意 OpenAI 兼容模型后即可切换为真实大模型。
- **纯中文界面**：从界面、提示词到错误信息全部为中文；移动端自适应。

整个应用是一个 **Python/FastAPI 服务 + SQLite + 无构建步骤的原生 ES Modules 前端**，一条命令即可在本地或 Docker 中运行。

---

## 功能特性

### 🎨 智能体设计工坊
- 基本信息、提示词模板、欢迎语、推荐问题一站式编辑；按 `Ctrl + S` 快速保存，未保存离开时有提醒。
- 「引擎」选项支持 跟随全局默认 / 演示引擎 / 指定已配置的服务商与模型，并可调整温度。
- 「知识库」「MCP 工具」「子智能体」三个资源标签页，右侧实时渲染团队拓扑图。
- 提示词模板、分类标签与自动校验（子智能体层级、循环引用、必填项等）。

### 🧩 多智能体编排
| 策略 | 工作方式 | 适用场景 |
| --- | --- | --- |
| **主管调度** `supervisor` | 主智能体理解问题后，通过委派工具把子任务分派给最合适的子智能体并汇总成稿 | 研究分析、方案策划、复杂问答 |
| **流水线** `pipeline` | 按设定顺序依次执行子智能体，产出一路传递，最后由主智能体整合润色 | 调研 → 写作 → 校对等内容生产流程 |

- 子智能体是完整的智能体，拥有独立的提示词、知识库、MCP 工具与模型设置。
- 对话调试与公开体验中通过 SSE 实时展示 `delegate_start / delegate_end / tool_call / tool_result / token` 等事件，轨迹一目了然。

### 📚 知识库
- **内部知识库**：粘贴文本、上传文件（`TXT / MD / CSV / PDF / DOCX / HTML` 等）或抓取网址；自动解析、分块、建立中文友好的检索索引，返回带评分与来源的片段。
- **外部知识库**：连接 RAGFlow 或 Dify 的检索服务（服务地址 + 数据集 ID + API Key），密钥加密保存、界面仅展示掩码。
- Fork、复制或导入配置包时，会用到的内部知识库及文档会一并复制，修改副本不会影响原作者。

### 🔌 MCP 工具
- 真正的 MCP 客户端，支持 `stdio`、`streamable_http`、`sse` 三种传输方式；连接按需建立，工具列表缓存在服务记录上。
- 「测试连接」即可发现并列出工具及其参数说明，可按工具单独启用，调用结果会进入对话轨迹。
- 内置「内置演示工具包」（`python -m app.mcp_demo_server`），提供 `calculator`、`current_time`、`get_weather`、`text_stats` 四个工具，零配置即可体验真实的 MCP 调用。

### 🤖 模型配置
- 在「模型配置」中添加任意 OpenAI 兼容服务商（OpenAI、DeepSeek、通义千问、Kimi、本地 Ollama 等），支持连通性测试、设为默认模型。
- 也可通过环境变量（`OPENAI_*` / `DEEPSEEK_*` / `DASHSCOPE_*`）提供全局默认模型，优先级见下文。
- 所有 API Key 使用 Fernet 加密存储，接口只返回 `api_key_masked` 与 `has_api_key`。

### 🌐 发布、社区与分享
- 发布为 **公开**（进入社区广场、可搜索、按热度/最新/Fork 排序、按分类筛选）或 **仅链接可见**（不出现在社区，只能通过 `/share/{slug}` 访问）；可随时取消发布。
- 分享页 `/share/{slug}` 与详情页 `#/agent/{slug}` 自带免登录在线体验、推荐问题与团队阵容。
- 点赞、收藏、评论、Fork、浏览计数；Fork 会完整复制智能体团队、知识库与内部文档、MCP 配置，成为你自己的草稿。
- 导出/导入 `.agenthive.json` 配置包，便于迁移与分享；删除 Fork 或导入产生的根智能体时，会自动清理随之复制的子智能体、知识库与 MCP 副本。

### 💬 对话调试
- 私人工作台对话：保存会话历史、查看每次运行的检索与工具调用轨迹、支持切换/删除会话。
- 公开体验对话：游客即可使用（基于 `visitor_id` 隔离会话），支持多轮上下文。
- SSE 流式输出，支持中断；事件类型：`meta`、`status`、`tool_call`、`tool_result`、`delegate_start`、`delegate_end`、`notice`、`token`、`error`、`done`。

### 🛡️ 其他
- 邮箱式用户名注册/登录、JWT 鉴权、bcrypt 密码哈希、演示账号一键登录。
- 公开文档 `/docs`（OpenAPI）、健康检查 `/api/health`、基础安全响应头。
- 温暖的蜂蜜 / 墨色视觉主题、深浅蜂巢纹理背景、完整移动端适配（侧边栏抽屉、底部导航、自适应对话）。

---

## 界面预览

| 社区广场 | 智能体详情 |
| --- | --- |
| ![社区广场](docs/screenshots/community.png) | ![智能体详情](docs/screenshots/agent-detail.png) |

| 公开分享页 | 分享页在线体验 |
| --- | --- |
| ![公开分享页](docs/screenshots/share.png) | ![分享页在线体验](docs/screenshots/share-chat.png) |

| 设计工坊 | 子智能体编排 |
| --- | --- |
| ![设计工坊](docs/screenshots/studio.png) | ![子智能体编排](docs/screenshots/studio-team.png) |

| 知识库与 MCP | 对话调试 |
| --- | --- |
| ![设计工坊资源标签](docs/screenshots/studio-resources.png) | ![对话调试](docs/screenshots/chat.png) |

| 知识库详情 | MCP 工具发现 |
| --- | --- |
| ![知识库](docs/screenshots/knowledge.png) | ![MCP 工具](docs/screenshots/mcp-tools.png) |

| 工作台 | 模型配置 |
| --- | --- |
| ![工作台](docs/screenshots/dashboard.png) | ![模型配置](docs/screenshots/models.png) |

| 使用指南 | 移动端 |
| --- | --- |
| ![使用指南](docs/screenshots/guide.png) | ![移动端社区](docs/screenshots/mobile-community.png) · ![移动端指南](docs/screenshots/mobile-guide.png) |

---

## 快速开始

### 环境要求
- Python **3.11+**（已在 3.14 上验证）
- 无需 Node.js 或任何前端构建工具

### 本地运行

```bash
git clone https://github.com/yaunsine/agenthive.git
cd agenthive

python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

打开 <http://127.0.0.1:8000> 即可。首次启动会自动创建 `data/agenthive.db`、生成签名密钥，并写入演示数据（8 个用户、6 个已发布智能体、内置 MCP 服务、知识库、点赞/评论等）。

> 想换端口或对外提供服务，可改为 `--host 0.0.0.0 --port 8000`。同一台机器重复启动前请先停止旧进程。

### Docker

```bash
docker compose up -d --build
# 或
docker build -t agenthive .
docker run -d --name agenthive -p 8000:8000 -v agenthive-data:/app/data agenthive
```

数据持久化在命名卷 `/app/data` 中。

### 演示账号

| 用户名 | 昵称 | 说明 |
| --- | --- | --- |
| `demo` | 林小蜂 🐝 | 官方演示账号，拥有完整团队、知识库与草稿箱 |
| `yunzhou` | 云舟 🛶 | 内容与增长 |
| `amo` | 阿墨 🦊 | 效率工具 / MCP |
| `zhixia` | 知夏 🌿 | 客服质检 |
| `qinghe` | 青禾 🌾 | 代码评审 |
| `shanlan` | 山岚 ⛰️ | 行业研究 |
| `yichuan` | 一川 🌊 | 产品经理 |
| `xiaoman` | 小满 🌻 | 社区运营 |

所有演示账号的密码均为 **`demo123456`**，登录页点击「一键体验演示账号」也可以直接进入。游客无需登录即可逛社区、打开分享页并在线体验智能体。

### 种子内容
- **6 个已发布智能体**：行业研究小分队（主管调度，3 个子智能体 + 知识库）、跨境电商文案工坊、MCP 效率管家、客服质检教练、代码评审搭档、考研学习规划师（流水线）。
- **2 个内部知识库**（行业研究方法论、代码评审规范集等）与外部知识库示例。
- **内置演示 MCP 工具包**：`calculator`、`current_time`、`get_weather`、`text_stats`。
- `demo` 账号下还有一个草稿「周报撰写助手（草稿）」，适合直接进设计工坊练手。

---

## 演示引擎与真实模型

智能体的「引擎」有三档：**跟随全局默认**、**演示引擎**、**指定服务商模型**。

- 选了**演示引擎**，或选了跟随全局默认但没有任何真实模型配置时，会走内置演示引擎：不调用外部网络，但会真实执行知识库检索、演示 MCP 工具（如 `calculator` 真的做四则运算）与子智能体委派，并按真实流式协议输出。
- 配置真实模型有两种方式：
  1. 在网页「模型配置」里添加 OpenAI 兼容服务商并设为默认（推荐，密钥加密入库）；
  2. 复制 `.env.example` 为 `.env` 并填写环境变量，服务启动时自动加载（真实环境变量优先于 `.env`）。环境变量的读取优先级为 `OPENAI_*` → `DEEPSEEK_API_KEY` → `DASHSCOPE_API_KEY`。

---

## 环境变量

复制 `.env.example` 为 `.env` 后按需修改；所有项都有安全默认值，**不配置也能直接运行**。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AGENTHIVE_DATA_DIR` | `./data`（相对仓库根目录） | 数据目录：SQLite 数据库 `agenthive.db` 与自动生成的 `.secret` |
| `AGENTHIVE_DATABASE_URL` | `sqlite:///<数据目录>/agenthive.db` | 覆盖数据库连接串（如自定义 SQLite 路径） |
| `AGENTHIVE_SECRET` | 自动生成并写入 `数据目录/.secret` | JWT 签名密钥；生产环境建议显式设置长随机串 |
| `AGENTHIVE_TOKEN_DAYS` | `7` | 登录 Token 有效期（天） |
| `AGENTHIVE_ALLOW_REGISTRATION` | `1` | 是否开放注册（`1` 开放，`0` 关闭） |
| `AGENTHIVE_MAX_UPLOAD_MB` | `15` | 知识库单文件上传大小上限（MB） |
| `AGENTHIVE_DEMO_DELAY` | `0.008` | 演示引擎流式输出字符间隔（秒），调小可加速测试 |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | — / `https://api.openai.com/v1` / `gpt-4o-mini` | 可选的真实模型配置 |
| `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` | — / `https://api.deepseek.com/v1` / `deepseek-chat` | 可选：DeepSeek |
| `DASHSCOPE_API_KEY` / `DASHSCOPE_BASE_URL` / `DASHSCOPE_MODEL` | — / 通义千问兼容地址 / `qwen-plus` | 可选：通义千问 |

---

## MCP 配置示例

在「MCP 工具」页面添加服务时，填写的内容与常见 MCP 客户端配置一致：

```json
{
  "mcpServers": {
    "agenthive-demo": {
      "command": "python",
      "args": ["-m", "app.mcp_demo_server"]
    },
    "my-remote-server": {
      "type": "streamable_http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <YOUR_TOKEN>" }
    }
  }
}
```

- `stdio`：填写启动命令、参数、环境变量（`env` 的值会加密保存，接口返回掩码）。
- `streamable_http` / `sse`：填写 URL 与请求头。
- 添加或编辑后点击「测试连接」，服务端会真正建立 MCP 会话并列出可用工具；在智能体设计页勾选要启用的工具即可。
- 内置演示服务可直接运行：`python -m app.mcp_demo_server`（stdio 传输）。

---

## 测试

测试使用 Python 标准库 `unittest`，不需要额外依赖。测试会使用独立的临时数据目录，不会影响本地 `data/`：

```bash
python -m unittest discover -s tests -v
```

共 **29 个** API / SSE 集成测试，覆盖：

- 健康检查、SPA 壳与 `/share/{slug}`、`/agent/{slug}` 美化链接、安全响应头、OpenAPI 文档
- 登录/注册/资料修改、错误凭证、无效 Token
- 社区列表筛选与排序、游客详情与浏览计数、子智能体团队展示
- 智能体 CRUD、发布/仅链接可见/取消发布、用户隔离、子智能体关系与循环校验、导出/导入与级联清理、复制、统计
- 点赞、收藏、评论、Fork 与级联清理
- 内部知识库（文本/上传/检索/删除）、外部知识库密钥掩码与上传限制
- 内置 MCP 测试、自定义 stdio MCP 全生命周期与密钥掩码
- 模型服务商 CRUD 与密钥掩码
- 私人对话 SSE 与持久化、公开对话 + MCP 工具调用（`calculator` / `current_time` / `get_weather` / `text_stats`）、流水线智能体、参数校验

> 测试输出中可能出现 MCP / pydantic 的 stderr 警告日志，只要最后一行是 `OK` 即表示全部通过。

---

## 项目结构

```text
agenthive/
├── app/
│   ├── main.py                 # FastAPI 入口、生命周期、安全头、SPA 路由
│   ├── config.py               # 环境变量与 .env 加载
│   ├── database.py             # SQLAlchemy 引擎、会话、SQLite 增量列补全
│   ├── models.py               # 用户、智能体、知识库、MCP、服务商、会话等模型
│   ├── security.py             # bcrypt / JWT
│   ├── seed.py                 # 演示数据
│   ├── mcp_demo_server.py      # 内置 MCP stdio 服务（4 个工具）
│   ├── routers/                # auth / agents / knowledge / mcp / providers / chat / community / public / stats
│   ├── services/
│   │   ├── runtime.py          # 多智能体运行引擎（Supervisor / Pipeline / 演示引擎 / SSE）
│   │   ├── llm.py              # OpenAI 兼容模型调用与流式解析
│   │   ├── mcp_client.py       # MCP 客户端（stdio / streamable_http / sse）
│   │   ├── knowledge.py        # 文档解析、分块、检索、外部 RAGFlow / Dify 连接器
│   │   ├── bundles.py          # 配置包导出/导入、Fork、复制
│   │   ├── graph.py            # 团队快照与拓扑
│   │   ├── crypto.py           # Fernet 加密敏感字段
│   │   └── serializers.py      # 统一响应结构
│   └── static/                 # 无构建步骤前端（index.html / css / js / img）
├── docs/
│   ├── architecture.md         # 架构设计说明
│   ├── development.md          # 开发与调试指南
│   └── screenshots/            # 文档截图
├── tests/test_api.py           # 29 个 API / SSE 集成测试
├── requirements.txt
├── .env.example
├── Dockerfile
├── docker-compose.yml
└── LICENSE
```

前端路由（hash 路由）：

| 地址 | 页面 |
| --- | --- |
| `#/community` | 社区广场（游客可访问） |
| `#/agent/{slug}` | 智能体详情（含在线体验） |
| `#/share/{slug}` | 公开分享页（同等支持 `/share/{slug}` 美化链接） |
| `#/guide` | 使用指南（游客可访问） |
| `#/login` | 登录 / 注册 |
| `#/dashboard` | 工作台 |
| `#/agents` · `#/studio/new` · `#/studio/{id}` | 我的智能体 / 设计工坊 |
| `#/chat/{agentId}` | 对话调试 |
| `#/knowledge` · `#/knowledge/{kbId}` | 知识库与详情 |
| `#/mcp` · `#/models` | MCP 工具 / 模型配置 |

---

## 配置包（`.agenthive.json`）

在「我的智能体」页面可以导出/导入便携配置包，格式为 `agenthive.bundle` v1：

- 包含：根智能体及其团队快照、所需内部知识库的文档内容、MCP 服务的非敏感配置（`env` 仅保留键名，值为空）。
- **不包含**：任何 API Key、MCP 密钥、服务商配置与对话历史。
- 导入后外部知识库与自定义 MCP 服务需要重新填写密钥并测试启用；内部知识库文档会随包一起恢复。
- 导入/Fork 产生的副本会记录克隆根；删除克隆根时，随之复制且未被其他对象使用的子智能体、知识库与 MCP 副本会被一并清理。

---

## 安全设计

- 密码使用 bcrypt 哈希；登录态使用 HS256 JWT，有效期可配置。
- 模型服务商 API Key、外部知识库 Key、MCP 的 `env` 与 `headers` 使用 Fernet 对称加密入库，接口只返回掩码与 `has_api_key`，导出包不含密钥。
- 多租户隔离：智能体、知识库、MCP 服务、服务商、会话均按所有者校验（社区智能体与公开分享页为只读/受控访问）。
- 自研 Markdown 渲染器对文本与代码统一做 HTML 转义，只生成白名单标签，链接仅允许 `http(s)`；对话流通过 `fetch` 读取 SSE 并携带鉴权头。
- 基础安全响应头：`X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`，API 响应 `Cache-Control: no-store`。
- 未处理异常统一返回中文提示，不泄露堆栈或密钥。

> 本项目定位为本地优先 / 小团队自托管工具。若部署到公网，请务必设置强随机的 `AGENTHIVE_SECRET`、通过反向代理启用 HTTPS，并按需关闭注册（`AGENTHIVE_ALLOW_REGISTRATION=0`）。自定义 MCP 的 stdio 服务会以应用进程权限执行命令，请只接入可信来源的 MCP 服务。

---

## 更多文档

- [架构设计](docs/architecture.md)：分层结构、数据模型、多智能体运行流程、流式协议与关键权衡
- [开发指南](docs/development.md)：本地开发、调试、测试、前端结构与常见扩展方式
- [Apache-2.0 许可证](LICENSE)

## 许可证

[Apache License 2.0](LICENSE) © AgentHive Contributors
