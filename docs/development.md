# AgentHive 开发指南

本文档面向希望本地二次开发、调试与扩展 AgentHive 的开发者。架构背景请先阅读 [架构设计](architecture.md)。

## 1. 环境与启动

要求 Python 3.11+，无需 Node.js。

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt

# 开发模式（热重载）
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- 首次启动会在数据目录创建 `agenthive.db` 与 `.secret`，并写入种子数据（仅当 `users` 表为空时）。
- 访问 <http://127.0.0.1:8000>，API 文档在 <http://127.0.0.1:8000/docs>，健康检查 `GET /api/health`。
- 可选：把 `.env.example` 复制为 `.env` 并修改。`app/config.py` 启动时通过 `python-dotenv` 加载 `.env`，**真实环境变量优先于 `.env`**。
- 本机调试想更快看到流式输出，可设 `AGENTHIVE_DEMO_DELAY=0.001`；想重置数据，停止服务后删除 `data/`（或 `AGENTHIVE_DATA_DIR` 指向的目录）再启动。
- 测试或调试时可用 `AGENTHIVE_DATA_DIR` 指向临时目录，避免污染本地演示数据。

### 常见环境变量

见 [README 环境变量表](../README.md#环境变量) 与 `.env.example`。使用时注意：

- `AGENTHIVE_DATA_DIR` 若写成相对路径（如 `.env.example` 中的 `./data`），是相对于**启动进程的工作目录**；从仓库根目录启动即可。默认未设置时为仓库根目录下的 `data/`。
- `AGENTHIVE_SECRET` 未设置时自动生成并保存在 `数据目录/.secret`，修改后旧登录 Token 会失效。
- 真实模型环境变量优先级：`OPENAI_*` → `DEEPSEEK_API_KEY` → `DASHSCOPE_API_KEY`；网页「模型配置」中设为默认的服务商会优先于环境变量（由 `llm.resolve_engine` 决定）。

## 2. 运行测试

```bash
# 在仓库根目录执行
python -m unittest discover -s tests -v
```

- 测试文件 `tests/test_api.py`，基于 `unittest`，共 29 个用例（REST + SSE 全链路），约 30 秒跑完。
- 测试在导入 `app` 之前把 `AGENTHIVE_DATA_DIR` 指向独立临时目录（`atexit` 清理），并设置极小的演示延迟，因此**不会**触碰本地 `data/`，也不要求开发服务器正在运行。
- 首次导入会创建测试数据库并写入种子数据；用例内部自行注册临时用户、清理创建的资源。
- 输出中可能出现 `mcp` 子进程日志与 `pydantic` 的 stderr 警告（`IncompleteFieldDefinitionWarning` 等），不影响结果；以最后一行的 `OK` 为准。PowerShell 下若看到 `$LASTEXITCODE` 非 0，多为 stderr 被视作错误流导致，可在 `cmd` 下执行或查看 `Ran 29 tests ... OK`。
- 写新测试时可复用 `ApiTestBase` 的辅助方法（`login()`、`stream_chat()` 等），新增测试类继承 `unittest.TestCase` 并共享同一测试库。

## 3. 代码约定

### 后端

- **目录职责**：`routers/` 做鉴权、校验、调用服务；`services/` 放业务逻辑；`serializers.py` 决定响应形状。
- **响应形状**：
  - 列表接口统一 `{"items": [...]}`（分页的社区列表会附带 `total` 等字段）；
  - 错误统一 `raise HTTPException(status_code=..., detail="中文提示")`；
  - 校验错误由全局处理器包装为中文 `detail`。
- **鉴权**：受保护路由使用 `user=Depends(get_current_user)`；允许游客但需识别登录态的路由使用 `get_optional_user`。资源按 `owner_id` 校验归属。
- **时间**：模型统一使用 `utcnow()`，序列化统一走 `iso()`。
- **敏感字段**：`*_enc` 列使用 `services/crypto.py` 的 `encrypt_text` / `encrypt_json` 写入、`decrypt_*` 读取；对外只返回 `has_*` 与掩码（`MASK`）。
- **数据库**：通过 `Depends(get_db)` 获取会话；新增模型后启动时 `Base.metadata.create_all` 自动建表。若要为已有 SQLite 表补列，在 `database.ensure_sqlite_columns()` 的检查列表里追加列定义（会执行 `ALTER TABLE ... ADD COLUMN` 并回填默认值）。
- **SSE**：聊天路由返回 `StreamingResponse`，由 `runtime.execute_agent` 通过回调发出事件；前端 `chat.js` 按 `data: {json}` 逐帧解析。新增事件类型时同步更新 `docs/architecture.md` 的事件表与前端处理分支。
- **演示引擎**：`runtime._run_demo` / `_compose_demo_answer` 是模板化实现；修改时保持“真实执行知识库检索、工具调用与委派”的行为，避免伪造轨迹。

### 前端

- 无构建步骤，直接修改 `app/static/` 下文件并刷新浏览器即可（SPA 壳返回 `Cache-Control: no-cache`；静态资源由浏览器按 Last-Modified/ETag 缓存，若 JS 未更新请强刷 `Ctrl + F5`）。
- 每个页面模块位于 `app/static/js/pages/`，导出 `async function render(root, params)`；路由在 `js/app.js` 的 `runRoute()` 中注册（登录后路由放入 `appRoutes`，公开路由在静态分支中添加）。
- **所有动态文本必须经过 `esc()`** 再拼入模板字符串；Markdown 输出统一用 `ui.js::renderMarkdown`；不要直接把用户输入或模型输出拼进 `innerHTML`。
- 图标统一使用 `ui.js::icon(name)`，新图标需在 `icon()` 的路径表中补充。
- API 调用集中在 `js/api.js`（自动附带 JWT 与统一错误处理）；SSE 用 `fetch` 读取流，不使用 `EventSource`。
- 移动端断点主要在 `css/app.css` 的 `max-width: 980px / 760px / 520px` 媒体查询中；修改布局后请用窄视口（如 390×844）检查是否出现横向溢出。

## 4. 常见扩展

### 新增一个 API 路由

1. 在对应 `app/routers/*.py` 中定义路由与 Pydantic 输入模型（`detail` 用中文）。
2. 业务逻辑放在 `services/`，响应序列化放在 `serializers.py` 或路由内部辅助函数。
3. 在 `tests/test_api.py` 补充成功与错误路径测试。
4. 更新 README 或架构文档（如涉及对外行为）。

### 新增一个内置演示 MCP 工具

在 `app/mcp_demo_server.py` 中用 `@mcp.tool()` 定义函数，并在 `app/seed.py` 的 `BUILTIN_TOOL_CACHE` 中补充同名元数据（用于种子与前端展示）；若希望演示引擎也真正执行它，在 `runtime._demo_mcp_calls` 中增加对应分支。测试里通过 `POST /api/mcp-servers/{id}/test` 验证工具发现。

### 新增页面

1. 在 `app/static/js/pages/` 新建模块并导出 `render(root, params)`。
2. 在 `js/app.js` 中导入并注册路由与导航高亮（`activeNavFor` / `navHashFor`）。
3. 若为登录后页面，加入 `appRoutes`；需要侧边栏入口时同步更新 `js/shell.js` 中的导航项。
4. 在公开页与 390px 宽度下各走查一次。

### 修改种子数据

种子只在空库首次启动时写入。修改 `app/seed.py` 后，删除本地数据目录（开发环境）再重启即可重新生成。种子数据包含确定性的时间、浏览量与互动记录，便于截图与测试断言；修改已发布智能体时注意同步 `tests/test_api.py` 中对 slug、子智能体名称和工具调用结果的断言。

## 5. 手动调试 SSE

```bash
# 公开体验（游客）
curl -N -X POST http://127.0.0.1:8000/api/public/agents/mcp-efficiency-butler/chat/stream \
  -H "Content-Type: application/json" \
  -d "{\"message\":\"帮我算一下 (128*36+520)/8\"}"

# 登录后私人对话
TOKEN=$(curl -s -X POST http://127.0.0.1:8000/api/auth/login \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"demo\",\"password\":\"demo123456\"}" | python -c "import sys,json;print(json.load(sys.stdin)['token'])")
curl -N -X POST http://127.0.0.1:8000/api/agents/1/chat/stream \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"message\":\"帮我分析一下 2026 年新能源汽车出海的机会与风险\"}"
```

公开流式接口的请求体字段为 `message`、可选的 `conversation_id`、`visitor_id`；私人接口字段为 `message` 与可选的 `conversation_id`。响应每帧为 `data: {"type": "...", ...}\n\n`。

## 6. Docker 与部署

```bash
docker compose up -d --build
# 或
docker build -t agenthive .
docker run -d --name agenthive -p 8000:8000 -v agenthive-data:/app/data agenthive
```

- 镜像基于 `python:3.12-slim`，以非 root 用户 `agenthive` 运行，数据卷 `/app/data`，自带健康检查（`/api/health`）。
- 容器内默认 `AGENTHIVE_DATA_DIR=/app/data`；需要真实模型时通过环境变量注入 `OPENAI_API_KEY` 等，或启动后在网页「模型配置」中填写。
- 公网部署建议：显式设置强随机 `AGENTHIVE_SECRET`、反向代理启用 HTTPS（SSE 需关闭代理缓冲，如 Nginx `proxy_buffering off;`）、按需设置 `AGENTHIVE_ALLOW_REGISTRATION=0`、限制自定义 MCP 的创建权限。

## 7. 文档截图

`docs/screenshots/` 中的截图由 Playwright（Chromium）在本地开发服务器 + 种子数据下以 1440×900（桌面）与 390×844（移动端）捕获，登录态使用演示账号 `demo`。更新界面后建议在干净数据下重新截图，并检查控制台无错误。

## 8. 排查清单

| 现象 | 排查方向 |
| --- | --- |
| 启动后没有种子数据 | 数据库非空时不会重新种子；删除数据目录后重启 |
| 修改 `.env` 不生效 | 检查同名真实环境变量是否覆盖了 `.env`；`AGENTHIVE_DATA_DIR` 相对路径是否相对启动目录 |
| 智能体回复仍是演示引擎内容 | 检查「引擎」是否选了演示引擎、是否配置了服务商并设为默认、环境变量模型是否被识别 |
| MCP 测试连接失败 | 确认 `python -m app.mcp_demo_server` 可执行；自定义 stdio 命令路径/参数是否正确；超时 25s |
| 公开分享页 404 | 确认智能体状态为 `published`（公开或仅链接可见），并核对 `slug` |
| 测试报端口/数据库占用 | 测试使用独立临时目录，通常无需停开发服务器；若曾手工改过测试环境变量请还原 |
| 前端样式未更新 | 浏览器强刷；确认静态资源路径无拼写错误（`/static/...`） |
