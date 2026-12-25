import type {
  FSRSCardState,
  KnowledgePluginWithCards,
  StickyNote,
  StudyPlanItem,
} from '@learning-os/shared';

type WrapWidgetFn = (
  title: string,
  extraCss: string,
  bodyHtml: string,
  scriptJs: string,
  lang?: string,
) => string;

type MakeFsrsFn = (offsetHours?: number) => FSRSCardState;

function buildEnglishContextWidget(wrap: WrapWidgetFn): string {
  return wrap(
    'Context Budget & Compaction Simulator',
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
        <h3 class="title">Context Budget &amp; Compaction Simulator</h3>
        <div class="row">
          <span id="cacheBadge" class="badge sky">KV Prefix Stable</span>
          <span id="statusBadge" class="badge mint">Healthy</span>
        </div>
      </div>

      <div class="bar-track" aria-label="Token Budget Bar">
        <div id="segSys" class="seg sys">SYS</div>
        <div id="segCard" class="seg card">CARD</div>
        <div id="segHist" class="seg hist">HIST</div>
        <div id="threshLine" class="thresh-line" title="Compaction Threshold"></div>
      </div>

      <div class="between" style="margin-top:8px;">
        <div style="font-weight:900;font-size:14px;">
          Used <span id="totalText">0</span> / <span id="maxText">64,000</span> tok (<span id="pctText">0%</span>)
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
        <div class="slider-head"><span>1. Static System Prefix</span><span id="sysVal">4,000</span></div>
        <input id="sysRange" type="range" min="1500" max="14000" step="500" value="4000" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>2. Active Card + Compare</span><span id="cardVal">5,000</span></div>
        <input id="cardRange" type="range" min="1000" max="16000" step="500" value="5000" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>3. Chat History Turns</span><span id="turnsVal">10 turns (24,000)</span></div>
        <input id="turnsRange" type="range" min="2" max="28" step="1" value="10" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>4. Compaction Threshold</span><span id="threshVal">75%</span></div>
        <input id="threshRange" type="range" min="50" max="90" step="5" value="75" />
      </div>
    </div>

    <div class="panel">
      <div class="between">
        <div class="row">
          <button id="addTurnsBtn" class="btn coral">+ Add 5 Turns</button>
          <button id="compactBtn" class="btn mint">Run Compaction</button>
          <button id="resetBtn" class="btn">Reset</button>
        </div>
        <span id="savedText" class="muted">Adjust sliders to sync live budget state with the AI tutor</span>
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
      $('turnsVal').textContent = state.turns + ' turns (' + historyTokens.toLocaleString() + ')';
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
        badge.textContent = 'Over Threshold - Compact';
      } else if (state.compacted) {
        badge.className = 'badge mint';
        badge.textContent = 'Compacted - Saved ' + state.savedTokens.toLocaleString() + ' tok';
      } else {
        badge.className = 'badge mint';
        badge.textContent = 'Healthy';
      }

      const box = $('handoffBox');
      if (state.compacted) {
        box.style.display = 'block';
        box.textContent =
          'State Handoff (' + state.foldedSummaryTokens + ' tok): kept the last 4 turns and the full immutable system KV prefix while folding ' +
          Math.max(0, state.turns - 4) +
          ' earlier turns, saving ' +
          state.savedTokens.toLocaleString() +
          ' tokens.';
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

    $('sysRange').addEventListener('input', (e) => { state.systemTokens = Number(e.target.value); render(); });
    $('cardRange').addEventListener('input', (e) => { state.cardTokens = Number(e.target.value); render(); });
    $('turnsRange').addEventListener('input', (e) => {
      state.turns = Number(e.target.value);
      state.compacted = false;
      state.savedTokens = 0;
      render();
    });
    $('threshRange').addEventListener('input', (e) => { state.thresholdPct = Number(e.target.value); render(); });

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
        $('savedText').textContent = 'Fewer than 5 turns in history; compaction not needed.';
        render();
        return;
      }
      const beforeHist = state.turns * state.tokensPerTurn;
      state.foldedSummaryTokens = 950;
      const afterHist = state.foldedSummaryTokens + 4 * state.tokensPerTurn;
      state.savedTokens = Math.max(0, beforeHist - afterHist);
      state.compacted = true;
      $('savedText').textContent = 'Compaction complete while keeping the static KV prefix intact.';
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
      $('savedText').textContent = 'Restored default budget settings.';
      render();
    });

    render();
    `,
    'en',
  );
}

function buildEnglishMcpWidget(wrap: WrapWidgetFn): string {
  return wrap(
    'MCP JSON-RPC 3-Step Handshake Stepper',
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
        <h3 class="title">MCP JSON-RPC 2.0 Handshake Stepper</h3>
        <span id="phaseBadge" class="badge lilac">Step 1 / 3 - Capabilities</span>
      </div>
      <p class="muted" style="margin:6px 0 10px;">
        Step through Host-to-Server negotiation, tool discovery, and permission-checked tool execution.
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
          <button id="toolReadBtn" class="btn active">read_card (Tier 0 Read)</button>
          <button id="toolWriteBtn" class="btn">create_plan_item (Tier 1 Write)</button>
        </div>
        <label class="gate-pill">
          <input id="gateCheck" type="checkbox" checked />
          <span>Permission Gate ON</span>
        </label>
      </div>

      <div class="wire">
        <div>
          <div class="badge sky">Host -> MCP Server (Request)</div>
          <pre id="reqPre"></pre>
        </div>
        <div>
          <div class="badge mint">MCP Server -> Host (Response)</div>
          <pre id="resPre"></pre>
        </div>
      </div>

      <div class="between" style="margin-top:10px;">
        <span id="explainText" style="font-weight:800;font-size:13px;"></span>
        <button id="nextBtn" class="btn lilac">Next Step -></button>
      </div>
    </div>
    `,
    `
    const state = { step: 1, tool: 'read_card', permissionGate: true };
    const $ = (id) => document.getElementById(id);

    function buildPayloads() {
      if (state.step === 1) {
        return {
          phase: 'Step 1 / 3 - Capabilities',
          method: 'initialize',
          explain: 'The host declares protocol version and client info; the server responds with supported capabilities.',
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
          phase: 'Step 2 / 3 - Tool Discovery',
          method: 'tools/list',
          explain: 'The host fetches JSON Schema definitions and mounts them into the cacheable prefix.',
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
        phase: 'Step 3 / 3 - Tool Execution',
        method: 'tools/call',
        explain: gated
          ? 'Tier 1 writes pass through the permission gate, recording an audit trace before saving.'
          : isWrite
            ? 'Warning: permission gate is off; Tier 1 writes proceed directly.'
            : 'Tier 0 read-only tools execute immediately with zero side effects.',
        req: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: isWrite
            ? { name: 'create_plan_item', arguments: { text: 'Review MCP handshake flow', estimatedMinutes: 10 } }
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
                  ? 'Saved to plans.json and synced to the home checklist.'
                  : 'Loaded card "Minimal Agent Loop & Stop Conditions" (1,420 chars).',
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
      $('nextBtn').textContent = state.step < 3 ? 'Next Step ->' : 'Restart Step 1';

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
      el.addEventListener('click', () => { state.step = Number(el.getAttribute('data-step')); render(); });
    });
    $('toolReadBtn').addEventListener('click', () => { state.tool = 'read_card'; state.step = 3; render(); });
    $('toolWriteBtn').addEventListener('click', () => { state.tool = 'create_plan_item'; state.step = 3; render(); });
    $('gateCheck').addEventListener('change', (e) => { state.permissionGate = e.target.checked; render(); });
    $('nextBtn').addEventListener('click', () => { state.step = state.step >= 3 ? 1 : state.step + 1; render(); });

    render();
    `,
    'en',
  );
}

function buildEnglishDcfWidget(wrap: WrapWidgetFn): string {
  return wrap(
    'DCF Discount Rate vs Valuation Simulator',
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
        <h3 class="title">DCF Rate vs. Valuation Seesaw</h3>
        <div class="row">
          <button class="btn" data-preset="base">Base</button>
          <button class="btn coral" data-preset="hawk">High Rate 11%</button>
          <button class="btn mint" data-preset="dove">Rate Cut 7%</button>
          <button class="btn sky" data-preset="growth">High Growth</button>
        </div>
      </div>

      <div id="warnBox" class="warn" style="display:none;margin-bottom:8px;">
        WACC (r) must stay strictly above terminal growth (g) for terminal value to converge.
      </div>

      <div class="kpis">
        <div class="kpi">
          <div class="kpi-label">Implied EV ($M)</div>
          <div id="evVal" class="kpi-val">--</div>
        </div>
        <div class="kpi sky">
          <div class="kpi-label">Terminal Value Share</div>
          <div id="tvShareVal" class="kpi-val">--</div>
        </div>
        <div class="kpi coral">
          <div class="kpi-label">-1% Rate Upside</div>
          <div id="sensVal" class="kpi-val">--</div>
        </div>
      </div>
    </div>

    <div class="panel" style="padding:8px 10px;">
      <svg id="chart" viewBox="0 0 520 148" preserveAspectRatio="xMidYMid meet"></svg>
    </div>

    <div class="grid-2">
      <div class="slider-box">
        <div class="slider-head"><span>Initial FCF ($M)</span><span id="fcfText">$50M</span></div>
        <input id="fcfRange" type="range" min="10" max="200" step="5" value="50" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>5-Yr CAGR (g)</span><span id="gText">14%</span></div>
        <input id="gRange" type="range" min="0" max="35" step="1" value="14" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>Discount Rate (WACC)</span><span id="rText">9.0%</span></div>
        <input id="rRange" type="range" min="5" max="16" step="0.5" value="9" />
      </div>
      <div class="slider-box">
        <div class="slider-head"><span>Terminal Growth</span><span id="gtText">3.0%</span></div>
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
      if (!res) { svg.innerHTML = ''; return; }
      const items = [...res.years, { label: 'Terminal', pv: res.pvTerminal, isTv: true }];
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
        html += '<text x="' + (x + barW / 2) + '" y="' + (y - 6) + '" text-anchor="middle" font-size="11.5" font-weight="900" fill="#1F1E1C">$' + d.pv.toFixed(0) + 'M</text>';
        html += '<text x="' + (x + barW / 2) + '" y="140" text-anchor="middle" font-size="12" font-weight="800" fill="#1F1E1C">' + d.label + '</text>';
      });
      svg.innerHTML = html;
    }

    function render() {
      $('fcfText').textContent = '$' + state.fcf0 + 'M';
      $('gText').textContent = state.g + '%';
      $('rText').textContent = state.r.toFixed(1) + '%';
      $('gtText').textContent = state.gt.toFixed(1) + '%';

      const res = calcDcf(state.fcf0, state.g, state.r, state.gt);
      if (!res) {
        $('warnBox').style.display = 'block';
        $('evVal').textContent = 'Invalid';
        $('tvShareVal').textContent = '--';
        $('sensVal').textContent = '--';
        renderChart(null);
        reportState({ widget: 'dcf-valuation-sim', ...state, valid: false });
        return;
      }

      $('warnBox').style.display = 'none';
      const lowerR = calcDcf(state.fcf0, state.g, Math.max(state.gt + 0.5, state.r - 1), state.gt);
      const sensPct = lowerR ? Math.round(((lowerR.ev - res.ev) / res.ev) * 100) : 0;

      $('evVal').textContent = '$' + res.ev.toFixed(0) + 'M';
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
        Object.assign(state, presets[btn.getAttribute('data-preset')]);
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
    'en',
  );
}

function buildEnglishClozeWidget(wrap: WrapWidgetFn): string {
  return wrap(
    '3-Minute Context Cloze Practice',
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
        <h3 class="title">3-Minute Context Cloze: Tech Podcast Excerpt</h3>
        <span id="scoreBadge" class="badge mint">Progress 0 / 4</span>
      </div>
      <p class="passage" id="passageBox"></p>
    </div>

    <div class="panel">
      <div class="between">
        <div id="promptLabel" style="font-weight:900;font-size:13.5px;">Select any blank above to choose the most natural collocation</div>
        <div class="row">
          <button id="checkBtn" class="btn mint">Check Answers</button>
          <button id="resetBtn" class="btn">Reset</button>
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
        hint: 'A single stage that limits total throughput',
        options: ['bottleneck', 'deadlock', 'gridlock'],
        note: '1. bottleneck: common in engineering and ops for a single choke point limiting throughput.',
      },
      {
        id: 1,
        answer: 'pragmatic',
        hint: 'Focused on practical outcomes over theory',
        options: ['dramatic', 'pragmatic', 'erratic'],
        note: '2. pragmatic: natural workplace adjective meaning practical and results-driven.',
      },
      {
        id: 2,
        answer: 'double down on',
        hint: 'Invest even more heavily in something that works',
        options: ['gloss over', 'back away from', 'double down on'],
        note: '3. double down on: idiomatic phrasal verb meaning to increase commitment to a winning approach.',
      },
      {
        id: 3,
        answer: 'compound',
        hint: 'Grow cumulatively over time like interest',
        options: ['compile', 'compound', 'compose'],
        note: '4. compound: used as a verb for small gains that accumulate nonlinearly over time.',
      },
    ];

    const state = { activeIdx: 0, selections: {}, checked: false };
    const $ = (id) => document.getElementById(id);

    function getScore() {
      let s = 0;
      blanks.forEach((b) => { if (state.selections[b.id] === b.answer) s += 1; });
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
          span.addEventListener('click', () => { state.activeIdx = idx; render(); });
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
        badge.textContent = 'Score ' + score + ' / ' + blanks.length;
      } else {
        badge.className = 'badge sky';
        badge.textContent = 'Progress ' + answeredCount + ' / ' + blanks.length;
      }

      const cur = blanks[state.activeIdx];
      $('promptLabel').textContent = 'Blank (' + (cur.id + 1) + ') hint: ' + cur.hint;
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
          if (state.activeIdx < blanks.length - 1) state.activeIdx += 1;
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

    $('checkBtn').addEventListener('click', () => { state.checked = true; render(); });
    $('resetBtn').addEventListener('click', () => {
      state.selections = {};
      state.checked = false;
      state.activeIdx = 0;
      render();
    });

    render();
    `,
    'en',
  );
}

function buildEnglishLruWidget(wrap: WrapWidgetFn): string {
  return wrap(
    'LRU Doubly-Linked List + HashMap O(1) Demo',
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
        <h3 class="title">LRU Cache - Doubly-Linked List + HashMap O(1)</h3>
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
        <button id="demoBtn" class="btn coral">Step Eviction</button>
        <button id="clearBtn" class="btn">Clear</button>
      </div>
    </div>

    <div class="panel">
      <div class="between">
        <span style="font-weight:900;font-size:13px;">Doubly-Linked List (MRU left -> LRU right)</span>
        <span id="sizeText" class="muted">3 / 3</span>
      </div>
      <div id="chainBox" class="chain"></div>

      <div style="font-weight:900;font-size:12.5px;margin-top:6px;">HashMap Index (O(1) Node Lookup)</div>
      <div id="mapBox" class="map-grid"></div>

      <div id="logBox" class="log">Initialized with C(30) <-> B(20) <-> A(10). Try get(A) or put(D, 40).</div>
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
      log: 'Initialized with HEAD -> C(30) <-> B(20) <-> A(10) -> TAIL. Try get(A) or put(D, 40).',
    };
    const $ = (id) => document.getElementById(id);

    function render() {
      $('sizeText').textContent = state.entries.length + ' / ' + state.capacity;
      $('statBadge').textContent = 'Hit ' + state.hits + ' / Miss ' + state.misses;
      $('logBox').textContent = state.log;

      const chain = $('chainBox');
      chain.innerHTML = '<div class="sentinel">HEAD<br/>(MRU)</div>';
      state.entries.forEach((item, idx) => {
        chain.innerHTML += '<span class="arrow">&harr;</span>';
        const cls = idx === 0 ? 'node mru' : idx === state.entries.length - 1 ? 'node lru' : 'node';
        chain.innerHTML +=
          '<div class="' + cls + '"><div class="node-k">' + item.k + '</div><div class="node-v">val=' + item.v + '</div></div>';
      });
      chain.innerHTML += '<span class="arrow">&harr;</span><div class="sentinel">TAIL<br/>(LRU)</div>';

      const mapBox = $('mapBox');
      if (state.entries.length === 0) {
        mapBox.innerHTML = '<span class="muted">HashMap is empty</span>';
      } else {
        mapBox.innerHTML = state.entries
          .map((item) => '<span class="map-chip">"' + item.k + '" -> Node(' + item.v + ')</span>')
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
        state.log = 'O(1) Hash hit on ' + key + ': updated val=' + val + ' and moved node to HEAD.';
      } else {
        state.entries.unshift({ k: key, v: val });
        if (state.entries.length > state.capacity) {
          const evicted = state.entries.pop();
          state.evictedKey = evicted.k;
          state.lastOp = 'put_evict(' + key + ',' + val + ')';
          state.log = 'Capacity full: inserted ' + key + ' at HEAD and evicted LRU tail ' + evicted.k + ' in O(1).';
        } else {
          state.lastOp = 'put_insert(' + key + ',' + val + ')';
          state.log = 'O(1) inserted ' + key + '=' + val + ' at HEAD and indexed in HashMap.';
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
        state.log = 'O(1) Hash miss on ' + key + ' -> returned -1.';
      } else {
        state.hits += 1;
        const [item] = state.entries.splice(idx, 1);
        state.entries.unshift(item);
        state.lastOp = 'get_hit(' + key + ')';
        state.log = 'O(1) Hash hit on ' + key + '=' + item.v + ' -> unlinked and promoted to HEAD (MRU).';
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
      state.log = 'Cleared list and HashMap.';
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
        state.log = 'Resized capacity to ' + state.capacity + '.';
        render();
      });
    });

    render();
    `,
    'en',
  );
}

export function createEnglishStarterSeed(
  wrap: WrapWidgetFn,
  makeInitialFsrs: MakeFsrsFn,
): {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
} {
  const now = new Date().toISOString();
  const todayStr = now.slice(0, 10);

  const plugins: KnowledgePluginWithCards[] = [
    {
      id: 'plug-harness',
      name: 'Agent Harness',
      shortName: 'Harness',
      tagline: 'Context engineering, KV cache prefixes, MCP tool protocols, and transparent loops',
      icon: 'harness',
      accent: 'sky',
      tutorPersona: 'AI Systems Architect Tutor',
      systemPrompt:
        'You are a practical AI systems architect tutor covering agent loops, context budgeting, KV cache stability, compaction, MCP tool permissions, and evaluation loops. Use concrete token counts, clear diagrams, and counter-examples.',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-harness-ctx-lab',
          pluginId: 'plug-harness',
          title: 'Context Budget & Compaction Simulator',
          tag: 'Interactive · Core',
          bentoSpan: 'feature',
          accent: 'sky',
          estimatedMinutes: 8,
          summary: 'Drag sliders to inspect System, Card, and History token shares and trigger compaction.',
          renderKind: 'interactive-html',
          content: buildEnglishContextWidget(wrap),
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-cache',
          pluginId: 'plug-harness',
          title: 'KV Cache Prefix Stability Rules',
          tag: 'Cost Control',
          bentoSpan: 'tall',
          accent: 'cream',
          estimatedMinutes: 6,
          summary: 'Keep system instructions and tool schemas byte-stable at the front so prefix caching hits.',
          renderKind: 'markdown',
          content: `## Why Small Prompt Edits Break Prefix Caching

Inference engines reuse **Prefix KV Cache** across turns only when the leading tokens match byte-for-byte.

### Three Practical Rules

1. **Pin static instructions at the top**: keep \`System Rules + Persona + Tool Schemas\` unchanged across turns.
2. **Append dynamic state at the tail**: place timestamps, widget telemetry, and comparison cards inside the latest user turn.
3. **Compact only older turns**: replace earlier history with a structured handoff summary without altering the static prefix.

> Anti-pattern: injecting a live clock timestamp on line 1 of the system prompt invalidates the cache on every single turn.`,
          highlights: [
            { id: 'hl-hc-1', text: 'Pin static instructions at the top', color: 'yellow' },
            { id: 'hl-hc-2', text: 'Append dynamic state at the tail', color: 'mint' },
          ],
          fsrs: makeInitialFsrs(0),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-mcp-lab',
          pluginId: 'plug-harness',
          title: 'MCP JSON-RPC 3-Step Handshake Stepper',
          tag: 'Interactive · Protocol',
          bentoSpan: 'wide',
          accent: 'lilac',
          estimatedMinutes: 8,
          summary: 'Walk through initialize, tools/list, and tools/call while toggling permission checks.',
          renderKind: 'interactive-html',
          content: buildEnglishMcpWidget(wrap),
          fsrs: makeInitialFsrs(4),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-loop',
          pluginId: 'plug-harness',
          title: 'Minimal Agent Loop & Stop Conditions',
          tag: 'Architecture',
          bentoSpan: 'wide',
          accent: 'paper',
          estimatedMinutes: 7,
          summary: 'A dependable agent loop is a bounded loop with clear state assembly, tool guards, and a step cap.',
          renderKind: 'markdown',
          content: `## Bounded Execution Over Uncontrolled Loops

A reliable local harness needs four clear stages:

- **1. Context Assembly**: combine the static prefix, active card, and recent turns with an explicit token estimate.
- **2. Model Step**: the model either answers directly or emits a structured \`tool_call\`.
- **3. Guarded Tool Execution**: run read or write tools according to risk tier and emit trace events.
- **4. Bounded Termination**: enforce **\`maxSteps\`** and abort signals so runs always stop cleanly.

### Key Metric
A good harness makes every context block, tool call, and write snapshot inspectable and reversible.`,
          highlights: [
            { id: 'hl-hl-1', text: 'Bounded Execution', color: 'sky' },
            { id: 'hl-hl-2', text: 'maxSteps', color: 'coral' },
          ],
          fsrs: makeInitialFsrs(12),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-tools',
          pluginId: 'plug-harness',
          title: 'Tool Permission Tiers & Rollback',
          tag: 'Safety',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 5,
          summary: 'Separate read-only tools, audited local writes with snapshots, and explicit approval actions.',
          renderKind: 'markdown',
          content: `## Separate Capabilities by Side Effects

| Tier | Example Tools | Default Policy | Safeguard |
| :--- | :--- | :--- | :--- |
| **Tier 0** | \`read_card\` / \`list_cards\` | Auto-allow | Read-only, zero side effects |
| **Tier 1** | \`create_card\` / \`update_card\` | Audited write | **Automatic local snapshot before edit** |
| **Tier 2** | Custom scripts / external actions | Explicit approval | Requires user review before running |

**Core principle**: saving a local revision before every write makes AI-assisted editing safe to undo.`,
          highlights: [{ id: 'hl-ht-1', text: 'Automatic local snapshot before edit', color: 'mint' }],
          fsrs: makeInitialFsrs(24),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-harness-eval',
          pluginId: 'plug-harness',
          title: 'Execution Traces & Regression Evals',
          tag: 'Quality',
          bentoSpan: 'square',
          accent: 'coral',
          estimatedMinutes: 5,
          summary: 'Inspect traces before editing prompts: check missing context, dilution, or vague tool schemas.',
          renderKind: 'markdown',
          content: `## Debug From Traces, Not Guesswork

Whenever an answer misses the mark, inspect the trace timeline for three root causes:

1. **Missing evidence**: did the relevant card or reference chunk enter the context?
2. **Signal dilution**: did long history bury key constraints before **compaction** kicked in?
3. **Tool ambiguity**: did an unclear schema parameter cause the wrong tool arguments?

Turn recurring failure cases into deterministic unit tests before tweaking prompts.`,
          highlights: [{ id: 'hl-he-1', text: 'Debug From Traces, Not Guesswork', color: 'coral' }],
          fsrs: makeInitialFsrs(36),
          order: 5,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-finance',
      name: 'Finance & Economics',
      shortName: 'Finance',
      tagline: 'DCF valuation modeling, financial statements, real interest rates, and bond duration',
      icon: 'finance',
      accent: 'cream',
      tutorPersona: 'Macro & Valuation Analyst',
      systemPrompt:
        'You are a buy-side macro and fundamental valuation analyst tutor. Teach DCF, financial statements, inflation transmission, DuPont ROE, and duration using clear numerical examples and boundary checks.',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-fin-dcf-lab',
          pluginId: 'plug-finance',
          title: 'DCF Discount Rate vs. Valuation Simulator',
          tag: 'Interactive · Valuation',
          bentoSpan: 'wide',
          accent: 'cream',
          estimatedMinutes: 8,
          summary: 'Move WACC and growth sliders to see why a 1% rate change swings long-duration valuations.',
          renderKind: 'interactive-html',
          content: buildEnglishDcfWidget(wrap),
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-statements',
          pluginId: 'plug-finance',
          title: 'Three Financial Statements & Cash Quality',
          tag: 'Fundamentals',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 7,
          summary: 'Cross-check income, balance sheet, and cash flow to spot paper profits early.',
          renderKind: 'markdown',
          content: `## How the Three Statements Connect

- **Balance Sheet (snapshot)**: assets, liabilities, and equity at a point in time (\`Assets = Liabilities + Equity\`).
- **Income Statement (accrual)**: revenue and earnings recognized over a period, not necessarily collected in cash yet.
- **Cash Flow Statement (cash)**: actual cash entering and leaving the business.

### Core Quality Check
Track **\`Operating Cash Flow / Net Income\`** across several years:
- Consistently **\`>= 1.0\`** signals strong cash conversion.
- Rising net income alongside weak cash flow and **surging receivables or inventory** is a classic warning sign.`,
          highlights: [
            { id: 'hl-fs-1', text: 'Operating Cash Flow / Net Income', color: 'yellow' },
            { id: 'hl-fs-2', text: 'surging receivables or inventory', color: 'coral' },
          ],
          fsrs: makeInitialFsrs(6),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-inflation',
          pluginId: 'plug-finance',
          title: 'Inflation Transmission & Real Interest Rates',
          tag: 'Macro',
          bentoSpan: 'tall',
          accent: 'coral',
          estimatedMinutes: 6,
          summary: 'Follow price pressures from PPI to CPI and see how real rates reprice long-duration assets.',
          renderKind: 'markdown',
          content: `## How Inflation Reprices Assets

### 1. Transmission Chain
\`Commodities -> PPI (producer prices) -> Margin squeeze or price hikes -> CPI (consumer prices) -> Policy rates\`

### 2. The Core Anchor: Real Rate
**\`Real Rate = Nominal Rate - Inflation Expectations\`**

- Rising **real rates** hit long-duration assets hardest because most cash flows arrive far in the future.
- Watching the **PPI vs. CPI spread** often signals margin turns for midstream manufacturers a quarter early.`,
          highlights: [
            { id: 'hl-fi-1', text: 'Real Rate = Nominal Rate - Inflation Expectations', color: 'coral' },
            { id: 'hl-fi-2', text: 'PPI vs. CPI spread', color: 'yellow' },
          ],
          fsrs: makeInitialFsrs(18),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-moat-roe',
          pluginId: 'plug-finance',
          title: 'Economic Moats & DuPont ROE Decomposition',
          tag: 'Business Models',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 5,
          summary: 'Break ROE into margin, asset turnover, and leverage to compare business quality.',
          renderKind: 'markdown',
          content: `## DuPont Identity

**\`ROE = Net Margin * Asset Turnover * Equity Multiplier\`**

Three distinct ways to reach 20% ROE:
1. **High Margin**: strong pricing power and brand or software moats.
2. **High Turnover**: thin margins paired with fast inventory rotation.
3. **High Leverage**: amplifies returns in good cycles and losses in downturns.

Prefer **low-leverage ROE driven by margin or turnover**.`,
          highlights: [{ id: 'hl-fr-1', text: 'low-leverage ROE driven by margin or turnover', color: 'mint' }],
          fsrs: makeInitialFsrs(24),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-fin-bond-duration',
          pluginId: 'plug-finance',
          title: 'Bond Duration & Rate Sensitivity',
          tag: 'Fixed Income',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 5,
          summary: 'Estimate bond price moves instantly using modified duration and yield changes.',
          renderKind: 'markdown',
          content: `## Duration as a Sensitivity Multiplier

Core linear approximation:
**\`Price Change % ≈ -Modified Duration * Yield Change\`**

- 1-year bill (duration ~1): a 1% yield drop lifts price by roughly **+1%**.
- 30-year bond (duration ~20): a 1% yield drop lifts price by roughly **+20%** (and a 1% hike cuts it similarly).

Drag this card into the AI pane alongside the DCF card to compare bond duration with growth equities.`,
          highlights: [{ id: 'hl-fb-1', text: 'Price Change % ≈ -Modified Duration * Yield Change', color: 'sky' }],
          fsrs: makeInitialFsrs(30),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-video',
      name: 'Video Courses',
      shortName: 'Video',
      tagline: 'Local video playback with jumpable timestamp notes and on-demand single-frame Q&A',
      icon: 'video',
      accent: 'lilac',
      tutorPersona: 'Lecture Notes & Study Coach',
      systemPrompt:
        'You are a structured lecture study assistant. Use the transcript around the active timestamp, highlight notes, and any captured slide frame to clarify hard concepts concisely and suggest clean timestamped notes.',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-video-transformer',
          pluginId: 'plug-video',
          title: 'Transformer Self-Attention Walkthrough (Demo)',
          tag: 'Video · 45m',
          bentoSpan: 'wide',
          accent: 'lilac',
          estimatedMinutes: 15,
          summary: 'Jump across 5 timestamped highlights or load any local MP4/WebM lecture to take live notes.',
          renderKind: 'video-companion',
          content:
            'This sample card demonstrates local video playback alongside timestamped highlight notes and single-frame slide capture. Click any highlight note to jump to that timestamp, or ask the AI tutor about the current segment.',
          videoMeta: {
            durationSec: 2700,
            transcript: [
              { startSec: 0, endSec: 180, text: 'Welcome! Today we walk through Transformer self-attention in 45 minutes, starting from why RNNs bottleneck parallel training.' },
              { startSec: 180, endSec: 400, text: 'RNNs pass hidden states sequentially step by step, which limits GPU utilization and makes long-range gradients decay.' },
              { startSec: 400, endSec: 650, text: 'Self-attention works like soft dictionary lookup: every token projects into Query, Key, and Value vectors.' },
              { startSec: 650, endSec: 860, text: 'We take the dot product of Q and K transpose and divide by the square root of d_k so softmax does not saturate.' },
              { startSec: 860, endSec: 1120, text: 'Without scaling by sqrt(d_k), large dot products push softmax into flat regions where gradients nearly vanish.' },
              { startSec: 1120, endSec: 1450, text: 'Multi-head attention splits representations into subspaces so different heads can track syntax, coreference, and locality in parallel.' },
              { startSec: 1450, endSec: 1750, text: 'Because attention is permutation-invariant, positional encodings such as sinusoidal or RoPE inject token order.' },
              { startSec: 1750, endSec: 2130, text: 'Autoregressive decoders apply a causal mask setting future positions to negative infinity before softmax.' },
              { startSec: 2130, endSec: 2450, text: 'During generation, caching past Key and Value tensors avoids recomputing the entire prefix on every new token.' },
              { startSec: 2450, endSec: 2700, text: 'To recap: QKV projections, sqrt(d_k) scaling, multi-head subspaces, causal masking, and KV caching form the core engine.' },
            ],
            notes: [
              {
                id: 'vn-1',
                timestampSec: 0,
                timeLabel: '00:00',
                title: '1. Why RNNs Bottleneck Parallelism',
                summary: 'Sequential hidden-state updates under-utilize GPUs and struggle with long-range dependencies.',
              },
              {
                id: 'vn-2',
                timestampSec: 400,
                timeLabel: '06:40',
                title: '2. Query / Key / Value Intuition',
                summary: 'Each token projects into a query vector, an index key, and a semantic value payload.',
              },
              {
                id: 'vn-3',
                timestampSec: 650,
                timeLabel: '10:50',
                title: '3. Why Divide by sqrt(d_k)?',
                summary: 'Keeps dot-product variance near 1 so softmax stays out of saturated low-gradient regions.',
              },
              {
                id: 'vn-4',
                timestampSec: 1450,
                timeLabel: '24:10',
                title: '4. Positional Encoding & RoPE',
                summary: 'Self-attention is order-agnostic, so relative or absolute positions must be injected.',
              },
              {
                id: 'vn-5',
                timestampSec: 2130,
                timeLabel: '35:30',
                title: '5. Causal Mask & KV Cache',
                summary: 'Caching historical K/V tensors reduces per-token decoding from full-prefix recomputation.',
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
          title: 'Chunked Lecture Notes (Map-Reduce)',
          tag: 'Workflow',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 5,
          summary: 'Split long 2-hour transcripts into 10-15 minute windows to preserve details and save tokens.',
          renderKind: 'markdown',
          content: `## Why Chunk Long Lecture Transcripts?

Dumping a full 2-hour transcript into one prompt causes **lost-in-the-middle** omission of formulas and examples.

### Two-Step Approach
1. **Map**: extract timestamped titles and key points per 10-15 minute block.
2. **Focused Q&A**: inject only **+/- 120 seconds** around the active playback timestamp when asking follow-up questions.`,
          highlights: [
            { id: 'hl-vm-1', text: 'lost-in-the-middle', color: 'coral' },
            { id: 'hl-vm-2', text: '+/- 120 seconds', color: 'sky' },
          ],
          fsrs: makeInitialFsrs(12),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-video-cornell',
          pluginId: 'plug-video',
          title: 'Cornell Method for Video Lectures',
          tag: 'Study Habit',
          bentoSpan: 'square',
          accent: 'cream',
          estimatedMinutes: 4,
          summary: 'Write questions instead of transcribing slides, then pin a 2-sentence takeaway sticky.',
          renderKind: 'markdown',
          content: `## Retain More After Closing the Video

1. **Cue questions**: record the core "why" questions as they appear.
2. **Concise notes**: capture derivations and edge cases; **never copy slides verbatim**.
3. **Sticky recap**: pin a 2-sentence summary note back to your home board right after finishing.`,
          highlights: [{ id: 'hl-vc-1', text: 'never copy slides verbatim', color: 'yellow' }],
          fsrs: makeInitialFsrs(24),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-video-frame-qa',
          pluginId: 'plug-video',
          title: 'On-Demand Single-Frame Slide Q&A',
          tag: 'Visual Q&A',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 4,
          summary: 'Capture just the paused diagram or equation frame instead of uploading an entire video.',
          renderKind: 'markdown',
          content: `## Why Single-Frame Capture Beats Video Uploads

- Uploading multi-gigabyte courses is slow and wasteful.
- **Browser Canvas single-frame capture** sends only the paused formula or diagram when you actually need visual help.`,
          highlights: [{ id: 'hl-vf-1', text: 'Browser Canvas single-frame capture', color: 'sky' }],
          fsrs: makeInitialFsrs(36),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-english',
      name: 'English Practice',
      shortName: 'English',
      tagline: 'Short context cloze drills, connected speech decoding, and practical collocations',
      icon: 'english',
      accent: 'mint',
      tutorPersona: 'Native Podcast & Collocations Coach',
      systemPrompt:
        'You are a clear, practical English podcast and workplace communication coach. Focus on collocations, connected speech, and nuance differences using 2 realistic example sentences.',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-eng-cloze-lab',
          pluginId: 'plug-english',
          title: '3-Minute Context Cloze: Tech Podcast',
          tag: 'Interactive · Quick Drill',
          bentoSpan: 'wide',
          accent: 'mint',
          estimatedMinutes: 3,
          summary: 'Pick the natural collocation for each blank; the AI tutor sees your answers for nuance review.',
          renderKind: 'interactive-html',
          content: buildEnglishClozeWidget(wrap),
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-eng-linking',
          pluginId: 'plug-english',
          title: 'Connected Speech: 4 Keys to Natural Speed',
          tag: 'Listening',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 6,
          summary: 'Linking, unreleased stops, weak function words, and content-word stress explain fast speech.',
          renderKind: 'markdown',
          content: `## Why Spoken English Sounds Different From Text

1. **Consonant-vowel linking**: \`pick it up\` flows together as \`pi-ki-dup\`.
2. **Unreleased stops (Stop T/D)**: \`good point\` holds the final \`d\` without a burst.
3. **Weak function words**: \`to / for / of / can\` reduce toward schwa (/ə/).
4. **Content-word stress**: focus on stressed nouns, verbs, and negatives to track meaning effortlessly.`,
          highlights: [
            { id: 'hl-el-1', text: 'Consonant-vowel linking', color: 'mint' },
            { id: 'hl-el-2', text: 'Weak function words', color: 'yellow' },
          ],
          fsrs: makeInitialFsrs(8),
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-eng-collocations',
          pluginId: 'plug-english',
          title: 'High-Frequency Tech & Work Collocations',
          tag: 'Expressions',
          bentoSpan: 'square',
          accent: 'cream',
          estimatedMinutes: 5,
          summary: 'Replace stiff literal translations with concise everyday workplace phrases.',
          renderKind: 'markdown',
          content: `## 5 Natural Expressions Worth Keeping

- **move the needle**: create measurable impact (*Will this change actually move the needle?*)
- **sanity check**: quick common-sense verification (*Can you give these numbers a quick sanity check?*)
- **trade-off**: balanced compromise between competing goals
- **double down on**: invest further in what already works
- **gloss over**: briefly skip past an important detail`,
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
          title: '3-Step Shadowing Routine',
          tag: 'Speaking',
          bentoSpan: 'square',
          accent: 'lilac',
          estimatedMinutes: 5,
          summary: 'Focused 60-second shadowing builds rhythm faster than hours of passive listening.',
          renderKind: 'markdown',
          content: `## 60-Second Active Loop

1. **Listen blind twice**: summarize who, what, and why without looking at text.
2. **Mark reductions**: highlight linked phrases and unfamiliar collocations.
3. **Shadow half a beat behind**: match rhythm and intonation out loud three times.`,
          highlights: [{ id: 'hl-es-1', text: 'Shadow half a beat behind', color: 'sky' }],
          fsrs: makeInitialFsrs(30),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    {
      id: 'plug-algo',
      name: 'Algorithms & Code',
      shortName: 'Algorithms',
      tagline: 'Interactive data structures, interview templates, and clean complexity invariants',
      icon: 'algo',
      accent: 'coral',
      tutorPersona: 'Coding Interview Mentor',
      systemPrompt:
        'You are a pragmatic coding interview mentor. Break problems down from brute-force bottleneck to key invariant, optimal data structure, and edge-case complexity checks.',
      createdAt: now,
      updatedAt: now,
      cards: [
        {
          id: 'card-algo-lru-lab',
          pluginId: 'plug-algo',
          title: 'LRU Doubly-Linked List + HashMap O(1) Demo',
          tag: 'Interactive · Classic',
          bentoSpan: 'wide',
          accent: 'coral',
          estimatedMinutes: 8,
          summary: 'Run put and get live to watch MRU promotion and O(1) tail eviction.',
          renderKind: 'interactive-html',
          content: buildEnglishLruWidget(wrap),
          fsrs: makeInitialFsrs(0),
          order: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-sliding',
          pluginId: 'plug-algo',
          title: 'Sliding Window Template (O(n))',
          tag: 'Pattern',
          bentoSpan: 'feature',
          accent: 'paper',
          estimatedMinutes: 6,
          summary: 'When a contiguous subarray problem is monotonic, expand right and shrink left in linear time.',
          renderKind: 'markdown',
          content: `## Sliding Window Skeleton

Whenever a contiguous subarray or substring problem exhibits **monotonicity**, use one consistent skeleton:

\`\`\`ts
let left = 0;
for (let right = 0; right < nums.length; right++) {
  add(nums[right]);
  while (shouldShrink()) {
    remove(nums[left]);
    left++;
  }
  updateAnswer(left, right);
}
\`\`\`

**Complexity**: both pointers only move forward, guaranteeing **\`O(n)\`** total work.`,
          highlights: [
            { id: 'hl-as-1', text: 'monotonicity', color: 'coral' },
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
          title: '4-Step Dynamic Programming Breakdown',
          tag: 'Core Topic',
          bentoSpan: 'tall',
          accent: 'cream',
          estimatedMinutes: 8,
          summary: 'Start from memoized recursion, identify the last decision, then convert to bottom-up tables.',
          renderKind: 'markdown',
          content: `## Derive Transitions Backward

1. **Define state cleanly**: \`dp[i]\` must capture every choice constraint needed going forward.
2. **Inspect the last decision**: list all valid predecessors leading into state \`i\`.
3. **Set base cases & iteration order**: compute every dependency before reading it.
4. **Compress space**: roll 2D rows into 1D when row \`i\` only reads row \`i - 1\`.

> Tip: write **DFS + Memoization** first to lock in correctness, then translate to iterative DP.`,
          highlights: [
            { id: 'hl-ad-1', text: 'last decision', color: 'yellow' },
            { id: 'hl-ad-2', text: 'DFS + Memoization', color: 'mint' },
          ],
          fsrs: makeInitialFsrs(16),
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-binary',
          pluginId: 'plug-algo',
          title: 'Binary Search: Open-Interval Invariant',
          tag: 'Boundaries',
          bentoSpan: 'square',
          accent: 'sky',
          estimatedMinutes: 5,
          summary: 'Maintain l = -1 and r = n with while (l + 1 < r) to avoid off-by-one infinite loops.',
          renderKind: 'markdown',
          content: `## Loop-Safe Partition Template

Partition the array into left "red" (false) and right "blue" (true):

\`\`\`ts
let l = -1, r = nums.length;
while (l + 1 < r) {
  const mid = (l + r) >> 1;
  if (isBlue(nums[mid])) r = mid;
  else l = mid;
}
// l = last red index, r = first blue index
\`\`\`

Because **\`while (l + 1 < r)\`** keeps \`mid\` strictly between \`l\` and \`r\`, the loop always terminates.`,
          highlights: [{ id: 'hl-ab-1', text: 'while (l + 1 < r)', color: 'sky' }],
          fsrs: makeInitialFsrs(24),
          order: 3,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'card-algo-graph',
          pluginId: 'plug-algo',
          title: 'Graph Trio: BFS, Topological Sort & Union-Find',
          tag: 'Data Structures',
          bentoSpan: 'square',
          accent: 'mint',
          estimatedMinutes: 6,
          summary: 'Map unweighted shortest path to BFS, DAG cycles to Kahn sort, and dynamic components to DSU.',
          renderKind: 'markdown',
          content: `## Quick Problem Mapping

- **Unweighted shortest path** -> **BFS queue** (first visit is guaranteed shortest).
- **Dependency order / cycle detection** -> **Kahn topological sort** (popped count \`< n\` means cycle).
- **Dynamic connectivity** -> **Union-Find (DSU)** with path compression and union by rank.`,
          highlights: [{ id: 'hl-ag-1', text: 'Kahn topological sort', color: 'mint' }],
          fsrs: makeInitialFsrs(36),
          order: 4,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
  ];

  const plans: StudyPlanItem[] = [
    {
      id: 'plan-1',
      text: 'Adjust sliders in Context Budget Simulator, run Compaction, and inspect the trace panel',
      done: false,
      estimatedMinutes: 10,
      pluginId: 'plug-harness',
      cardId: 'card-harness-ctx-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-2',
      text: 'Compare 11% vs 7% WACC in the DCF Simulator and compare it with Bond Duration',
      done: false,
      estimatedMinutes: 12,
      pluginId: 'plug-finance',
      cardId: 'card-fin-dcf-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-3',
      text: 'Complete the 3-minute English context cloze and ask the tutor about bottleneck vs deadlock',
      done: false,
      estimatedMinutes: 5,
      pluginId: 'plug-english',
      cardId: 'card-eng-cloze-lab',
      dueDate: todayStr,
      createdAt: now,
    },
    {
      id: 'plan-4',
      text: 'Trigger a full-capacity eviction in the LRU Cache interactive demo and log a memory review',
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
      title: 'KV Cache Golden Rule',
      text: 'Keep system instructions and tool schemas byte-identical at the front; append dynamic state at the tail for high cache hit rates.',
      accent: 'cream',
      pluginId: 'plug-harness',
      cardId: 'card-harness-cache',
      pinned: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sticky-2',
      title: 'Rates & Long-Duration Value',
      text: 'When 70%+ of a DCF sits in terminal value, a 1% drop in WACC moves valuation sharply - just like long-term bonds.',
      accent: 'coral',
      pluginId: 'plug-finance',
      cardId: 'card-fin-dcf-lab',
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { plugins, plans, stickies };
}
