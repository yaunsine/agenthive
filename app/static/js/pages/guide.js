/* AgentHive — public guide: how to design, ground, orchestrate and share agents. */
import { icon, esc, copyText, toast } from '../ui.js';
import { auth } from '../api.js';

const MCP_SAMPLE = `{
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
}`;

const ENV_SAMPLE = `# 复制为 .env 后按需修改（真实环境变量优先于 .env）
AGENTHIVE_DATA_DIR=./data
AGENTHIVE_SECRET=change-me-to-a-long-random-string
# AGENTHIVE_TOKEN_DAYS=7
# AGENTHIVE_ALLOW_REGISTRATION=1
# AGENTHIVE_MAX_UPLOAD_MB=15
# AGENTHIVE_DEMO_DELAY=0.008

# 可选：配置任一模型服务商后，无需在网页里逐个添加也能使用真实模型
# OPENAI_API_KEY=sk-...
# OPENAI_BASE_URL=https://api.openai.com/v1
# OPENAI_MODEL=gpt-4o-mini
# 或者：DEEPSEEK_API_KEY=... / DASHSCOPE_API_KEY=...`;

function codeCard(label, code) {
  return `<div class="md" style="margin-top:12px">
    <div class="code-block" style="margin:0">
      <div class="code-head"><span>${esc(label)}</span>
        <button type="button" class="code-copy" data-copy-code>${icon('copy')}复制</button>
      </div>
      <pre><code>${esc(code)}</code></pre>
    </div>
  </div>`;
}

export async function render(root) {
  const pub = Boolean(document.querySelector('.pub-shell'));
  const wrapCls = pub ? 'pub-container' : 'page';
  const logged = auth.isLoggedIn();
  const startHref = logged ? '#/dashboard' : '#/login?next=%23%2Fstudio%2Fnew';

  const steps = [
    {
      ico: 'sparkles',
      title: '描述你想要的智能体',
      body: '打开设计工坊，给它起一个名字和一句好懂的介绍。不会写提示词也没关系：每个分类都准备了模板，一键套用后再改成自己的语气与规则。',
      list: [
        '支持 <code>主管调度</code> 与 <code>流水线</code> 两种协作策略',
        '模型、提示词、欢迎语与推荐问题都在同一个页面完成',
        '草稿状态随时保存，按 <code>Ctrl + S</code> 快速保存',
      ],
    },
    {
      ico: 'book',
      title: '挂载知识库，让回答有据可依',
      body: '把产品手册、制度文档、常见问题上传到知识库，再把它挂载到智能体上。对话时会先检索相关片段，再交给模型组织答案，并标出引用来源。',
      list: [
        '支持上传 <code>TXT / MD / CSV / PDF / DOCX / HTML</code> 等格式',
        '也可以粘贴网址或接入外部 RAGFlow / Dify 知识库',
        '检索片段按相关度打分，可自行调整匹配数量',
      ],
    },
    {
      ico: 'plug',
      title: '用 MCP 工具扩展动手能力',
      body: 'MCP（模型上下文协议）让智能体可以调用外部工具：查时间、算数据、搜网页、读数据库。添加一个 MCP 服务后，先「测试连接」列出工具，再决定启用哪些。',
      list: [
        '支持 <code>stdio</code>、<code>streamable_http</code>、<code>sse</code> 三种传输方式',
        '内置演示 MCP 服务提供 <code>calculator</code>、<code>current_time</code>、<code>get_weather</code>、<code>text_stats</code>',
        '调用过程会在调试对话里以可视化轨迹展示，方便排查问题',
      ],
    },
    {
      ico: 'tree',
      title: '编排子智能体，组成团队',
      body: '复杂任务不必塞进一个提示词。你可以添加多个子智能体，各自拥有独立的提示词、知识库与工具，再选择它们如何配合。',
      list: [
        '「主管调度」：主智能体理解任务后，通过委派把子任务交给最合适的子智能体',
        '「流水线」：按顺序依次执行每个子智能体，最后由主智能体汇总成稿',
        '在右侧拓扑图可以一眼看清整个团队的层级关系',
      ],
    },
    {
      ico: 'rocket',
      title: '发布并分享你的作品',
      body: '点击「发布」，公开的智能体将出现在社区广场，所有人都可以体验、点赞、收藏、评论，也可以一键 Fork 成自己的版本继续修改。',
      list: [
        '公开：进入社区广场与搜索；仅链接可见：只通过分享链接访问',
        '发布页自带在线体验、推荐问题与团队阵容介绍',
        '也可以导出为 <code>.agenthive.json</code> 配置包发给伙伴（不含 API Key）',
      ],
    },
  ];

  root.innerHTML = `<div class="${wrapCls}">
    <section class="guide-hero">
      <span class="comm-kicker">${icon('compass')}AgentHive 使用指南</span>
      <h1>像搭积木一样，设计你的多智能体团队</h1>
      <p>AgentHive 是一个开源、零门槛的多智能体设计工坊。不需要写代码：选一个模型、写好提示词、连上知识库与工具、编排好子智能体，然后一键发布，让所有人都能直接体验你的作品。</p>
      <div class="comm-hero-cta">
        <a class="btn btn-primary btn-lg" href="${startHref}">${icon('sparkles')}开始创建智能体</a>
        <a class="btn btn-outline-light btn-lg" href="#/community" style="background:rgba(255,255,255,.08);color:#fff8e9;border-color:rgba(255,255,255,.22)">${icon('store')}先逛逛社区</a>
      </div>
    </section>

    <section style="margin-bottom:26px">
      <div class="row-between wrap" style="margin-bottom:14px">
        <div>
          <h2 class="page-title" style="font-size:22px;margin:0">${icon('workflow')}五步搭出一个能干的智能体</h2>
          <p class="page-sub" style="margin-top:4px">每一步都有可视化界面，跟着做一遍就熟悉了。</p>
        </div>
      </div>
      <div class="guide-steps">
        ${steps.map((s, i) => `<article class="guide-step">
          <div class="guide-step-num">${i + 1}</div>
          <h3>${icon(s.ico)}${esc(s.title)}</h3>
          <p>${s.body}</p>
          <ul>${s.list.map((li) => `<li>${li}</li>`).join('')}</ul>
        </article>`).join('')}
        <article class="guide-step" style="background:linear-gradient(160deg,#fff8e6,#fffdf7);border-color:#f3dda6">
          <div class="guide-step-num">${icon('zap')}</div>
          <h3>${icon('zap')}没有 API Key？先用「演示引擎」</h3>
          <p>为了让每个人都能零配置体验，AgentHive 内置了「演示引擎」：不需要任何密钥，种子智能体和对话调试都能直接跑通，并且会如实展示知识库检索、MCP 工具调用与子智能体协作轨迹。</p>
          <ul>
            <li>想要真实大模型回复？在「模型配置」里添加任意 OpenAI 兼容服务</li>
            <li>在智能体设计页的「引擎」标签页选择「跟随全局默认」即可切换</li>
            <li>支持本地 Ollama、DeepSeek、通义千问、Kimi 等兼容接口</li>
          </ul>
        </article>
      </div>
    </section>

    <section style="margin-bottom:26px;display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px">
      <article class="card" style="padding:22px 24px">
        <h3 class="guide-h3">${icon('tree')}主管调度 · 让主管分派任务</h3>
        <p class="small muted" style="line-height:1.75">主智能体先理解你的目标，再像项目经理一样把子任务逐一委派给最合适的子智能体，收集它们的产出后统一汇总并直接回答你。适合研究分析、方案策划、复杂问答等需要分工的场景。</p>
        <div class="guide-flow">
          <span>${icon('user')}你的问题</span>${icon('chevron-right')}
          <span>主管理解与拆解</span>${icon('chevron-right')}
          <span>委派子智能体 A</span>${icon('chevron-right')}
          <span>委派子智能体 B</span>${icon('chevron-right')}
          <span>汇总成稿</span>
        </div>
      </article>
      <article class="card" style="padding:22px 24px">
        <h3 class="guide-h3">${icon('layers')}流水线 · 按顺序接力完成</h3>
        <p class="small muted" style="line-height:1.75">主智能体把任务交给第一个子智能体，产出一路传递到下一个，最后由主智能体整合润色。适合「先调研再写作再校对」这类步骤固定的内容生产流程，过程可控、结果稳定。</p>
        <div class="guide-flow">
          <span>${icon('user')}你的问题</span>${icon('chevron-right')}
          <span>子智能体 1</span>${icon('chevron-right')}
          <span>子智能体 2</span>${icon('chevron-right')}
          <span>子智能体 3</span>${icon('chevron-right')}
          <span>主智能体汇总</span>
        </div>
      </article>
    </section>

    <section style="margin-bottom:26px;display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px">
      <article class="card" style="padding:22px 24px">
        <h3 class="guide-h3">${icon('plug')}MCP 配置示例</h3>
        <p class="small muted" style="line-height:1.7;margin-top:6px">在「MCP 工具」页面点击「添加 MCP 服务」，把命令、参数或 URL 填进去即可。下面的 JSON 与常见的 MCP 客户端配置格式一致：</p>
        ${codeCard('mcp-servers.json', MCP_SAMPLE)}
      </article>
      <article class="card" style="padding:22px 24px">
        <h3 class="guide-h3">${icon('settings')}本地启动与环境变量</h3>
        <p class="small muted" style="line-height:1.7;margin-top:6px">克隆仓库后安装依赖即可启动。所有数据默认保存在本地的 SQLite 文件中，完全由你掌控：</p>
        ${codeCard('.env 示例', ENV_SAMPLE)}
      </article>
    </section>

    <section style="margin-bottom:26px">
      <div class="card" style="padding:22px 24px">
        <h3 class="guide-h3">${icon('shield')}数据与安全说明</h3>
        <div class="row wrap" style="gap:12px;margin-top:12px">
          <div class="chip" style="padding:8px 12px">${icon('key')}API Key 与 MCP 密钥加密保存，界面只显示掩码</div>
          <div class="chip" style="padding:8px 12px">${icon('download')}导出的配置包不包含任何密钥</div>
          <div class="chip" style="padding:8px 12px">${icon('lock')}「仅链接可见」不会出现在社区广场与搜索</div>
          <div class="chip" style="padding:8px 12px">${icon('code')}Apache-2.0 开源，可自由部署与二次开发</div>
        </div>
      </div>
    </section>

    <section style="margin-bottom:26px">
      <div class="row-between wrap" style="margin-bottom:12px">
        <div>
          <h2 class="page-title" style="font-size:22px;margin:0">${icon('message')}常见问题</h2>
          <p class="page-sub" style="margin-top:4px">第一次使用？先看看大家最常问的几个问题。</p>
        </div>
      </div>
      <div class="card" style="padding:8px 24px">
        <details class="faq-item" open>
          <summary>演示引擎和真实大模型有什么区别？</summary>
          <p>演示引擎是内置的零配置对话引擎，会依据智能体的提示词、挂载的知识库与 MCP 工具生成结构化回复与调用轨迹，适合演示与功能验证。添加真实的大模型服务后，在智能体设计页的「引擎」标签页选择对应模型，就能获得真实模型生成的内容。</p>
        </details>
        <details class="faq-item">
          <summary>知识库里的文档支持哪些格式？大小有限制吗？</summary>
          <p>支持 TXT、Markdown、CSV、TSV、JSON、YAML、HTML、PDF、DOCX 等常见文本格式，单个文件最大 15MB（可通过环境变量调整）。也可以直接粘贴网址导入网页正文，或接入外部 RAGFlow / Dify 知识库。</p>
        </details>
        <details class="faq-item">
          <summary>为什么我调用 MCP 工具时提示失败？</summary>
          <p>先在「MCP 工具」页面点击「测试连接」确认服务可访问、工具列表能正常列出。使用 stdio 方式时，请确认命令（如 <code>python</code> 或 <code>npx</code>）在本机 PATH 中可用；使用远程地址时，请检查 URL 与鉴权请求头。内置的演示 MCP 服务无需任何配置即可使用。</p>
        </details>
        <details class="faq-item">
          <summary>公开和仅链接可见有什么区别？</summary>
          <p>公开的智能体会出现在社区广场、分类与搜索结果中，所有人都可以在详情页体验、点赞、收藏、评论和 Fork；仅链接可见的智能体不会出现在广场和搜索中，只有拿到分享链接的人才能访问，适合团队内部或小范围分享。</p>
        </details>
        <details class="faq-item">
          <summary>Fork 一个社区智能体后会发生什么？</summary>
          <p>Fork 会在你的账号下创建一份完整的副本，包含提示词、模型配置、知识库（内部知识库的文档会一并复制）与团队编排。你可以自由修改、保存和重新发布，原作者的智能体不会受到任何影响。</p>
        </details>
        <details class="faq-item">
          <summary>如何把配置迁移到另一台机器？</summary>
          <p>在「我的智能体」页面导出 <code>.agenthive.json</code> 配置包，再在另一台机器的相同页面点击「导入配置包」即可。配置包包含智能体的设计、团队编排和内部知识库文档，但不包含任何 API Key、MCP 密钥或对话记录；外部知识库与自定义 MCP 服务导入后需要重新填写密钥并测试启用。</p>
        </details>
      </div>
    </section>

    <section class="share-cta">
      <div>
        <h3>准备好做第一个智能体了吗？</h3>
        <p>从模板开始只需一分钟：选分类、挑模板、改两句提示词，就能发布你的作品并分享给朋友。</p>
      </div>
      <div class="row wrap" style="gap:8px">
        <a class="btn btn-dark btn-lg" href="${startHref}">${icon('sparkles')}立即创建</a>
        <a class="btn btn-outline btn-lg" href="#/community">${icon('store')}去社区广场</a>
      </div>
    </section>
  </div>`;

  const onClick = async (e) => {
    const btn = e.target.closest('[data-copy-code]');
    if (!btn) return;
    const code = btn.closest('.code-block')?.querySelector('pre code');
    if (!code) return;
    try {
      await copyText(code.textContent || '', true);
      toast('已复制到剪贴板', 'ok', 1600);
    } catch (_err) {
      toast('复制失败，请手动选择文本复制', 'err');
    }
  };
  root.addEventListener('click', onClick);

  return () => {
    root.removeEventListener('click', onClick);
  };
}
