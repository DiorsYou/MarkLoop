import { createEmptyCard } from 'ts-fsrs';
import type {
  AppLocale,
  FSRSCardState,
  KnowledgePluginWithCards,
  StickyNote,
  StudyPlanItem,
} from '@learning-os/shared';
import { createEnglishStarterSeed } from './seed-en.js';

function makeInitialFsrs(offsetHours = 0): FSRSCardState {
  const now = new Date(Date.now() + offsetHours * 3600 * 1000);
  const empty = createEmptyCard(now);
  return {
    due: empty.due.toISOString(),
    stability: empty.stability,
    difficulty: empty.difficulty,
    elapsedDays: empty.elapsed_days,
    scheduledDays: empty.scheduled_days,
    reps: empty.reps,
    lapses: empty.lapses,
    state: Number(empty.state),
  };
}

function wrapSketchWidget(
  title: string,
  extraCss: string,
  bodyHtml: string,
  scriptJs: string,
  lang = 'zh-CN',
): string {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<style>
  :root {
    --paper: #FAF6EC;
    --card: #FFFDF8;
    --ink: #1F1E1C;
    --muted: #5A564E;
    --cream: #FDF0C4;
    --mint: #D4F3E4;
    --sky: #D4ECFD;
    --lilac: #E8DDFD;
    --coral: #FCDFD8;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    background-color: var(--paper);
    background-image: radial-gradient(#CFC7B6 1px, transparent 1px);
    background-size: 16px 16px;
    color: var(--ink);
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, -apple-system, sans-serif;
    font-size: 13.5px;
    line-height: 1.45;
  }
  .wrap {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .panel {
    background: var(--card);
    border: 2px solid var(--ink);
    border-radius: 10px;
    box-shadow: 2px 2px 0 var(--ink);
    padding: 10px 12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .between {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .title {
    font-size: 15px;
    font-weight: 900;
    letter-spacing: -0.02em;
    margin: 0;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 800;
    padding: 2px 8px;
    border: 2px solid var(--ink);
    border-radius: 999px;
    background: var(--cream);
  }
  .badge.sky { background: var(--sky); }
  .badge.mint { background: var(--mint); }
  .badge.coral { background: var(--coral); }
  .badge.lilac { background: var(--lilac); }
  .btn {
    appearance: none;
    cursor: pointer;
    font-family: inherit;
    font-size: 13px;
    font-weight: 800;
    color: var(--ink);
    background: var(--card);
    border: 2px solid var(--ink);
    border-radius: 8px;
    padding: 5px 10px;
    box-shadow: 2px 2px 0 var(--ink);
    transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.12s ease;
  }
  .btn:hover { background: var(--cream); }
  .btn:active { transform: translate(1px, 1px); box-shadow: 1px 1px 0 var(--ink); }
  .btn.active, .btn.primary { background: var(--sky); }
  .btn.mint { background: var(--mint); }
  .btn.coral { background: var(--coral); }
  .btn.lilac { background: var(--lilac); }
  input[type="range"] {
    width: 100%;
    accent-color: var(--ink);
    cursor: pointer;
  }
  input[type="text"], input[type="number"] {
    font-family: inherit;
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    background: var(--card);
    border: 2px solid var(--ink);
    border-radius: 7px;
    padding: 4px 8px;
    outline: none;
  }
  .muted { color: var(--muted); font-weight: 600; font-size: 12.5px; }
  ${extraCss}
</style>
</head>
<body>
<div class="wrap">
${bodyHtml}
</div>
<script>
  function reportState(payload) {
    try {
      if (window.LearningBridge && typeof window.LearningBridge.reportState === 'function') {
        window.LearningBridge.reportState(payload);
      }
    } catch (_) {}
  }
${scriptJs}
</script>
</body>
</html>`;
}

const CONTEXT_BUDGET_WIDGET_HTML = wrapSketchWidget(
  'Context Budget & Compaction 实验室',
  `
  .bar-track {
    position: relative;
    height: 26px;
    background: #EFE9DA;
    border: 2px solid var(--ink);
    border-radius: 8px;
    overflow: hidden;
    display: flex;
  }
  .seg {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11.5px;
    font-weight: 900;
    white-space: nowrap;
    overflow: hidden;
    transition: width 0.2s ease;
  }
  .seg.sys { background: var(--sky); border-right: 2px solid var(--ink); }
  .seg.card { background: var(--cream); border-right: 2px solid var(--ink); }
  .seg.hist { background: var(--coral); }
  .thresh-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 3px;
    background: #C92A2A;
    z-index: 3;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 8px;
  }
  .slider-box {
    background: var(--paper);
    border: 2px solid var(--ink);
    border-radius: 8px;
    padding: 7px 9px;
  }
  .slider-head {
    display: flex;
    justify-content: space-between;
    font-weight: 800;
    font-size: 12.5px;
    margin-bottom: 4px;
  }
  .handoff {
    background: var(--mint);
    border: 2px dashed var(--ink);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12.5px;
    font-weight: 700;
  }
  `,
  `
  <div class="panel">
    <div class="between" style="margin-bottom:8px;">
      <h3 class="title">Context 预算与 Compaction 互动演示</h3>
      <div class="row">
        <span id="cacheBadge" class="badge sky">KV Prefix 稳定 ✓</span>
        <span id="statusBadge" class="badge mint">安全水位</span>
      </div>
    </div>

    <div class="bar-track" aria-label="Token Budget Bar">
      <div id="segSys" class="seg sys">SYS</div>
      <div id="segCard" class="seg card">CARD</div>
      <div id="segHist" class="seg hist">HIST</div>
      <div id="threshLine" class="thresh-line" title="Compaction 阈值"></div>
    </div>

    <div class="between" style="margin-top:8px;">
      <div style="font-weight:900;font-size:14px;">
        已用 <span id="totalText">0</span> / <span id="maxText">64,000</span> tok (<span id="pctText">0%</span>)
      </div>
      <div class="row">
        <button class="btn" data-max="32000">32K</button>
        <button class="btn active" data-max="64000">64K</button>
        <button class="btn" data-max="128000">128K</button>
      </div>
    </div>
  </div>

  <div class="grid-2">
    <div class="slider-box">
      <div class="slider-head"><span>① System 固定前缀</span><span id="sysVal">4,000</span></div>
      <input id="sysRange" type="range" min="1500" max="14000" step="500" value="4000" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>② 当前卡片+对比</span><span id="cardVal">5,000</span></div>
      <input id="cardRange" type="range" min="1000" max="16000" step="500" value="5000" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>③ 历史对话轮次</span><span id="turnsVal">10 轮 (24,000)</span></div>
      <input id="turnsRange" type="range" min="2" max="28" step="1" value="10" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>④ 折叠阈值红线</span><span id="threshVal">75%</span></div>
      <input id="threshRange" type="range" min="50" max="90" step="5" value="75" />
    </div>
  </div>

  <div class="panel">
    <div class="between">
      <div class="row">
        <button id="addTurnsBtn" class="btn coral">＋ 追加 5 轮追问</button>
        <button id="compactBtn" class="btn mint">⚡ 立即执行 Compaction</button>
        <button id="resetBtn" class="btn">↺ 重置</button>
      </div>
      <span id="savedText" class="muted">拖动滑块或点击按钮，右侧 Agent 可同步看见当前水位</span>
    </div>
    <div id="handoffBox" class="handoff" style="display:none;margin-top:8px;"></div>
  </div>
  `,
  `
  const state = {
    maxTokens: 64000,
    systemTokens: 4000,
    cardTokens: 5000,
    turns: 10,
    tokensPerTurn: 2400,
    thresholdPct: 75,
    compacted: false,
    foldedSummaryTokens: 0,
    savedTokens: 0,
  };

  const $ = (id) => document.getElementById(id);

  function compute() {
    const rawHistory = state.turns * state.tokensPerTurn;
    const historyTokens = state.compacted
      ? state.foldedSummaryTokens + Math.min(state.turns, 4) * state.tokensPerTurn
      : rawHistory;
    const totalTokens = state.systemTokens + state.cardTokens + historyTokens;
    const usagePct = Math.round((totalTokens / state.maxTokens) * 100);
    const overThreshold = usagePct >= state.thresholdPct;
    return { historyTokens, totalTokens, usagePct, overThreshold };
  }

  function render() {
    const { historyTokens, totalTokens, usagePct, overThreshold } = compute();
    $('sysVal').textContent = state.systemTokens.toLocaleString();
    $('cardVal').textContent = state.cardTokens.toLocaleString();
    $('turnsVal').textContent = state.turns + ' 轮 (' + historyTokens.toLocaleString() + ')';
    $('threshVal').textContent = state.thresholdPct + '%';
    $('totalText').textContent = totalTokens.toLocaleString();
    $('maxText').textContent = state.maxTokens.toLocaleString();
    $('pctText').textContent = usagePct + '%';

    const denom = Math.max(state.maxTokens, totalTokens);
    $('segSys').style.width = ((state.systemTokens / denom) * 100).toFixed(1) + '%';
    $('segCard').style.width = ((state.cardTokens / denom) * 100).toFixed(1) + '%';
    $('segHist').style.width = ((historyTokens / denom) * 100).toFixed(1) + '%';
    $('threshLine').style.left = Math.min(99, (state.thresholdPct * state.maxTokens / denom)).toFixed(1) + '%';

    const badge = $('statusBadge');
    if (overThreshold) {
      badge.className = 'badge coral';
      badge.textContent = '⚠ 触达阈值 · 建议折叠';
    } else if (state.compacted) {
      badge.className = 'badge mint';
      badge.textContent = '✓ 已折叠 · 释放 ' + state.savedTokens.toLocaleString() + ' tok';
    } else {
      badge.className = 'badge mint';
      badge.textContent = '安全水位';
    }

    const box = $('handoffBox');
    if (state.compacted) {
      box.style.display = 'block';
      box.textContent =
        '状态交接摘要 (State Handoff · ' + state.foldedSummaryTokens + ' tok)：已保留最近 4 轮原始对话与全部固定 System KV 前缀，将较早的 ' +
        Math.max(0, state.turns - 4) +
        ' 轮折叠为结构化结论，净省 ' +
        state.savedTokens.toLocaleString() +
        ' tokens！';
    } else {
      box.style.display = 'none';
    }

    reportState({
      widget: 'context-budget-lab',
      systemTokens: state.systemTokens,
      cardTokens: state.cardTokens,
      historyTurns: state.turns,
      historyTokens,
      totalTokens,
      maxTokens: state.maxTokens,
      usagePct,
      thresholdPct: state.thresholdPct,
      overThreshold,
      compacted: state.compacted,
      savedTokens: state.savedTokens,
    });
  }

  $('sysRange').addEventListener('input', (e) => {
    state.systemTokens = Number(e.target.value);
    render();
  });
  $('cardRange').addEventListener('input', (e) => {
    state.cardTokens = Number(e.target.value);
    render();
  });
  $('turnsRange').addEventListener('input', (e) => {
    state.turns = Number(e.target.value);
    state.compacted = false;
    state.savedTokens = 0;
    render();
  });
  $('threshRange').addEventListener('input', (e) => {
    state.thresholdPct = Number(e.target.value);
    render();
  });

  document.querySelectorAll('[data-max]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-max]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.maxTokens = Number(btn.getAttribute('data-max'));
      render();
    });
  });

  $('addTurnsBtn').addEventListener('click', () => {
    state.turns = Math.min(28, state.turns + 5);
    state.compacted = false;
    state.savedTokens = 0;
    $('turnsRange').value = String(state.turns);
    render();
  });

  $('compactBtn').addEventListener('click', () => {
    if (state.turns <= 4) {
      $('savedText').textContent = '历史不足 5 轮，无需折叠！';
      render();
      return;
    }
    const beforeHist = state.turns * state.tokensPerTurn;
    state.foldedSummaryTokens = 950;
    const afterHist = state.foldedSummaryTokens + 4 * state.tokensPerTurn;
    state.savedTokens = Math.max(0, beforeHist - afterHist);
    state.compacted = true;
    $('savedText').textContent = 'Compaction 完成，System Prefix 保持 100% 缓存命中！';
    render();
  });

  $('resetBtn').addEventListener('click', () => {
    state.maxTokens = 64000;
    state.systemTokens = 4000;
    state.cardTokens = 5000;
    state.turns = 10;
    state.thresholdPct = 75;
    state.compacted = false;
    state.savedTokens = 0;
    $('sysRange').value = '4000';
    $('cardRange').value = '5000';
    $('turnsRange').value = '10';
    $('threshRange').value = '75';
    document.querySelectorAll('[data-max]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-max') === '64000');
    });
    $('savedText').textContent = '已恢复默认参数。';
    render();
  });

  render();
  `,
);

const MCP_HANDSHAKE_WIDGET_HTML = wrapSketchWidget(
  'MCP JSON-RPC 3-Step 握手实验台',
  `
  .steps {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .step-card {
    cursor: pointer;
    text-align: left;
    padding: 8px 10px;
    border: 2px solid var(--ink);
    border-radius: 9px;
    background: var(--card);
    box-shadow: 2px 2px 0 var(--ink);
    font-family: inherit;
    color: var(--ink);
  }
  .step-card.active { background: var(--lilac); }
  .step-card.done { background: var(--mint); }
  .step-num { font-size: 11px; font-weight: 900; opacity: 0.75; }
  .step-name { font-size: 13.5px; font-weight: 900; margin-top: 2px; }
  .wire {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  @media (max-width: 520px) {
    .wire { grid-template-columns: 1fr; }
  }
  pre {
    margin: 6px 0 0;
    padding: 8px;
    background: #23211E;
    color: #FAF6EC;
    border: 2px solid var(--ink);
    border-radius: 8px;
    font-size: 12px;
    line-height: 1.4;
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .gate-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border: 2px solid var(--ink);
    border-radius: 8px;
    background: var(--cream);
    font-weight: 800;
    font-size: 12.5px;
    cursor: pointer;
  }
  `,
  `
  <div class="panel">
    <div class="between">
      <h3 class="title">MCP JSON-RPC 2.0 三步握手步进器</h3>
      <span id="phaseBadge" class="badge lilac">Step 1 / 3 · 能力协商</span>
    </div>
    <p class="muted" style="margin:6px 0 10px;">
      点击下方步骤观察 Host（Agent）与 MCP Server 之间的协议交互与权限门控。
    </p>
    <div class="steps">
      <button class="step-card active" data-step="1">
        <div class="step-num">STEP 01</div>
        <div class="step-name">initialize</div>
      </button>
      <button class="step-card" data-step="2">
        <div class="step-num">STEP 02</div>
        <div class="step-name">tools/list</div>
      </button>
      <button class="step-card" data-step="3">
        <div class="step-num">STEP 03</div>
        <div class="step-name">tools/call</div>
      </button>
    </div>
  </div>

  <div class="panel">
    <div class="between" style="margin-bottom:8px;">
      <div class="row">
        <button id="toolReadBtn" class="btn active">read_card (Tier 0 只读)</button>
        <button id="toolWriteBtn" class="btn">create_plan_item (Tier 1 写入)</button>
      </div>
      <label class="gate-pill">
        <input id="gateCheck" type="checkbox" checked />
        <span>Permission Gate 开启</span>
      </label>
    </div>

    <div class="wire">
      <div>
        <div class="badge sky">Host → MCP Server (Request)</div>
        <pre id="reqPre"></pre>
      </div>
      <div>
        <div class="badge mint">MCP Server → Host (Response)</div>
        <pre id="resPre"></pre>
      </div>
    </div>

    <div class="between" style="margin-top:10px;">
      <span id="explainText" style="font-weight:800;font-size:13px;"></span>
      <button id="nextBtn" class="btn lilac">下一步 →</button>
    </div>
  </div>
  `,
  `
  const state = {
    step: 1,
    tool: 'read_card',
    permissionGate: true,
  };
  const $ = (id) => document.getElementById(id);

  function buildPayloads() {
    if (state.step === 1) {
      return {
        phase: 'Step 1 / 3 · 能力协商',
        method: 'initialize',
        explain: 'Host 声明协议版本与客户端能力；Server 回传支持的 tools / resources / prompts 清单。',
        req: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            clientInfo: { name: 'markloop-harness', version: '0.1.0' },
            capabilities: { sampling: {} },
          },
        },
        res: {
          jsonrpc: '2.0',
          id: 1,
          result: {
            protocolVersion: '2025-03-26',
            serverInfo: { name: 'vault-mcp-server', version: '1.0.0' },
            capabilities: { tools: { listChanged: true } },
          },
        },
      };
    }
    if (state.step === 2) {
      return {
        phase: 'Step 2 / 3 · 工具发现',
        method: 'tools/list',
        explain: 'Host 拉取所有工具的 JSON Schema 描述，固定拼入可缓存前缀，供模型结构化调用。',
        req: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        res: {
          jsonrpc: '2.0',
          id: 2,
          result: {
            tools: [
              { name: 'read_card', tier: 0, inputSchema: { required: ['cardId'] } },
              { name: 'create_plan_item', tier: 1, inputSchema: { required: ['text'] } },
            ],
          },
        },
      };
    }
    const isWrite = state.tool === 'create_plan_item';
    const gated = isWrite && state.permissionGate;
    return {
      phase: 'Step 3 / 3 · 工具执行',
      method: 'tools/call',
      explain: gated
        ? 'Tier 1 写入操作触发 Permission Gate：记录审计 Trace + 生成快照后执行写入！'
        : isWrite
          ? '警告：Permission Gate 已关闭，Tier 1 写入将直接落盘（生产环境建议保持开启）。'
          : 'Tier 0 只读工具零副作用，直接放行返回本地 Vault 卡片内容。',
      req: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: isWrite
          ? { name: 'create_plan_item', arguments: { text: '复盘 MCP 握手流程', estimatedMinutes: 10 } }
          : { name: 'read_card', arguments: { cardId: 'card-harness-loop' } },
      },
      res: {
        jsonrpc: '2.0',
        id: 3,
        result: {
          permissionCheck: gated ? 'APPROVED_WITH_AUDIT_TRACE' : isWrite ? 'BYPASSED' : 'TIER0_AUTO_ALLOW',
          isError: false,
          content: [
            {
              type: 'text',
              text: isWrite
                ? '已写入 plans.json，并通过 SSE state_patch 同步桌面清单。'
                : '成功读取卡片《Agent Loop 最小闭环与停止条件》(1,420 chars)。',
            },
          ],
        },
      },
    };
  }

  function render() {
    const p = buildPayloads();
    $('phaseBadge').textContent = p.phase;
    $('reqPre').textContent = JSON.stringify(p.req, null, 2);
    $('resPre').textContent = JSON.stringify(p.res, null, 2);
    $('explainText').textContent = p.explain;
    $('nextBtn').textContent = state.step < 3 ? '下一步 →' : '↺ 回到 Step 1';

    document.querySelectorAll('.step-card').forEach((el) => {
      const s = Number(el.getAttribute('data-step'));
      el.classList.toggle('active', s === state.step);
      el.classList.toggle('done', s < state.step);
    });
    $('toolReadBtn').classList.toggle('active', state.tool === 'read_card');
    $('toolWriteBtn').classList.toggle('active', state.tool === 'create_plan_item');

    reportState({
      widget: 'mcp-handshake-stepper',
      step: state.step,
      rpcMethod: p.method,
      selectedTool: state.tool,
      permissionGate: state.permissionGate,
      tier: state.tool === 'read_card' ? 0 : 1,
    });
  }

  document.querySelectorAll('.step-card').forEach((el) => {
    el.addEventListener('click', () => {
      state.step = Number(el.getAttribute('data-step'));
      render();
    });
  });
  $('toolReadBtn').addEventListener('click', () => {
    state.tool = 'read_card';
    state.step = 3;
    render();
  });
  $('toolWriteBtn').addEventListener('click', () => {
    state.tool = 'create_plan_item';
    state.step = 3;
    render();
  });
  $('gateCheck').addEventListener('change', (e) => {
    state.permissionGate = e.target.checked;
    render();
  });
  $('nextBtn').addEventListener('click', () => {
    state.step = state.step >= 3 ? 1 : state.step + 1;
    render();
  });

  render();
  `,
);

const DCF_SIMULATOR_WIDGET_HTML = wrapSketchWidget(
  'DCF 利率 vs 估值互动模拟器',
  `
  .kpis {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .kpi {
    background: var(--cream);
    border: 2px solid var(--ink);
    border-radius: 9px;
    padding: 8px 10px;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .kpi.sky { background: var(--sky); }
  .kpi.coral { background: var(--coral); }
  .kpi-label { font-size: 11.5px; font-weight: 800; color: var(--muted); }
  .kpi-val { font-size: 18px; font-weight: 900; margin-top: 2px; letter-spacing: -0.02em; }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 8px;
  }
  .slider-box {
    background: var(--paper);
    border: 2px solid var(--ink);
    border-radius: 8px;
    padding: 7px 9px;
  }
  .slider-head {
    display: flex;
    justify-content: space-between;
    font-weight: 800;
    font-size: 12.5px;
    margin-bottom: 4px;
  }
  .warn {
    background: var(--coral);
    border: 2px solid var(--ink);
    border-radius: 8px;
    padding: 8px 10px;
    font-weight: 800;
  }
  svg { width: 100%; height: 148px; display: block; }
  `,
  `
  <div class="panel">
    <div class="between" style="margin-bottom:8px;">
      <h3 class="title">DCF 折现率 vs 估值跷跷板</h3>
      <div class="row">
        <button class="btn" data-preset="base">基准</button>
        <button class="btn coral" data-preset="hawk">加息 11%</button>
        <button class="btn mint" data-preset="dove">降息 7%</button>
        <button class="btn sky" data-preset="growth">成长科技</button>
      </div>
    </div>

    <div id="warnBox" class="warn" style="display:none;margin-bottom:8px;">
      ⚠ 折现率 WACC (r) 必须严格大于永续增速 g∞，否则永续终值发散！
    </div>

    <div class="kpis">
      <div class="kpi">
        <div class="kpi-label">企业隐含估值 EV</div>
        <div id="evVal" class="kpi-val">--</div>
      </div>
      <div class="kpi sky">
        <div class="kpi-label">永续终值占比</div>
        <div id="tvShareVal" class="kpi-val">--</div>
      </div>
      <div class="kpi coral">
        <div class="kpi-label">r 降 1% 估值弹性</div>
        <div id="sensVal" class="kpi-val">--</div>
      </div>
    </div>
  </div>

  <div class="panel" style="padding:8px 10px;">
    <svg id="chart" viewBox="0 0 520 148" preserveAspectRatio="xMidYMid meet"></svg>
  </div>

  <div class="grid-2">
    <div class="slider-box">
      <div class="slider-head"><span>初始自由现金流 FCF₀</span><span id="fcfText">50 亿</span></div>
      <input id="fcfRange" type="range" min="10" max="200" step="5" value="50" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>前 5 年复合增速 g</span><span id="gText">14%</span></div>
      <input id="gRange" type="range" min="0" max="35" step="1" value="14" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>折现率 WACC (r)</span><span id="rText">9.0%</span></div>
      <input id="rRange" type="range" min="5" max="16" step="0.5" value="9" />
    </div>
    <div class="slider-box">
      <div class="slider-head"><span>永续增速 g∞</span><span id="gtText">3.0%</span></div>
      <input id="gtRange" type="range" min="1" max="4.5" step="0.5" value="3" />
    </div>
  </div>
  `,
  `
  const state = { fcf0: 50, g: 14, r: 9.0, gt: 3.0 };
  const $ = (id) => document.getElementById(id);

  function calcDcf(fcf0, gPct, rPct, gtPct) {
    const g = gPct / 100;
    const r = rPct / 100;
    const gt = gtPct / 100;
    if (r <= gt + 0.002) return null;
    const years = [];
    let fcf = fcf0;
    let pvExplicit = 0;
    for (let t = 1; t <= 5; t++) {
      fcf = fcf * (1 + g);
      const pv = fcf / Math.pow(1 + r, t);
      years.push({ label: 'Y' + t, pv });
      pvExplicit += pv;
    }
    const terminalVal = (fcf * (1 + gt)) / (r - gt);
    const pvTerminal = terminalVal / Math.pow(1 + r, 5);
    const ev = pvExplicit + pvTerminal;
    const tvSharePct = Math.round((pvTerminal / ev) * 100);
    return { years, pvExplicit, pvTerminal, ev, tvSharePct };
  }

  function renderChart(res) {
    const svg = $('chart');
    if (!res) {
      svg.innerHTML = '';
      return;
    }
    const items = [...res.years, { label: '永续终值', pv: res.pvTerminal, isTv: true }];
    const maxVal = Math.max(...items.map((d) => d.pv), 1);
    const barW = 58;
    const gap = 22;
    const startX = 24;
    const baseY = 122;
    const maxH = 92;

    let html = '<line x1="12" y1="122" x2="508" y2="122" stroke="#1F1E1C" stroke-width="2" />';
    items.forEach((d, idx) => {
      const h = Math.max(8, (d.pv / maxVal) * maxH);
      const x = startX + idx * (barW + gap);
      const y = baseY - h;
      const fill = d.isTv ? '#D4ECFD' : '#FDF0C4';
      html += '<rect x="' + (x + 3) + '" y="' + (y + 3) + '" width="' + barW + '" height="' + h + '" rx="5" fill="#1F1E1C" />';
      html += '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="5" fill="' + fill + '" stroke="#1F1E1C" stroke-width="2" />';
      html += '<text x="' + (x + barW / 2) + '" y="' + (y - 6) + '" text-anchor="middle" font-size="11.5" font-weight="900" fill="#1F1E1C">' + d.pv.toFixed(0) + '亿</text>';
      html += '<text x="' + (x + barW / 2) + '" y="140" text-anchor="middle" font-size="12" font-weight="800" fill="#1F1E1C">' + d.label + '</text>';
    });
    svg.innerHTML = html;
  }

  function render() {
    $('fcfText').textContent = state.fcf0 + ' 亿';
    $('gText').textContent = state.g + '%';
    $('rText').textContent = state.r.toFixed(1) + '%';
    $('gtText').textContent = state.gt.toFixed(1) + '%';

    const res = calcDcf(state.fcf0, state.g, state.r, state.gt);
    if (!res) {
      $('warnBox').style.display = 'block';
      $('evVal').textContent = '发散';
      $('tvShareVal').textContent = '--';
      $('sensVal').textContent = '--';
      renderChart(null);
      reportState({ widget: 'dcf-valuation-sim', ...state, valid: false });
      return;
    }

    $('warnBox').style.display = 'none';
    const lowerR = calcDcf(state.fcf0, state.g, Math.max(state.gt + 0.5, state.r - 1), state.gt);
    const sensPct = lowerR ? Math.round(((lowerR.ev - res.ev) / res.ev) * 100) : 0;

    $('evVal').textContent = res.ev.toFixed(0) + ' 亿';
    $('tvShareVal').textContent = res.tvSharePct + '%';
    $('sensVal').textContent = '+' + sensPct + '%';
    renderChart(res);

    reportState({
      widget: 'dcf-valuation-sim',
      valid: true,
      fcf0: state.fcf0,
      growthPct: state.g,
      discountRatePct: state.r,
      terminalGrowthPct: state.gt,
      pvExplicit: Math.round(res.pvExplicit),
      pvTerminal: Math.round(res.pvTerminal),
      enterpriseValue: Math.round(res.ev),
      terminalSharePct: res.tvSharePct,
      rateCut1PctUpsidePct: sensPct,
    });
  }

  const presets = {
    base: { fcf0: 50, g: 14, r: 9.0, gt: 3.0 },
    hawk: { fcf0: 50, g: 14, r: 11.0, gt: 3.0 },
    dove: { fcf0: 50, g: 14, r: 7.0, gt: 3.0 },
    growth: { fcf0: 30, g: 28, r: 9.5, gt: 3.5 },
  };

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = presets[btn.getAttribute('data-preset')];
      Object.assign(state, p);
      $('fcfRange').value = String(state.fcf0);
      $('gRange').value = String(state.g);
      $('rRange').value = String(state.r);
      $('gtRange').value = String(state.gt);
      render();
    });
  });

  $('fcfRange').addEventListener('input', (e) => { state.fcf0 = Number(e.target.value); render(); });
  $('gRange').addEventListener('input', (e) => { state.g = Number(e.target.value); render(); });
  $('rRange').addEventListener('input', (e) => { state.r = Number(e.target.value); render(); });
  $('gtRange').addEventListener('input', (e) => { state.gt = Number(e.target.value); render(); });

  render();
  `,
);

const ENGLISH_CLOZE_WIDGET_HTML = wrapSketchWidget(
  '3 分钟英语语境完形微练',
  `
  .passage {
    font-size: 14.5px;
    line-height: 1.85;
    font-weight: 700;
  }
  .blank {
    display: inline-block;
    min-width: 96px;
    text-align: center;
    padding: 0 8px;
    margin: 0 3px;
    border: 2px solid var(--ink);
    border-radius: 7px;
    background: var(--cream);
    cursor: pointer;
    font-weight: 900;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .blank.active { background: var(--sky); }
  .blank.correct { background: var(--mint); }
  .blank.wrong { background: var(--coral); }
  .opt-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
    gap: 8px;
    margin-top: 8px;
  }
  .note-item {
    border-top: 2px dashed #C7BFA9;
    padding-top: 6px;
    margin-top: 6px;
    font-size: 12.5px;
    font-weight: 700;
  }
  `,
  `
  <div class="panel">
    <div class="between" style="margin-bottom:8px;">
      <h3 class="title">🎧 3 分钟语境完形：AI Podcast 精听片段</h3>
      <span id="scoreBadge" class="badge mint">进度 0 / 4</span>
    </div>
    <p class="passage" id="passageBox"></p>
  </div>

  <div class="panel">
    <div class="between">
      <div id="promptLabel" style="font-weight:900;font-size:13.5px;">点击上方任意空格选择最地道搭配</div>
      <div class="row">
        <button id="checkBtn" class="btn mint">✓ 提交核对</button>
        <button id="resetBtn" class="btn">↺ 重做</button>
      </div>
    </div>
    <div id="optGrid" class="opt-grid"></div>
    <div id="notesBox" style="display:none;margin-top:8px;"></div>
  </div>
  `,
  `
  const blanks = [
    {
      id: 0,
      answer: 'bottleneck',
      hint: '表示流程中卡住吞吐的“瓶颈”',
      options: ['bottleneck', 'deadlock', 'gridlock'],
      note: '① bottleneck：工程与商业高频词，指拖慢整条流水线的单点瓶颈（deadlock 偏并发死锁，gridlock 偏交通/政治僵局）。',
    },
    {
      id: 1,
      answer: 'pragmatic',
      hint: '表示务实、重实效而非空谈的',
      options: ['dramatic', 'pragmatic', 'erratic'],
      note: '② pragmatic：极地道的英文职场褒义词，表示“务实的、从实际效果出发的”。',
    },
    {
      id: 2,
      answer: 'double down on',
      hint: '表示看准有效方向后“加倍投入”',
      options: ['gloss over', 'back away from', 'double down on'],
      note: '③ double down on：播客超高频动词短语，意为“加码押注 / 加倍投入”。',
    },
    {
      id: 3,
      answer: 'compound',
      hint: '表示长期累积产生“复利效应”',
      options: ['compile', 'compound', 'compose'],
      note: '④ compound：做动词意为“复利式增长/叠加放大”，如 Small habits compound over time。',
    },
  ];

  const state = {
    activeIdx: 0,
    selections: {},
    checked: false,
  };
  const $ = (id) => document.getElementById(id);

  function getScore() {
    let s = 0;
    blanks.forEach((b) => {
      if (state.selections[b.id] === b.answer) s += 1;
    });
    return s;
  }

  function render() {
    const parts = [
      'When scaling an AI workflow, prompt wording is rarely the real ',
      '0',
      '. Great teams stay ',
      '1',
      ': they measure latency and failure traces first, then ',
      '2',
      ' tight feedback loops so every tiny fix can ',
      '3',
      ' over months.',
    ];

    const box = $('passageBox');
    box.innerHTML = '';
    parts.forEach((p) => {
      if (p === '0' || p === '1' || p === '2' || p === '3') {
        const idx = Number(p);
        const span = document.createElement('button');
        span.type = 'button';
        const picked = state.selections[idx];
        let cls = 'blank';
        if (state.checked) {
          cls += picked === blanks[idx].answer ? ' correct' : ' wrong';
        } else if (state.activeIdx === idx) {
          cls += ' active';
        }
        span.className = cls;
        span.textContent = picked || '( ' + (idx + 1) + ' )';
        span.addEventListener('click', () => {
          state.activeIdx = idx;
          render();
        });
        box.appendChild(span);
      } else {
        box.appendChild(document.createTextNode(p));
      }
    });

    const answeredCount = Object.keys(state.selections).length;
    const score = getScore();
    const badge = $('scoreBadge');
    if (state.checked) {
      badge.className = score === blanks.length ? 'badge mint' : 'badge coral';
      badge.textContent = '得分 ' + score + ' / ' + blanks.length;
    } else {
      badge.className = 'badge sky';
      badge.textContent = '进度 ' + answeredCount + ' / ' + blanks.length;
    }

    const cur = blanks[state.activeIdx];
    $('promptLabel').textContent = '空格 (' + (cur.id + 1) + ') 提示：' + cur.hint;
    const grid = $('optGrid');
    grid.innerHTML = '';
    cur.options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn' + (state.selections[cur.id] === opt ? ' active' : '');
      btn.textContent = opt;
      btn.addEventListener('click', () => {
        state.selections[cur.id] = opt;
        state.checked = false;
        if (state.activeIdx < blanks.length - 1) {
          state.activeIdx += 1;
        }
        render();
      });
      grid.appendChild(btn);
    });

    const notesBox = $('notesBox');
    if (state.checked) {
      notesBox.style.display = 'block';
      notesBox.innerHTML = blanks.map((b) => '<div class="note-item">' + b.note + '</div>').join('');
    } else {
      notesBox.style.display = 'none';
    }

    reportState({
      widget: 'english-context-cloze',
      activeBlank: state.activeIdx + 1,
      selections: state.selections,
      answeredCount,
      checked: state.checked,
      score: state.checked ? score : null,
      total: blanks.length,
    });
  }

  $('checkBtn').addEventListener('click', () => {
    state.checked = true;
    render();
  });

  $('resetBtn').addEventListener('click', () => {
    state.selections = {};
    state.checked = false;
    state.activeIdx = 0;
    render();
  });

  render();
  `,
);

const LRU_WIDGET_HTML = wrapSketchWidget(
  'LRU 双向链表 + 哈希表 O(1) 互动演示',
  `
  .chain {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding: 6px 2px;
  }
  .sentinel {
    flex-shrink: 0;
    font-size: 11.5px;
    font-weight: 900;
    padding: 5px 8px;
    border: 2px dashed var(--ink);
    border-radius: 7px;
    background: var(--paper);
  }
  .node {
    flex-shrink: 0;
    min-width: 72px;
    padding: 6px 9px;
    border: 2px solid var(--ink);
    border-radius: 9px;
    background: var(--cream);
    box-shadow: 2px 2px 0 var(--ink);
    text-align: center;
  }
  .node.mru { background: var(--mint); }
  .node.lru { background: var(--coral); }
  .node-k { font-size: 14px; font-weight: 900; }
  .node-v { font-size: 11.5px; font-weight: 700; color: var(--muted); }
  .arrow { font-weight: 900; font-size: 14px; flex-shrink: 0; }
  .map-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .map-chip {
    font-size: 12px;
    font-weight: 800;
    padding: 3px 8px;
    border: 2px solid var(--ink);
    border-radius: 7px;
    background: var(--sky);
  }
  .log {
    margin-top: 8px;
    padding: 7px 10px;
    background: var(--paper);
    border: 2px solid var(--ink);
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 800;
  }
  `,
  `
  <div class="panel">
    <div class="between" style="margin-bottom:8px;">
      <h3 class="title">LRU Cache · 双向链表 + HashMap O(1)</h3>
      <div class="row">
        <button class="btn active" data-cap="3">Cap = 3</button>
        <button class="btn" data-cap="4">Cap = 4</button>
        <span id="statBadge" class="badge coral">Hit 0 / Miss 0</span>
      </div>
    </div>

    <div class="row">
      <input id="keyInput" type="text" maxlength="4" value="D" style="width:68px;" placeholder="Key" />
      <input id="valInput" type="text" maxlength="8" value="40" style="width:74px;" placeholder="Val" />
      <button id="putBtn" class="btn mint">put(k, v)</button>
      <button id="getBtn" class="btn primary">get(k)</button>
      <button id="demoBtn" class="btn coral">▶ 演示淘汰</button>
      <button id="clearBtn" class="btn">清空</button>
    </div>
  </div>

  <div class="panel">
    <div class="between">
      <span style="font-weight:900;font-size:13px;">双向链表（左 MRU 最近使用 → 右 LRU 最久未用）</span>
      <span id="sizeText" class="muted">3 / 3</span>
    </div>
    <div id="chainBox" class="chain"></div>

    <div style="font-weight:900;font-size:12.5px;margin-top:6px;">HashMap 索引（O(1) 定位节点指针）</div>
    <div id="mapBox" class="map-grid"></div>

    <div id="logBox" class="log">初始化状态：已载入 A=10, B=20, C=30。试试 get(A) 或 put(D, 40)！</div>
  </div>
  `,
  `
  const state = {
    capacity: 3,
    entries: [
      { k: 'C', v: '30' },
      { k: 'B', v: '20' },
      { k: 'A', v: '10' },
    ],
    hits: 0,
    misses: 0,
    lastOp: 'init',
    evictedKey: null,
    log: '初始化状态：HEAD → C(30) ⇄ B(20) ⇄ A(10) → TAIL。试试 get(A) 或 put(D, 40)！',
  };
  const $ = (id) => document.getElementById(id);

  function render() {
    $('sizeText').textContent = state.entries.length + ' / ' + state.capacity;
    $('statBadge').textContent = 'Hit ' + state.hits + ' / Miss ' + state.misses;
    $('logBox').textContent = state.log;

    const chain = $('chainBox');
    chain.innerHTML = '<div class="sentinel">HEAD<br/>(MRU)</div>';
    state.entries.forEach((item, idx) => {
      chain.innerHTML += '<span class="arrow">⇄</span>';
      const cls = idx === 0 ? 'node mru' : idx === state.entries.length - 1 ? 'node lru' : 'node';
      chain.innerHTML +=
        '<div class="' + cls + '"><div class="node-k">' + item.k + '</div><div class="node-v">val=' + item.v + '</div></div>';
    });
    chain.innerHTML += '<span class="arrow">⇄</span><div class="sentinel">TAIL<br/>(LRU)</div>';

    const mapBox = $('mapBox');
    if (state.entries.length === 0) {
      mapBox.innerHTML = '<span class="muted">HashMap 为空</span>';
    } else {
      mapBox.innerHTML = state.entries
        .map((item) => '<span class="map-chip">"' + item.k + '" → Node(' + item.v + ')</span>')
        .join('');
    }

    reportState({
      widget: 'lru-cache-lab',
      capacity: state.capacity,
      size: state.entries.length,
      orderMruToLru: state.entries.map((e) => e.k + ':' + e.v),
      lastOp: state.lastOp,
      evictedKey: state.evictedKey,
      hits: state.hits,
      misses: state.misses,
    });
  }

  function doPut(k, v) {
    const key = k.trim().toUpperCase();
    if (!key) return;
    const val = v.trim() || '1';
    state.evictedKey = null;
    const idx = state.entries.findIndex((e) => e.k === key);
    if (idx !== -1) {
      state.entries.splice(idx, 1);
      state.entries.unshift({ k: key, v: val });
      state.lastOp = 'put_update(' + key + ',' + val + ')';
      state.log = 'O(1) Hash 命中 ' + key + '：原地更新 val=' + val + '，并 unlink → insertAfterHead！';
    } else {
      state.entries.unshift({ k: key, v: val });
      if (state.entries.length > state.capacity) {
        const evicted = state.entries.pop();
        state.evictedKey = evicted.k;
        state.lastOp = 'put_evict(' + key + ',' + val + ')';
        state.log = '容量已满！插入新节点 ' + key + ' 到 HEAD，同时 O(1) 淘汰尾节点 LRU=' + evicted.k + ' 并从 HashMap 删除。';
      } else {
        state.lastOp = 'put_insert(' + key + ',' + val + ')';
        state.log = 'O(1) 新建节点 ' + key + '=' + val + ' 插入 HEAD，写入 HashMap 指针。';
      }
    }
    render();
  }

  function doGet(k) {
    const key = k.trim().toUpperCase();
    if (!key) return;
    state.evictedKey = null;
    const idx = state.entries.findIndex((e) => e.k === key);
    if (idx === -1) {
      state.misses += 1;
      state.lastOp = 'get_miss(' + key + ')';
      state.log = 'O(1) Hash 未命中 ' + key + ' → 返回 -1。';
    } else {
      state.hits += 1;
      const [item] = state.entries.splice(idx, 1);
      state.entries.unshift(item);
      state.lastOp = 'get_hit(' + key + ')';
      state.log = 'O(1) Hash 命中 ' + key + '=' + item.v + ' → 摘除原位置并提升至 HEAD (MRU)！';
    }
    render();
  }

  $('putBtn').addEventListener('click', () => doPut($('keyInput').value, $('valInput').value));
  $('getBtn').addEventListener('click', () => doGet($('keyInput').value));
  $('demoBtn').addEventListener('click', () => {
    const nextChar = String.fromCharCode(65 + ((state.hits + state.misses + state.entries.length + 3) % 26));
    $('keyInput').value = nextChar;
    $('valInput').value = String((state.entries.length + 1) * 10);
    doPut(nextChar, $('valInput').value);
  });
  $('clearBtn').addEventListener('click', () => {
    state.entries = [];
    state.hits = 0;
    state.misses = 0;
    state.evictedKey = null;
    state.lastOp = 'clear';
    state.log = '已清空链表与 HashMap。';
    render();
  });

  document.querySelectorAll('[data-cap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cap]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.capacity = Number(btn.getAttribute('data-cap'));
      while (state.entries.length > state.capacity) {
        const popped = state.entries.pop();
        state.evictedKey = popped.k;
      }
      state.lastOp = 'resize(' + state.capacity + ')';
      state.log = '容量调整为 ' + state.capacity + '。';
      render();
    });
  });

  render();
  `,
);

export function createStarterSeed(locale: AppLocale = 'zh-CN'): {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
} {
  if (locale === 'en') {
    return createEnglishStarterSeed(wrapSketchWidget, makeInitialFsrs);
  }
  const now = new Date().toISOString();

  const plugins: KnowledgePluginWithCards[] = [
    {
      id: 'plug-harness',
      name: '现代 Harness 开发',
      shortName: 'Harness',
      tagline: 'Context 工程、KV Cache、MCP 工具协议与可透视 Agent Loop',
      icon: 'harness',
      accent: 'sky',
      tutorPersona: 'AI 系统架构师导师',
      systemPrompt:
        '你是实战派 AI 系统架构师导师，精通 Agent Loop、Context Engineering、KV Cache 命中优化、Compaction 状态折叠、MCP 工具分级与 Evals 闭环。解释概念时善用系统边界图、反例和具体 token / 延迟量级，禁止空泛口号。',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-harness-ctx-lab',
          pluginId: 'plug-harness',
          title: 'Context 预算与 Compaction 互动演示',
          tag: '互动卡片 · 核心',
          bentoSpan: 'feature',
          accent: 'sky',
          estimatedMinutes: 8,
          summary: '拖动滑块观察 System / Card / History 占比与阈值自动折叠如何释放上下文空间。',
          renderKind: 'interactive-html',
          content: CONTEXT_BUDGET_WIDGET_HTML,
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-cache',
          pluginId: 'plug-harness',
          title: 'KV Cache 前缀稳定铁律',
          tag: '降本 10x',
          bentoSpan: 'tall',
          accent: 'cream',
          estimatedMinutes: 6,
          summary: '为何 System Prompt 与工具 Schema 必须逐字节稳定置顶，避免动态变量击穿缓存。',
          renderKind: 'markdown',
          content: `## 为什么 90% 的 Agent 成本都浪费在击穿缓存？

当大模型推理时，已计算过的 **Prefix KV Cache** 可以被下一轮请求直接复用（如 DeepSeek 自动 Context Caching，命中部分价格直降一个数量级）。

### 三条铁律

1. **静态前缀绝对置顶**：把 \`System Rules + Tutor Persona + 工具 JSON Schema\` 固定在消息最前部，**一个字符都不要随轮次抖动**。
2. **动态状态永远放尾部**：当前时间戳、实时控件遥测、拖拽对比卡片，全部拼在最新的 \`user\` 消息或尾部上下文块中。
3. **Compaction 只折叠旧历史**：触发折叠后，用一段结构化「State Handoff」替代早期对话，**绝不改写系统前缀**。

> 反模式警示：把 \`当前时间: 21:45:03\` 写进 System Prompt 第一行，会导致每一秒发出的请求缓存命中率归零！`,
          highlights: [
            { id: 'hl-hc-1', text: '静态前缀绝对置顶', color: 'yellow' },
            { id: 'hl-hc-2', text: '动态状态永远放尾部', color: 'mint' },
          ],
          fsrs: makeInitialFsrs(0),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-mcp-lab',
          pluginId: 'plug-harness',
          title: 'MCP JSON-RPC 3-Step 握手实验台',
          tag: '互动卡片 · 协议',
          bentoSpan: 'wide',
          accent: 'lilac',
          estimatedMinutes: 8,
          summary: '单步演练 initialize → tools/list → tools/call，并切换 Tier 0/1 工具观察权限门控。',
          renderKind: 'interactive-html',
          content: MCP_HANDSHAKE_WIDGET_HTML,
          fsrs: makeInitialFsrs(4),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-loop',
          pluginId: 'plug-harness',
          title: 'Agent Loop 最小闭环与停止条件',
          tag: '架构骨架',
          bentoSpan: 'wide',
          accent: 'paper',
          estimatedMinutes: 7,
          summary: '把神秘的 Agent 还原为 40 行确定性 while 循环：状态注入、工具调用、步数封顶。',
          renderKind: 'markdown',
          content: `## Agent 本质不是魔法，而是受控循环

一个工程级 **Mini Agent Harness** 只需要四个清晰环节：

- **① Context Assembly**：组装稳定前缀 + 当前知识对象 + 历史摘要，计算精确 Token 预算。
- **② Model Decision**：模型要么直接产出文本，要么发出结构化 \`tool_call\`。
- **③ Guarded Execution**：工具按风险分级执行，将结果写回观测轨迹（Trace）。
- **④ Bounded Termination**：严格设置 **\`maxSteps = 4\`** 与超时熔断，绝不让 Agent 在生产环境死循环烧光额度。

### 关键判断标准
好 Harness 的标志不是「工具越多越好」，而是**每一步都在 X-Ray 面板里完全可观测、可复现、可回滚**。`,
          highlights: [
            { id: 'hl-hl-1', text: '受控循环', color: 'sky' },
            { id: 'hl-hl-2', text: 'maxSteps = 4', color: 'coral' },
          ],
          fsrs: makeInitialFsrs(12),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-tools',
          pluginId: 'plug-harness',
          title: '工具分级与 Permission Gate',
          tag: '安全边界',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 5,
          summary: 'Tier 0 只读自动放行，Tier 1 本地写入留快照，Tier 2 外部副作用必须确认。',
          renderKind: 'markdown',
          content: `## 像操作系统一样给工具划清权限

| 级别 | 典型工具 | 默认策略 | 保护机制 |
| :--- | :--- | :--- | :--- |
| **Tier 0** | \`read_card\` / \`list_cards\` | 自动放行 | 只读零副作用 |
| **Tier 1** | \`create_card\` / \`update_card\` | 审计放行 | **修改前自动写 Snapshot 快照** |
| **Tier 2** | 发邮件 / 删库 / 支付 | 强拦截 | 必须人工二次确认 |

**核心心法**：只要所有写操作都先落一份本地 JSON Snapshot，用户就永远敢放手让 Agent 帮自己重构笔记。`,
          highlights: [{ id: 'hl-ht-1', text: '修改前自动写 Snapshot 快照', color: 'mint' }],
          fsrs: makeInitialFsrs(24),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-eval',
          pluginId: 'plug-harness',
          title: '可观测 Trace 与 Evals 飞轮',
          tag: '工程质量',
          bentoSpan: 'square',
          accent: 'coral',
          estimatedMinutes: 5,
          summary: '每一次坏回答都是一条黄金测试用例：记录 Trace、归因上下文缺陷、回归验证。',
          renderKind: 'markdown',
          content: `## 没有 Evals 的 Prompt 调优就是盲人摸象

每次 Agent 答偏，先打开 **X-Ray Trace** 排查三件事：

1. **信息缺失**：目标卡片或对比卡片根本没进 Context？
2. **信号稀释**：历史太长没触发 **Compaction**，关键约束被埋在中间？
3. **工具误用**：Schema 描述含糊导致模型选错工具参数？

把真实线上错题沉淀成 20 条 **确定性断言 + LLM-as-Judge** 用例，改一次 Harness 跑一遍，迭代才有底气。`,
          highlights: [{ id: 'hl-he-1', text: '没有 Evals 的 Prompt 调优就是盲人摸象', color: 'coral' }],
          fsrs: makeInitialFsrs(36),
          order: 5,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-finance',
      name: '金融与经济',
      shortName: '金融经济',
      tagline: 'DCF 估值建模、财报勾稽、宏观通胀传导与债券久期直觉',
      icon: 'finance',
      accent: 'cream',
      tutorPersona: '宏观与估值分析师',
      systemPrompt:
        '你是买方宏观与基本面估值分析师导师。擅长用生活化类比与清晰数字算例讲透 DCF、财报三表勾稽、通胀传导、护城河 ROE 与债券久期。优先引导用户动手推演敏感性与反常识结论，并提示模型假设的边界条件。',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-fin-dcf-lab',
          pluginId: 'plug-finance',
          title: 'DCF 利率 vs 估值互动模拟器',
          tag: '互动卡片 · 估值',
          bentoSpan: 'wide',
          accent: 'cream',
          estimatedMinutes: 8,
          summary: '拉动 WACC 折现率与增速滑块，直观感受为何利率变动 1% 会剧烈重估成长股。',
          renderKind: 'interactive-html',
          content: DCF_SIMULATOR_WIDGET_HTML,
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-statements',
          pluginId: 'plug-finance',
          title: '财报三表勾稽：利润、资产与现金流',
          tag: '基本面必修',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 7,
          summary: '利润表看面子，资产负债表看底子，现金流量表看日子——用三表交叉排雷纸面富贵。',
          renderKind: 'markdown',
          content: `## 一句话看懂财报三表关系

- **资产负债表（快照）**：某个时点家底有多厚，恒等式 **\`资产 = 负债 + 所有者权益\`**。
- **利润表（录像）**：一段时间内账面赚了多少，按**权责发生制**确认收入（钱未必真到手）。
- **现金流量表（流水）**：真金白银到底进没进账，按**收付实现制**记录。

### 排雷黄金比值
长期盯住 **\`经营现金流净额 / 归母净利润\`**：
- 长期 **\`>= 1.0\`**：利润含金量高，下游回款强势；
- 利润暴涨但经营现金流持续为负，同时**应收账款与存货飙升**，高度警惕「纸面富贵」！`,
          highlights: [
            { id: 'hl-fs-1', text: '经营现金流净额 / 归母净利润', color: 'yellow' },
            { id: 'hl-fs-2', text: '应收账款与存货飙升', color: 'coral' },
          ],
          fsrs: makeInitialFsrs(6),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-inflation',
          pluginId: 'plug-finance',
          title: '通胀传导链与实际利率锚',
          tag: '宏观周期',
          bentoSpan: 'tall',
          accent: 'coral',
          estimatedMinutes: 6,
          summary: '从上游 PPI 到下游 CPI，再到大类资产定价之锚：实际利率 = 名义利率 - 通胀预期。',
          renderKind: 'markdown',
          content: `## 通胀如何一步步重塑资产价格？

### 1. 价格传导链条
\`能源与大宗商品 → PPI（工业出厂价） → 企业毛利挤压或提价 → CPI（居民消费） → 工资-物价螺旋\`

### 2. 定价总开关：实际利率
**\`实际利率 = 名义利率 - 通胀预期\`**

- 当通胀黏性超预期，央行被迫加息推升**实际利率**：
  - 现金流集中在远期的**长久期科技股 & 长债**承压最重；
  - 拥有强定价权、能把成本转嫁给消费者的**必需消费与资源品**更具韧性。
- 盯紧 **PPI - CPI 剪刀差**，能提前一个季度感知中游制造企业的盈利拐点！`,
          highlights: [
            { id: 'hl-fi-1', text: '实际利率 = 名义利率 - 通胀预期', color: 'coral' },
            { id: 'hl-fi-2', text: 'PPI - CPI 剪刀差', color: 'yellow' },
          ],
          fsrs: makeInitialFsrs(18),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-moat-roe',
          pluginId: 'plug-finance',
          title: '护城河与杜邦拆解 ROE',
          tag: '商业模式',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 5,
          summary: '同样是 20% ROE，高毛利、高周转还是高杠杆？拆开三因子一眼识别商业模式质量。',
          renderKind: 'markdown',
          content: `## 杜邦恒等式：看穿高 ROE 的真实来源

**\`ROE = 销售净利率 × 总资产周转率 × 权益乘数（杠杆）\`**

三种完全不同的赚钱姿势：
1. **高毛利型（品牌护城河）**：奢侈品、高端白酒、核心软件，靠定价权赚钱。
2. **高周转型（效率护城河）**：Costco、优质供应链零售，薄利但一年周转好几轮。
3. **高杠杆型（金融周期）**：银行、地产，顺风放大收益，逆风放大风险。

**分析口诀**：同样 20% ROE，优先选**低杠杆 + 高净利率 / 高周转**驱动的生意！`,
          highlights: [{ id: 'hl-fr-1', text: '低杠杆 + 高净利率 / 高周转', color: 'mint' }],
          fsrs: makeInitialFsrs(24),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-bond-duration',
          pluginId: 'plug-finance',
          title: '债券久期 (Duration) 与利率弹性',
          tag: '固收直觉',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 5,
          summary: '为什么 30 年期国债在降息 1% 时能大涨 20%？用修正久期公式一秒心算涨跌幅。',
          renderKind: 'markdown',
          content: `## 久期：债券对利率变动的「灵敏度放大器」

核心近似公式：
**\`债券价格涨跌幅 ΔP/P ≈ -修正久期 D_mod × 收益率变化 Δy\`**

### 一秒心算直觉
- 1 年期短债久期 ≈ \`1\`：利率降 \`1%\`，价格仅涨约 **\`+1%\`**（稳如存款）。
- 30 年期超长债久期 ≈ \`20\`：利率降 \`1%\`，价格暴涨约 **\`+20%\`**（反之加息 1% 也会回撤近 20%！）。

**延伸洞察**：不仅债券有久期，高估值成长股本质也是**超长久期资产**——可以把这张卡拖到 Agent 区与 DCF 互动卡对比！`,
          highlights: [{ id: 'hl-fb-1', text: 'ΔP/P ≈ -修正久期 D_mod × 收益率变化 Δy', color: 'sky' }],
          fsrs: makeInitialFsrs(30),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-video',
      name: '网课伴看台',
      shortName: '网课伴看',
      tagline: '本地视频零上传伴看、分块时间戳笔记与单帧截图视觉答疑',
      icon: 'video',
      accent: 'lilac',
      tutorPersona: '网课精讲与笔记助手',
      systemPrompt:
        '你是高效网课伴看与学习笔记助手。结合用户当前播放时间点前后 ±120 秒字幕、已生成的分块笔记，以及可选的单帧板书截图描述，帮用户秒懂卡壳点、补充直觉类比，并提炼可复习的时间戳精华笔记。',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-video-transformer',
          pluginId: 'plug-video',
          title: 'Transformer 注意力机制精讲（伴看台示例）',
          tag: '视频伴看 · 45m',
          bentoSpan: 'wide',
          accent: 'lilac',
          estimatedMinutes: 15,
          summary: '点击下方任意时间戳笔记立即跳转；也可载入你本机 MP4/WebM 课程，截图发问或粘贴字幕一键分块。',
          renderKind: 'video-companion',
          content:
            '本卡片演示「左看本地网课 + 右侧时间戳精炼笔记 + 随时截单帧问 Agent」的完整工作流。未选择本地视频时，你可以直接浏览下方 45 分钟示例课程的时间戳切片，或点击右侧 Agent 针对任意时间点追问！',
          videoMeta: {
            durationSec: 2700,
            transcript: [
              { startSec: 0, endSec: 180, text: '大家好，今天我们用 45 分钟彻底讲透 Transformer 的自注意力机制，从为什么 RNN 并行困难说起。' },
              { startSec: 180, endSec: 400, text: 'RNN 必须按时间步 t=1,2,3 串行传递隐藏状态 h_t，长距离依赖容易梯度消失，而且 GPU 算力吃不满。' },
              { startSec: 400, endSec: 650, text: '自注意力的核心直觉就像查字典：每个词同时生成 Query（我要找什么）、Key（我有什么特征）、Value（我的实际语义内容）。' },
              { startSec: 650, endSec: 860, text: '通过 Q 乘以 K 的转置得到任意两个词之间的相关性打分，再除以根号 d_k 防止点积方差过大把 Softmax 推入饱和区。' },
              { startSec: 860, endSec: 1120, text: '如果维度 d_k=64，不除以 8 会导致极大值在 Softmax 后接近 1，其余全为 0，反向传播梯度几乎消失。' },
              { startSec: 1120, endSec: 1450, text: '接下来看多头注意力 Multi-Head Attention：把向量拆成 h 个子空间，一个头关注指代关系，另一个头关注语法结构或位置邻近性。' },
              { startSec: 1450, endSec: 1750, text: '因为自注意力本身是置换不变的集合操作，我们必须注入位置编码 Positional Encoding 或现代大模型主流的 RoPE 旋转位置编码。' },
              { startSec: 1750, endSec: 2130, text: '解码器 Decoder 中必须加上因果掩码 Causal Mask，把未来位置设为负无穷，确保预测第 t 个词时绝不会偷看到 t+1 之后的答案。' },
              { startSec: 2130, endSec: 2450, text: '推理阶段每次只生成一个新 token，如果重复算前面所有词的 K 和 V 会是 O(N^2) 浪费，这就是 KV Cache 诞生的直接原因！' },
              { startSec: 2450, endSec: 2700, text: '总结一下：QKV 矩阵并行 + 缩放点积 + 多头子空间 + 因果掩码 + KV Cache，构成了现代大语言模型的底层发动机。' },
            ],
            notes: [
              {
                id: 'vn-1',
                timestampSec: 0,
                timeLabel: '00:00',
                title: '① 痛点引入：RNN 串行瓶颈',
                summary: 'RNN 按时间步依赖导致无法充分利用 GPU 并行计算，且长文本梯度易衰减。',
              },
              {
                id: 'vn-2',
                timestampSec: 400,
                timeLabel: '06:40',
                title: '② Q / K / V 查字典直觉',
                summary: '每个 Token 经三组投影矩阵生成 Query(查询)、Key(索引标签) 与 Value(语义载荷)。',
              },
              {
                id: 'vn-3',
                timestampSec: 650,
                timeLabel: '10:50',
                title: '③ 为什么要除以 √d_k？',
                summary: '控制点积方差为 1，防止大值落入 Softmax 饱和区造成梯度消失。',
              },
              {
                id: 'vn-4',
                timestampSec: 1450,
                timeLabel: '24:10',
                title: '④ 位置编码与 RoPE 旋转编码',
                summary: '注意力天生无序，需显式注入绝对或相对位置关系。',
              },
              {
                id: 'vn-5',
                timestampSec: 2130,
                timeLabel: '35:30',
                title: '⑤ 因果掩码与 KV Cache 推理加速',
                summary: '自回归推理缓存历史 Key/Value，将每步计算从整段重算降为增量更新。',
              },
            ],
          },
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-video-mapreduce',
          pluginId: 'plug-video',
          title: '长网课 Map-Reduce 15 分钟切片法',
          tag: '效率工作流',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 5,
          summary: '为什么 2 小时课程千万别一口气丢给大模型，而是按 10–15 分钟分块抽提再归并？',
          renderKind: 'markdown',
          content: `## 长视频字幕处理的黄金架构：Map-Reduce

把 2 小时（约 25,000 字）逐字稿直接塞进一次对话，模型会出现严重的 **Lost-in-the-Middle（中段遗忘）**，漏掉大量公式推导与关键例子。

### 两步拆解法
1. **Map（分块精抽）**：按每 **10–15 分钟** 切分时间窗，独立提取该段的 \`时间戳 + 一句话标题 + 关键结论\`。
2. **Reduce（全局收束）**：保留全部时间戳索引，在精读卡里按需点击跳转，问 Agent 时只注入当前播放点 **前后 ±120 秒** 字幕！

这样既**省 80% Token**，又确保回答精准贴合老师此刻正在讲的那一页 PPT。`,
          highlights: [
            { id: 'hl-vm-1', text: 'Lost-in-the-Middle（中段遗忘）', color: 'coral' },
            { id: 'hl-vm-2', text: '前后 ±120 秒', color: 'sky' },
          ],
          fsrs: makeInitialFsrs(12),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-video-cornell',
          pluginId: 'plug-video',
          title: '康奈尔网课笔记三栏心法',
          tag: '复习法',
          bentoSpan: 'square',
          accent: 'cream',
          estimatedMinutes: 4,
          summary: '别当抄 PPT 机器：边看边写「反问线索」，看完 3 分钟用自己的话做费曼收束。',
          renderKind: 'markdown',
          content: `## 避免「看时全懂、关掉全忘」

1. **线索栏（左）**：只记问题，如「为什么必须除以 √d_k？」
2. **笔记栏（右）**：记核心公式与反例，**绝不逐字抄 PPT**。
3. **便签收束（底）**：看完一节，点击卡片右上角「🗒️ 贴便签」，用两句话把最震撼的结论贴回 OS 桌面！`,
          highlights: [{ id: 'hl-vc-1', text: '绝不逐字抄 PPT', color: 'yellow' }],
          fsrs: makeInitialFsrs(24),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-video-frame-qa',
          pluginId: 'plug-video',
          title: '单帧截图 Vision Bridge 答疑技巧',
          tag: '多模态省流',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 4,
          summary: 'DeepSeek 专注深度推理，遇到复杂板书或架构图时，暂停截单帧经 Vision 槽位秒转文字再深讲。',
          renderKind: 'markdown',
          content: `## 为什么「按需单帧截图」远胜上传整段视频？

- 上传 1GB 网课慢、耗流量、且视觉模型抽帧极贵。
- 本台采用 **Browser Canvas 零上传单帧截取**：
  - 95% 纯文字讲解直接用字幕 + **DeepSeek 主力底座**；
  - 仅在遇到**公式板书 / 曲线图 / 架构框图**时点一次「📸 截当前帧问 Agent」，由可选视觉槽位精准转述画面，再交 DeepSeek 深入剖析！`,
          highlights: [{ id: 'hl-vf-1', text: 'Browser Canvas 零上传单帧截取', color: 'sky' }],
          fsrs: makeInitialFsrs(36),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-english',
      name: '英语精听',
      shortName: '英语精听',
      tagline: '3 分钟碎片语境完形、连读弱读解码与技术商业地道搭配',
      icon: 'english',
      accent: 'mint',
      tutorPersona: '地道英文播客教练',
      systemPrompt:
        '你是地道英文播客与职场沟通教练。注重语境搭配（Collocations）、连读弱读拆解与中英思维差异。回答简洁有节奏，优先给出 2 个真实高复用例句，并在用户做完完形后针对错题精准拆解近义词细微差别。',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-eng-cloze-lab',
          pluginId: 'plug-english',
          title: '3 分钟语境完形：AI Podcast 精练',
          tag: '互动卡片 · 碎片',
          bentoSpan: 'wide',
          accent: 'mint',
          estimatedMinutes: 3,
          summary: '手机通勤 3 分钟也能刷完！选出最地道搭配并提交，Agent 会同步看见你的做题选项并解析。',
          renderKind: 'interactive-html',
          content: ENGLISH_CLOZE_WIDGET_HTML,
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-eng-linking',
          pluginId: 'plug-english',
          title: '连读、弱读与失爆：听懂原生语速 4 把钥匙',
          tag: '听力解码',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 6,
          summary: '单词都认识却听成一团糊？问题不在词汇量，而在真实口语里的 4 种音变规律。',
          renderKind: 'markdown',
          content: `## 为什么看字幕全认识，盲听却卡壳？

1. **辅元连读 (Linking)**：\`pick it up\` 听起来像 **\`pi-ki-dup\`**，\`check out\` 像 \`che-kout\`。
2. **失去爆破 (Stop T/D)**：\`not bad\` / \`good point\` 中的 \`t/d\` 只摆口型不送气，听感像是短促停顿。
3. **功能词弱读 (Weak Forms)**：\`to / for / of / can\` 在句中几乎全弱化成央元音 **/ə/**（如 \`kind of\` → \`kinda\`）。
4. **意群重音 (Content Words)**：母语者靠**动词、名词、否定词**的重音抓意思，功能词根本不需要逐个听清！`,
          highlights: [
            { id: 'hl-el-1', text: '辅元连读 (Linking)', color: 'mint' },
            { id: 'hl-el-2', text: '功能词弱读 (Weak Forms)', color: 'yellow' },
          ],
          fsrs: makeInitialFsrs(8),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-eng-collocations',
          pluginId: 'plug-english',
          title: '高频技术与商业地道搭配 (Collocations)',
          tag: '表达升级',
          bentoSpan: 'square',
          accent: 'cream',
          estimatedMinutes: 5,
          summary: '用母语者真正挂在嘴边的动词短语替代生硬中式直译。',
          renderKind: 'markdown',
          content: `## 5 个让你瞬间变地道的表达

- **move the needle**：真正带来显著改变（例：*Will this feature actually move the needle?*）
- **sanity check**：快速做个常识性复核（例：*Can you give my numbers a quick sanity check?*）
- **trade-off**：权衡取舍（例：*There is always a trade-off between latency and accuracy.*）
- **double down on**：加倍投入有效方向
- **gloss over**：一带而过、刻意淡化问题`,
          highlights: [
            { id: 'hl-ec-1', text: 'move the needle', color: 'mint' },
            { id: 'hl-ec-2', text: 'sanity check', color: 'yellow' },
          ],
          fsrs: makeInitialFsrs(18),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-eng-shadowing',
          pluginId: 'plug-english',
          title: '3-Step 影子跟读法 (Shadowing)',
          tag: '口语闭环',
          bentoSpan: 'square',
          accent: 'lilac',
          estimatedMinutes: 5,
          summary: '每天只需精练 60 秒音频，比泛听 2 小时提分快 5 倍。',
          renderKind: 'markdown',
          content: `## 60 秒精听三步循环

1. **Step 1 盲听抓主干**：不看稿听 2 遍，说出 Who / What / Why。
2. **Step 2 对稿划音变**：标出听漏的连读与生词搭配，让右侧 Agent 拆解发音节奏。
3. **Step 3 延迟半拍跟读**：比原声晚 **0.5 秒** 模仿语调与重音起伏，连刷 3 遍形成口腔肌肉记忆！`,
          highlights: [{ id: 'hl-es-1', text: '延迟半拍跟读', color: 'sky' }],
          fsrs: makeInitialFsrs(30),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-algo',
      name: '算法与代码',
      shortName: '算法代码',
      tagline: '数据结构可视化直觉、高频面试套路模板与复杂度边界分析',
      icon: 'algo',
      accent: 'coral',
      tutorPersona: '算法面试拆题导师',
      systemPrompt:
        '你是顶级大厂算法面试拆题导师。讲解算法时遵循「暴力解痛点 → 关键不变量 → 最优数据结构 → 边界条件与复杂度」四步法，鼓励用户用苏格拉底追问自己推导出指针移动与状态转移，而不只是背代码。',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-algo-lru-lab',
          pluginId: 'plug-algo',
          title: 'LRU 双向链表 + HashMap O(1) 互动演示',
          tag: '互动卡片 · 必考',
          bentoSpan: 'wide',
          accent: 'coral',
          estimatedMinutes: 8,
          summary: '亲自执行 put / get 观察节点瞬间跃迁至 HEAD 与容量满时 O(1) 淘汰尾节点！',
          renderKind: 'interactive-html',
          content: LRU_WIDGET_HTML,
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-sliding',
          pluginId: 'plug-algo',
          title: '滑动窗口万能模板（双指针 O(n)）',
          tag: '高频套路',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 6,
          summary: '只要满足「连续子数组/子串 + 单调性」，右扩进窗、条件触发左缩，一次遍历出解。',
          renderKind: 'markdown',
          content: `## 滑动窗口三问口诀

遇到「最长 / 最短连续子数组（子串）」时，先确认**窗口扩张与收缩是否具备单调性**，随后套用统一骨架：

\`\`\`ts
let left = 0;
for (let right = 0; right < nums.length; right++) {
  // 1. 右指针进窗，更新窗口状态
  add(nums[right]);
  // 2. 窗口不合法（或已满足条件求最短）时，持续左缩
  while (shouldShrink()) {
    remove(nums[left]);
    left++;
  }
  // 3. 在合法区间更新最优解
  updateAnswer(left, right);
}
\`\`\`

**复杂度证明**：\`left\` 和 \`right\` 都只向右移动不回头，总操作次数严格 **\`O(n)\`**！`,
          highlights: [
            { id: 'hl-as-1', text: '单调性', color: 'coral' },
            { id: 'hl-as-2', text: 'O(n)', color: 'mint' },
          ],
          fsrs: makeInitialFsrs(6),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-dp',
          pluginId: 'plug-algo',
          title: '动态规划四步拆解心法',
          tag: '核心难点',
          bentoSpan: 'tall',
          accent: 'cream',
          estimatedMinutes: 8,
          summary: '告别玄学状态定义：先写暴力记忆化搜索，再把递归 DAG 翻成迭代填表与滚动压缩。',
          renderKind: 'markdown',
          content: `## 写不出状态转移？倒着推！

1. **定义子问题状态**：\`dp[i]\`（或 \`dp[i][j]\`）必须精确描述「走到当前决策点时的唯一状态」。
2. **找最后一步选择**：到达状态 \`i\` 的最后一步有几种合法来源？（选 / 不选、来自左 / 来自上）。
3. **写边界与遍历顺序**：保证计算 \`dp[i]\` 时，它依赖的前置状态都已经算完。
4. **空间滚动压缩**：若第 \`i\` 行只依赖第 \`i-1\` 行，用一维数组 + 合理逆序遍历即可省掉一维内存。

> 面试秘诀：先花 2 分钟写出 **DFS + Memo 记忆化搜索**，AC 逻辑稳了再转成自底向上 DP，零出错！`,
          highlights: [
            { id: 'hl-ad-1', text: '最后一步选择', color: 'yellow' },
            { id: 'hl-ad-2', text: 'DFS + Memo 记忆化搜索', color: 'mint' },
          ],
          fsrs: makeInitialFsrs(16),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-binary',
          pluginId: 'plug-algo',
          title: '二分查找：红蓝开区间永不死循环',
          tag: '边界利器',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 5,
          summary: '用 l = -1, r = n 红蓝染色不变量，彻底告别 mid+1 / mid-1 写错死循环的噩梦。',
          renderKind: 'markdown',
          content: `## 红蓝开区间万能二分

把数组分成左侧「红区 (不满足)」与右侧「蓝区 (满足)」：

\`\`\`ts
let l = -1, r = nums.length;
while (l + 1 < r) {
  const mid = (l + r) >> 1;
  if (isBlue(nums[mid])) r = mid;
  else l = mid;
}
// 结束后：l 指向最后一个红元素，r 指向第一个蓝元素！
\`\`\`

**永不死循环铁律**：循环条件 \`l + 1 < r\` 保证 \`mid\` 永远严格落在 \`(l, r)\` 之间！`,
          highlights: [{ id: 'hl-ab-1', text: 'while (l + 1 < r)', color: 'sky' }],
          fsrs: makeInitialFsrs(24),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-graph',
          pluginId: 'plug-algo',
          title: '图论三板斧：BFS、拓扑排序与并查集',
          tag: '数据结构',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 6,
          summary: '无权最短路用 BFS，依赖判环用入度拓扑，动态连通性用路径压缩并查集。',
          renderKind: 'markdown',
          content: `## 题型一眼映射表

- **无权图最短路径 / 最少步数** → **BFS 队列层序扩散**（第一次到达终点必是最短）。
- **课程依赖 / 任务调度 / 有向图判环** → **Kahn 拓扑排序**（入度为 0 入队，出队总数 \`< n\` 即有环）。
- **朋友圈合并 / 岛屿动态连通** → **并查集 Union-Find**（路径压缩 + 按秩合并，单次近似 \`O(α(n))\`）。`,
          highlights: [{ id: 'hl-ag-1', text: 'Kahn 拓扑排序', color: 'mint' }],
          fsrs: makeInitialFsrs(36),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
  ];

  const todayStr = now.slice(0, 10);

  const plans: StudyPlanItem[] = [
    {
      id: 'plan-1',
      text: '拉动 Context Budget 互动卡滑块，触发一次 Compaction 并打开右上角 X-Ray 透视',
      done: false,
      estimatedMinutes: 10,
      pluginId: 'plug-harness',
      cardId: 'card-harness-ctx-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-2',
      text: '在 DCF 估值模拟器对比加息 11% 与降息 7%，把「债券久期」卡拖给 Agent 联动对比',
      done: false,
      estimatedMinutes: 12,
      pluginId: 'plug-finance',
      cardId: 'card-fin-dcf-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-3',
      text: '3 分钟英语播客语境完形打卡，让教练辨析 bottleneck 与 deadlock',
      done: false,
      estimatedMinutes: 5,
      pluginId: 'plug-english',
      cardId: 'card-eng-cloze-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-4',
      text: '在 LRU 双向链表互动卡演练一次满容量淘汰，完成一次记忆巩固打卡',
      done: false,
      estimatedMinutes: 10,
      pluginId: 'plug-algo',
      cardId: 'card-algo-lru-lab',
      dueDate: todayStr,
      createdAt: now,
    },
  ];

  const stickies: StickyNote[] = [
    {
      id: 'sticky-1',
      title: 'KV Cache 铁律',
      text: 'System Prompt + 工具 Schema 永远置顶一字不动，动态遥测与对比卡片放尾部，缓存命中率拉满成本直降 90%。',
      accent: 'cream',
      pluginId: 'plug-harness',
      cardId: 'card-harness-cache',
      pinned: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sticky-2',
      title: '利率与长久期估值',
      text: '成长股 70%+ 价值在远期终值，WACC 每下降 1% 估值弹性巨大——本质和 30 年长债是同一根杠杆！',
      accent: 'coral',
      pluginId: 'plug-finance',
      cardId: 'card-fin-dcf-lab',
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { plugins, plans, stickies };
}

export function createSeedData(locale: AppLocale = 'zh-CN'): {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
} {
  return createStarterSeed(locale);
}
