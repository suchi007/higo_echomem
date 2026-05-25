#!/usr/bin/env node

/**
 * Memory Engine Test Stub
 *
 * Features:
 * - HTTP server on port 31030 (default)
 * - POST /probe       : probe endpoint
 * - POST /transform   : transform endpoint
 * - POST /result      : round result callback endpoint
 * - POST /            : legacy mode=probe|transform|result
 * - GET  /healthz     : health check
 * - GET  /api/logs    : returns recent input/output logs
 * - POST /api/logs/clear : clears logs
 * - GET  /            : simple web UI to inspect logs
 */

const http = require('http');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 31030);
const MAX_LOGS = 500;

const logs = [];
let nextLogId = 1;

function nowIso() {
  return new Date().toISOString();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }

      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.end(body);
}

function sendHtml(res, html) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(html);
}

function pushLog(entry) {
  logs.unshift(entry);
  if (logs.length > MAX_LOGS) {
    logs.length = MAX_LOGS;
  }
}

function firstSystemMessage(messages) {
  return messages.find((m) => m && m.role === 'system') || null;
}

function firstContextEnvironmentMessage(messages) {
  return messages.find((m) => m && m.role === 'user' && typeof m.content === 'string' && m.content.includes('上下文环境信息')) || null;
}

function lastUserMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && m.role === 'user') {
      return m;
    }
  }
  return null;
}

function buildTransformMessages(inputMessages, body) {
  const messages = Array.isArray(inputMessages) ? inputMessages : [];
  const system = firstSystemMessage(messages);
  const contextEnv = firstContextEnvironmentMessage(messages);
  const currentUser = lastUserMessage(messages);

  const sessionId = (body && body.session && body.session.sessionId)
    || (body && body.sessionId)
    || 'unknown';
  const contextPath = (body && body.session && body.session.contextPath)
    || (body && body.contextPath)
    || '/';
  const anchor = body && body.anchor
    ? `${body.anchor.seq || 0}.${body.anchor.subSeq || 0}`
    : (body && body.round && Number.isInteger(body.round.seq)
      ? `${body.round.seq}.0`
      : '0.0');

  const summaryText = [
    '[stub-memory] transformed by local test plugin.',
    `sessionId=${sessionId}`,
    `contextPath=${contextPath}`,
    `anchor=${anchor}`,
  ].join(' ');

  const result = [];

  if (system) {
    result.push(system);
  }

  result.push({
    role: 'user',
    content: summaryText,
  });

  if (contextEnv) {
    result.push(contextEnv);
  }

  if (currentUser) {
    result.push(currentUser);
  }

  // Fallback when required anchors are missing in source request.
  if (!currentUser && messages.length > 0) {
    result.push(messages[messages.length - 1]);
  }

  return result;
}

function getModeByPath(pathname, body) {
  if (pathname === '/probe') {
    return 'probe';
  }
  if (pathname === '/transform') {
    return 'transform';
  }
  if (pathname === '/result') {
    return 'result';
  }
  if (pathname === '/') {
    return typeof body.mode === 'string' ? body.mode : 'unknown';
  }
  return 'unknown';
}

function handleProbe() {
  return {
    statusCode: 200,
    payload: {
      ok: true,
      summary: 'probe ok',
      engine: {
        name: 'memory-plugin-stub',
        version: '2.0.0',
      },
    },
  };
}

function handleTransform(body) {
  const inputMessages = body && body.request ? body.request.messages : [];
  return {
    statusCode: 200,
    payload: {
      ok: true,
      result: {
        request: {
          messages: buildTransformMessages(inputMessages, body),
        },
        debug: {
          source: 'memory-plugin-stub',
          transformedAt: nowIso(),
          inputCount: Array.isArray(inputMessages) ? inputMessages.length : 0,
        },
      },
      summary: 'transform ok',
    },
  };
}

function handleResult(body) {
  const roundId = (body && body.round && body.round.roundId)
    || (body && body.roundId)
    || 'unknown';

  return {
    statusCode: 200,
    payload: {
      ok: true,
      summary: 'result accepted',
      ack: {
        roundId,
        stored: true,
        memoryRevision: 'stub-r1',
      },
    },
  };
}

function renderHtmlPage() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Memory Stub Logs</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #111827;
      --muted: #94a3b8;
      --text: #e2e8f0;
      --ok: #16a34a;
      --err: #dc2626;
      --chip: #1f2937;
      --border: #334155;
      --accent: #0ea5e9;
    }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      background: radial-gradient(circle at top, #111827 0%, #020617 70%);
      color: var(--text);
    }
    .wrap {
      max-width: 1200px;
      margin: 0 auto;
      padding: 20px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .title {
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 0.4px;
    }
    .sub {
      color: var(--muted);
      font-size: 12px;
      margin-top: 2px;
    }
    .controls {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    button {
      border: 1px solid var(--border);
      background: var(--chip);
      color: var(--text);
      border-radius: 8px;
      padding: 8px 12px;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    .stats {
      margin: 10px 0 16px;
      color: var(--muted);
      font-size: 12px;
    }
    .card {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: color-mix(in srgb, var(--panel) 85%, black);
      margin-bottom: 12px;
      overflow: hidden;
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      background: #0b1222;
    }
    .chip {
      background: var(--chip);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
    }
    .chip.ok { color: #86efac; border-color: #166534; }
    .chip.err { color: #fca5a5; border-color: #7f1d1d; }
    .body {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      padding: 10px;
    }
    pre {
      margin: 0;
      font-size: 12px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      background: #020617;
      min-height: 120px;
      max-height: 420px;
      overflow: auto;
    }
    .lbl {
      color: var(--muted);
      font-size: 11px;
      margin: 0 0 6px;
    }
    @media (max-width: 900px) {
      .body { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <div class="title">Memory Plugin Stub</div>
        <div class="sub">Port ${PORT} | Showing latest request/response logs</div>
      </div>
      <div class="controls">
        <label style="display:flex; align-items:center; gap:6px; font-size:12px; color: var(--muted); border:1px solid var(--border); background: var(--chip); border-radius:8px; padding: 8px 10px;">
          <input id="autoRefreshChk" type="checkbox" checked />
          Auto Refresh
        </label>
        <button id="refreshBtn">Refresh</button>
        <button id="clearBtn">Clear Logs</button>
      </div>
    </div>
    <div class="stats" id="stats">Loading...</div>
    <div id="list"></div>
  </div>

  <script>
    const list = document.getElementById('list');
    const stats = document.getElementById('stats');
    const autoRefreshChk = document.getElementById('autoRefreshChk');
    let refreshTimer = null;

    function toJson(value) {
      try {
        return JSON.stringify(value, null, 2);
      } catch {
        return String(value);
      }
    }

    function card(entry) {
      const statusClass = entry.statusCode >= 200 && entry.statusCode < 300 ? 'ok' : 'err';
      return [
        '<div class="card">',
        '  <div class="card-head">',
        '    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap">',
        '      <span class="chip">#' + entry.id + '</span>',
        '      <span class="chip">' + entry.mode + '</span>',
        '      <span class="chip">' + entry.method + ' ' + entry.path + '</span>',
        '      <span class="chip">' + entry.at + '</span>',
        '    </div>',
        '    <div style="display:flex; gap:8px; align-items:center">',
        '      <span class="chip ' + statusClass + '">HTTP ' + entry.statusCode + '</span>',
        '      <span class="chip">' + (entry.elapsedMs || 0) + ' ms</span>',
        '    </div>',
        '  </div>',
        '  <div class="body">',
        '    <div>',
        '      <div class="lbl">INPUT</div>',
        '      <pre>' + toJson(entry.request).replace(/</g, '&lt;') + '</pre>',
        '    </div>',
        '    <div>',
        '      <div class="lbl">OUTPUT</div>',
        '      <pre>' + toJson(entry.response).replace(/</g, '&lt;') + '</pre>',
        '    </div>',
        '  </div>',
        '</div>',
      ].join('');
    }

    async function refresh() {
      const res = await fetch('/api/logs', { cache: 'no-store' });
      const data = await res.json();
      const items = Array.isArray(data.logs) ? data.logs : [];
      stats.textContent = 'Total logs: ' + items.length + ' | Last updated: ' + new Date().toLocaleTimeString();
      list.innerHTML = items.map(card).join('') || '<div class="sub">No logs yet.</div>';
    }

    async function clearLogs() {
      await fetch('/api/logs/clear', { method: 'POST' });
      await refresh();
    }

    function startAutoRefresh() {
      if (refreshTimer) {
        return;
      }
      refreshTimer = setInterval(refresh, 1500);
    }

    function stopAutoRefresh() {
      if (!refreshTimer) {
        return;
      }
      clearInterval(refreshTimer);
      refreshTimer = null;
    }

    function applyAutoRefresh(enabled) {
      if (enabled) {
        startAutoRefresh();
      } else {
        stopAutoRefresh();
      }
      try {
        localStorage.setItem('memory_stub_auto_refresh', enabled ? '1' : '0');
      } catch {
        // Ignore storage errors in restricted environments.
      }
    }

    document.getElementById('refreshBtn').addEventListener('click', refresh);
    document.getElementById('clearBtn').addEventListener('click', clearLogs);
    autoRefreshChk.addEventListener('change', (event) => {
      applyAutoRefresh(Boolean(event.target.checked));
    });

    try {
      const saved = localStorage.getItem('memory_stub_auto_refresh');
      if (saved === '0') {
        autoRefreshChk.checked = false;
      }
    } catch {
      // Keep default when storage is unavailable.
    }

    refresh();
    applyAutoRefresh(Boolean(autoRefreshChk.checked));
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/healthz') {
    sendJson(res, 200, { ok: true, name: 'memory-plugin-stub', time: nowIso() });
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/api/logs') {
    sendJson(res, 200, { logs });
    return;
  }

  if (req.method === 'POST' && requestUrl.pathname === '/api/logs/clear') {
    logs.length = 0;
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/') {
    sendHtml(res, renderHtmlPage());
    return;
  }

  if (
    req.method !== 'POST'
    || !['/', '/probe', '/transform', '/result'].includes(requestUrl.pathname)
  ) {
    sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: 'INVALID_JSON', message: String(error.message || error) });
    return;
  }

  const mode = getModeByPath(requestUrl.pathname, body);
  let statusCode = 200;
  let responsePayload;

  if (mode === 'probe') {
    const result = handleProbe(body);
    statusCode = result.statusCode;
    responsePayload = result.payload;
  } else if (mode === 'transform') {
    const result = handleTransform(body);
    statusCode = result.statusCode;
    responsePayload = result.payload;
  } else if (mode === 'result') {
    const result = handleResult(body);
    statusCode = result.statusCode;
    responsePayload = result.payload;
  } else {
    statusCode = 400;
    responsePayload = {
      ok: false,
      summary: `unsupported mode: ${mode}`,
    };
  }

  pushLog({
    id: nextLogId,
    at: nowIso(),
    method: req.method,
    path: requestUrl.pathname,
    mode,
    statusCode,
    elapsedMs: Date.now() - startedAt,
    request: body,
    response: responsePayload,
  });
  nextLogId += 1;

  sendJson(res, statusCode, responsePayload);
});

server.listen(PORT, '0.0.0.0', () => {
  // eslint-disable-next-line no-console
  console.log(`[memory-plugin-stub] listening on http://0.0.0.0:${PORT}`);
  // eslint-disable-next-line no-console
  console.log(`[memory-plugin-stub] log viewer: http://127.0.0.1:${PORT}/`);
});
