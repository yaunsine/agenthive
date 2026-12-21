# AgentHive 架构设计

本文档说明 AgentHive（蜂巢智体）的整体结构、数据模型、多智能体运行机制、知识库与 MCP 集成方式，以及若干关键设计权衡。

## 1. 设计目标

| 目标 | 落地方式 |
| --- | --- |
| 零门槛体验 | 内置「演示引擎」，无任何密钥即可完整体验知识库检索、MCP 调用与团队协作 |
| 真正的多智能体 | 主管调度 / 流水线两种策略，子智能体是完整智能体，拥有独立提示词、知识库与工具 |
| 开放连接 | 标准 MCP 客户端（stdio / streamable_http / sse）；外部 RAGFlow / Dify 知识库连接器 |
| 可分享 | 公开 / 仅链接可见发布、社区互动、免登录分享页、配置包导入导出 |
| 本地优先 | 单进程 FastAPI + SQLite，无 Redis、无消息队列、无前端构建链 |
| 中文优先 | 界面、提示词、错误信息、种子内容均为中文；检索针对中文做了二元分词 |

## 2. 技术栈

- **运行时**：Python 3.11+，FastAPI 0.118，Uvicorn
- **数据**：SQLAlchemy 2.x + SQLite（WAL 由 SQLite 默认行为决定，本地文件数据库）
- **鉴权**：PyJWT（HS256）+ bcrypt
- **加密**：cryptography（Fernet）加密 API Key、知识库 Key、MCP `env` / `headers`
- **模型接入**：httpx 手写 OpenAI 兼容 `/chat/completions` 流式解析（无 SDK 绑定）
- **MCP**：官方 `mcp` Python SDK，连接按操作建立
- **文档解析**：pypdf、python-docx、beautifulsoup4、stdlib csv
- **前端**：原生 ES Modules、hash 路由、自研 Markdown 渲染与 SSE 客户端，零构建

## 3. 总体结构

```mermaid
flowchart TB
    subgraph Browser["浏览器（原生 ES Modules SPA）"]
        UI["pages/* 页面模块"]
        APIJS["api.js（JWT / REST）"]
        CHATJS["chat.js（fetch SSE 流）"]
        UI --> APIJS
        UI --> CHATJS
    end

    subgraph Server["FastAPI 应用"]
        MW["安全响应头 & 异常处理"]
        subgraph Routers["routers/"]
            R_AUTH[auth]
            R_AG[agents]
            R_KB[knowledge]
            R_MCP[mcp]
            R_PV[providers]
            R_CHAT[chat / public chat]
            R_COMM[community]
            R_PUB[public]
            R_STATS[stats]
        end
        subgraph Services["services/"]
            RT[runtime 运行引擎]
            LLM[llm]
            KB[knowledge]
            MC[mcp_client]
            BD[bundles]
            GR[graph]
            CR[crypto]
            SZ[serializers]
        end
        STATIC["StaticFiles /static + SPA 壳"]
    end

    subgraph Storage["本地存储"]
        DB[(SQLite agenthive.db)]
        SEC[data/.secret]
        EXT1["OpenAI 兼容模型服务"]
        EXT2["RAGFlow / Dify"]
        EXT3["MCP 服务<br/>stdio / streamable_http / sse"]
    end

    Browser -->|"REST /api/*"| MW
    Browser -->|"POST .../chat/stream (SSE)"| MW
    MW --> Routers
    Routers --> Services
    Services --> DB
    LLM --> EXT1
    KB --> EXT2
    MC --> EXT3
    CR --> SEC
    MW --> STATIC
```

分层约定：

- `routers/` 只做参数校验、权限校验（`deps.get_current_user` / `get_optional_user`）、调用服务与序列化，不承载复杂业务逻辑。
- `services/` 承载运行引擎、模型、检索、MCP、配置包与快照逻辑；其中 `runtime.py` 是核心。
- `serializers.py` 决定对外响应形状（列表接口统一返回 `{"items": [...]}`，错误统一 `{"detail": "中文提示"}`）。

## 4. 数据模型

```mermaid
erDiagram
    users ||--o{ providers : owns
    users ||--o{ knowledge_bases : owns
    users ||--o{ mcp_servers : owns
    users ||--o{ agents : owns
    users ||--o{ conversations : owns
    users ||--o{ comments : writes

    knowledge_bases ||--o{ documents : contains
    documents ||--o{ chunks : split_into
    knowledge_bases ||--o{ agent_knowledge : linked
    agents ||--o{ agent_knowledge : uses
    mcp_servers ||--o{ agent_mcp : linked
    agents ||--o{ agent_mcp : uses
    agents ||--o{ agent_subagents : parent_of
    agents ||--o| conversations : private_chat
    conversations ||--o{ messages : holds
    agents ||--o{ comments : receives
```

核心表说明：

| 表 | 作用 | 关键字段 |
| --- | --- | --- |
| `users` | 用户 | `username`、`password_hash`、`display_name`、`avatar` |
| `providers` | 模型服务商 | `base_url`、`api_key_enc`（加密）、`models_json`、`default_model` |
| `knowledge_bases` | 知识库 | `kind`（`internal`/`external`）、`provider`（`internal`/`ragflow`/`dify`）、`endpoint`、`dataset_id`、`api_key_enc`、`cloned_root_id` |
| `documents` / `chunks` | 文档与分块 | `source_type`、`mime`、`content`、`chunk_count`；`chunks.text`、`chunks.position` |
| `mcp_servers` | MCP 服务 | `transport`（`stdio`/`streamable_http`/`sse`）、`command`、`args_json`、`url`、`env_enc`、`headers_enc`、`tools_json`、`last_status`、`cloned_root_id` |
| `agents` | 智能体（根或子） | `system_prompt`、`use_demo`、`provider_id`、`model`、`temperature`、`strategy`、`status`（`draft`/`published`）、`visibility`（`public`/`unlisted`）、`slug`、`published_snapshot_json`、`cloned_root_id` |
| `agent_knowledge` / `agent_mcp` | 智能体挂载的知识库 / MCP（`agent_mcp.tools_json` 为空表示启用全部工具） | |
| `agent_subagents` | 父子关系与顺序 | `agent_id`（父）、`sub_agent_id`（子）、`position` |
| `conversations` / `messages` | 对话与会话消息 | `agent_id`、`user_id` 或 `visitor_id`；`messages.meta_json` 保存运行轨迹（检索、工具调用、委派） |
| `agent_likes` / `agent_favorites` / `comments` | 社区互动 | 评论支持删除（作者或智能体所有者） |

### 发布快照

发布时（`routers/agents.py` → `services/graph.py`），根智能体及其所有后代会被序列化为一份 **快照** 写入 `agents.published_snapshot_json`：每个节点包含名称、简介、提示词、欢迎语、推荐问题、引擎档位、挂载的知识库名称、MCP 名称/工具与子节点顺序，以及 `kb_names`、`mcp_names` 映射。公开访问（社区详情、分享页、公开对话）只读取快照或已发布记录，不暴露草稿改动；重新发布时快照刷新。

### 克隆根与级联清理

Fork、复制、导入配置包都会把资源复制到目标用户名下，并记录 `cloned_root_id`：

- 根智能体的 `cloned_root_id` 为空；其子智能体、知识库副本、MCP 副本的 `cloned_root_id` 指向该根智能体 id。
- 删除该根智能体时，会一并删除其子智能体，以及仍指向它且未被其他智能体引用的知识库 / MCP 副本（`routers/agents.py::delete_agent`）。
- 普通子智能体（不属于克隆团队）在父智能体被删除时按既有规则保留或忽略 —— 克隆团队的子智能体与其一起清理。

SQLite 增量兼容：`database.ensure_sqlite_columns()` 在启动时检查并 `ALTER TABLE ... ADD COLUMN` 补齐新增列（如 `cloned_root_id`），让旧数据库无需手工迁移即可升级。

## 5. 多智能体运行引擎（runtime）

入口：`services/runtime.py::execute_agent`。每次对话运行创建一个 `RunContext`（数据库会话、`emit` 回调、调用计数、取消信号等）；所有轨迹事件通过 `emit(event_type, **payload)` 发出，最终由聊天路由序列化为 SSE。

```mermaid
sequenceDiagram
    participant C as 浏览器（fetch SSE）
    participant API as chat router
    participant RT as runtime.execute_agent
    participant LLM as 模型 / 演示引擎
    participant KB as 知识库
    participant MCP as MCP 服务

    C->>API: POST /api/agents/{id}/chat/stream 或 /api/public/agents/{slug}/chat/stream
    API->>RT: query + 图快照 + 运行配置
    RT-->>C: event: meta / status
    alt 主管调度 supervisor
        RT->>LLM: 主管理解 + 规划（真实模型带 delegate 工具）
        RT-->>C: event: delegate_start
        RT->>RT: execute_agent(子节点, depth+1)
        RT->>KB: 检索（如已挂载）
        RT-->>C: tool_call / tool_result
        RT->>MCP: 调用工具（如已启用）
        RT-->>C: tool_call / tool_result
        RT-->>C: event: delegate_end
        RT->>LLM: 汇总子结果成稿
    else 流水线 pipeline
        loop 每个子节点按顺序
            RT->>RT: 前序输出作为输入执行子节点
            RT-->>C: delegate_start / delegate_end
        end
        RT->>LLM: 主智能体整合润色
    end
    RT-->>C: event: token（逐字流式）
    RT-->>C: event: done（完整内容、usage、conversation_id）
    API->>API: 持久化 messages 与 meta
```

关键约束与机制：

- **引擎解析** `llm.resolve_engine`：智能体显式指定服务商 → 服务商配置；否则若存在环境变量模型 → 使用之；再否则若智能体 `use_demo` 或全局没有真实模型 → 演示引擎。智能体选择「跟随全局默认」且无任何真实模型时自动落到演示引擎。
- **安全边界**：`MAX_DEPTH = 3`、`MAX_TOTAL_CALLS = 24`、`MAX_LLM_STEPS = 6`，避免子智能体无限递归与工具循环。
- **真实模型路径**（`_run_llm`）：把知识库检索（`search_knowledge`）、启用的 MCP 工具、委派工具（仅主管且允许委派时）转换为 OpenAI function-calling 工具；最多 6 轮工具调用，工具结果以 `tool` 消息回填；仅根节点向客户端流式输出 `token`。
- **演示引擎路径**（`_run_demo`）：不访问外部网络，但执行真实的内部逻辑：
  - 知识库：真实调用 `search_knowledge` 并引用命中的文档片段生成要点；
  - MCP：识别挂载的演示工具并**真实执行** `calculator`（安全四则运算）、`current_time`、`get_weather`、`text_stats`，输出工具轨迹；遇到自定义 MCP 时按可用工具给出调用记录；
  - 团队：主管调度按关键词选择子智能体并逐个 `delegate_start → 执行子节点 → delegate_end`；流水线按顺序执行并把前序输出传入下一个节点；
  - 输出：按字符间隔 `AGENTHIVE_DEMO_DELAY` 流式发送 `token`，附带演示引擎说明页脚。
- **问候语快捷路径**：根节点收到纯问候时直接返回欢迎语与推荐问题，不消耗模型调用。
- **会话持久化**：私人对话需要登录并按 `user_id` 隔离；公开分享页对话用 `visitor_id` 隔离，允许游客多轮体验。`messages.meta_json` 记录 `kb_results`、`tool_calls`、`delegations`、`usage` 等，用于工作台轨迹回放。

### SSE 事件协议

`Content-Type: text/event-stream`，每帧 `data: {json}\n\n`，JSON 含 `type` 字段：

| `type` | 载荷（节选） | 说明 |
| --- | --- | --- |
| `meta` | `conversation_id`、`agent`、`engine` | 运行开始元信息 |
| `status` | `text`、`phase` | 阶段提示（理解问题、检索、委派中…） |
| `tool_call` | `kind`（`kb`/`mcp`）、`tool`、`label`、`arguments` | 发起知识库检索或 MCP 工具调用 |
| `tool_result` | `kind`、`tool`、`ok`、`summary`、`results`/`errors` | 工具返回摘要与片段 |
| `delegate_start` | `agent`（id/name/emoji）、`depth`、`task` | 委派给子智能体 |
| `delegate_end` | `agent`、`depth`、`ok` | 子智能体完成 |
| `notice` | `text` | 非致命提示（如外部知识库不可用、引擎回退） |
| `token` | `content` | 文本增量 |
| `error` | `detail` | 运行失败（流内错误） |
| `done` | `content`、`message_id`、`conversation_id`、`usage`、`engine`、`visitor_id`（公开页） | 完整答复与落库结果 |

前端 `chat.js` 使用 `fetch` + `ReadableStream` 读取 SSE（因为需要 `Authorization` 头，EventSource 无法携带自定义头），按行解析 `data:` 帧并分发。

## 6. 知识库

- **解析** `extract_file`：TXT/MD/CSV 按 UTF-8 优先解码；PDF 用 pypdf；DOCX 用 python-docx（段落 + 表格）；HTML 用 BeautifulSoup 提取正文；单文件大小受 `AGENTHIVE_MAX_UPLOAD_MB` 限制。
- **分块** `chunk_text`：归一化文本后按 680 字窗口、90 字重叠切分，优先在段落 / 句子边界截断。
- **检索** `_bm25_for_kb`：对中文按相邻二元组（bigram）切分、英文与数字按词切分，使用 BM25（k1=1.5 类参数）叠加短语命中与标题加权，返回归一化 `score` 与片段摘要。全部在 Python 内完成，零外部依赖。
- **外部连接器**：`_search_ragflow` / `_search_dify` 通过 httpx 调用对应检索 API，Key 从加密字段解密；外部知识库不可用时返回 `errors` 并在 SSE `notice` 与工具结果中提示，不阻断回答。
- **外部知识库限制上传**：外部知识库仅代理检索，不接受本地文档写入。

## 7. MCP 客户端

`services/mcp_client.py` 按操作建立连接（发现工具 / 调用工具），避免长时间持有子进程：

- `stdio`：通过 `mcp` SDK 启动子进程（命令 + 参数 + 解密后的 `env`），默认注入 `PYTHONUTF8=1`、`PYTHONIOENCODING=utf-8`；连接超时 25s、调用超时 45s。
- `streamable_http` / `sse`：通过 URL 与解密后的请求头建立会话。
- 工具列表缓存于 `mcp_servers.tools_json`，`last_status` 记录最近一次测试状态；对外序列化时 `env` / `headers` 的值替换为掩码，仅返回键名与 `has_*` 标记。
- 运行引擎构建工具名时做安全化（`_safe_tool_name`，如 `s{server_id}_{tool}` 并限制长度 38），避免与 `search_knowledge`、`delegate` 等内置工具冲突。
- 内置演示服务 `app/mcp_demo_server.py` 使用 FastMCP stdio 实现四个工具，演示引擎与测试都会真实走 MCP 协议调用它。

## 8. 配置包、导入、复制与 Fork

`services/bundles.py`：

- `build_bundle`：根据快照收集用到的知识库与 MCP。内部知识库附带文档（名称、来源类型、MIME、内容）；外部知识库只带元数据；MCP 只带 `env` 键名（值为空）与请求头（值置空/掩码处理——导出不包含任何密钥值）；不含服务商与对话历史。
- `import_bundle`：重建根智能体、子智能体、知识库（内部库恢复文档并重建分块）、MCP；所有副本记录 `cloned_root_id`。导入结果为草稿状态，需要用户自行发布。
- `fork_published`：从已发布快照复制到当前用户名下，同样复制所需内部知识库与文档，返回 `{"agent": ..., "fork_count": ...}`。
- `duplicate_agent`：复制自己的智能体（含子智能体与资源引用/副本语义保持一致）。

## 9. 前端结构

- `index.html` 只提供壳、启动动画与 SVG 图标；`js/app.js` 负责会话生命周期、公共 / 应用两套外壳与路由分发。
- `js/pages/*` 每页一个 ES 模块，导出 `render(root, params)`；`js/chat.js` 封装聊天 UI 与 SSE 处理，被私人对话与公开分享页复用。
- `js/ui.js` 提供 `esc`、图标、自研 Markdown 渲染（转义后仅生成白名单标签）、toast、modal、确认框、复制、下载等。
- 样式集中在 `css/app.css`，以 CSS 变量定义蜂蜜 / 墨色主题、卡片、响应式断点（侧边栏在移动端变为抽屉 + 底部导航）。

## 10. 安全设计

- 所有资源接口按 `owner_id` 校验；公开接口只读已发布 / 公开范围内容。
- 密码 bcrypt；JWT HS256 密钥来自 `AGENTHIVE_SECRET` 或自动生成的 `data/.secret`（权限 0600 尽力设置）。
- 敏感字段统一 Fernet 加密，接口只输出 `has_api_key` / 掩码；全局异常处理不泄露堆栈。
- 参数校验失败返回 422 与中文 `detail`；基础安全响应头在中间件统一注入。
- 已知信任边界：自定义 MCP `stdio` 命令由服务端进程执行，属于管理员级配置；部署到公网时应限制可创建 MCP 的用户或仅在可信环境使用。

## 11. 权衡与已知局限

| 决策 | 原因 | 代价 / 后续方向 |
| --- | --- | --- |
| SQLite 单文件 | 一条命令本地运行、备份即拷文件 | 高并发写入有限；数据层已由 SQLAlchemy 抽象，可换成 PostgreSQL |
| Python 内 BM25 检索 | 零依赖、中文友好、可解释 | 大规模语料需外部向量库；可把外部 RAGFlow / Dify 作为规模化选项 |
| 演示引擎内置于 runtime | 无密钥即可验证完整产品链路与测试 | 演示输出是模板化推理，不代表真实模型能力 |
| MCP 连接按操作建立 | 服务进程无需常驻、避免泄漏 | 每次发现 / 每次工具调用有进程启动开销 |
| 发布快照 | 草稿编辑不影响线上，公开访问简单稳定 | 发布后需重新发布才能更新线上版本 |
| 无前端构建链 | 零 Node 依赖、改完即生效 | 无 TypeScript / 组件框架，需自行维持模块边界 |

## 12. 演进路线

1. 为团队运行增加并发委派与流式子节点输出聚合。
2. 知识库引入可选向量检索（sqlite-vec / 外部 embedding）与引用高亮。
3. MCP 常驻连接池与工具调用重试、超时策略配置。
4. 社区增加排行榜、标签页与内容审核；公开对话限流。
5. 可选的 PostgreSQL 部署模板与多副本会话共享。
