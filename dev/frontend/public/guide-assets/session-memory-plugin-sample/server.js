#!/usr/bin/env node

const http = require('http');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 31030);
const MAX_LOGS = Number(process.env.MAX_LOGS || 500);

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
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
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
  const anchor = body && body.round && Number.isInteger(body.round.seq)
    ? `${body.round.seq}.0`
    : (body && body.anchor
      ? `${body.anchor.seq || 0}.${body.anchor.subSeq || 0}`
      : '0.0');

  const summaryText = [
    '[sample-memory] transformed by sample plugin.',
    `sessionId=${sessionId}`,
    `contextPath=${contextPath}`,
    `anchor=${anchor}`,
  ].join(' ');

  const result = [];
  if (system) result.push(system);
  result.push({ role: 'user', content: summaryText });
  if (contextEnv) result.push(contextEnv);
  if (currentUser) result.push(currentUser);
  if (!currentUser && messages.length > 0) result.push(messages[messages.length - 1]);

  return result;
}

function handleProbe() {
  return {
    statusCode: 200,
    payload: {
      ok: true,
      summary: 'probe ok',
      engine: { name: 'sample-memory-plugin', version: '2.0.0' },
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
          source: 'sample-memory-plugin',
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
        memoryRevision: 'sample-r1',
      },
    },
  };
}

function handleMemoryQuery(body) {
  const action = body && typeof body.action === 'string' ? body.action : 'unknown';
  const fixedExplanation = '这是 31030 桩插件的固定测试解释：memory_query 的 query/result 由插件自定义，当前为示例固定返回。';

  if (action === 'help') {
    return {
      statusCode: 200,
      payload: {
        ok: true,
        summary: fixedExplanation,
        result: {
          explanation: fixedExplanation,
          mode: 'memory_query',
          action: 'help',
          note: '此返回用于联调验证，不代表真实检索语法。',
        },
        engine: {
          name: 'sample-memory-plugin',
          version: '2.1.0',
        },
      },
    };
  }

  if (action === 'query') {
    const queryPayload = body && body.query;

    if (!queryPayload || typeof queryPayload !== 'object' || Array.isArray(queryPayload)) {
      return {
        statusCode: 400,
        payload: {
          ok: false,
          summary: 'query object is required when action=query',
          error: {
            code: 'INVALID_QUERY',
            message: 'query object is required',
          },
        },
      };
    }

    const anchor = body && body.anchor && Number.isInteger(body.anchor.seq) && Number.isInteger(body.anchor.subSeq)
      ? { seq: body.anchor.seq, subSeq: body.anchor.subSeq }
      : null;

    return {
      statusCode: 200,
      payload: {
        ok: true,
        summary: fixedExplanation,
        result: {
          explanation: fixedExplanation,
          mode: 'memory_query',
          action: 'query',
          testResponse: {
            ok: true,
            reason: 'stub_fixed_response',
            anchor: anchor || { seq: 1, subSeq: 1 },
            receivedQuery: queryPayload,
          },
        },
        engine: {
          name: 'sample-memory-plugin',
          version: '2.1.0',
        },
      },
    };
  }

  return {
    statusCode: 400,
    payload: {
      ok: false,
      summary: `unsupported action: ${action}`,
      error: {
        code: 'UNSUPPORTED_ACTION',
        message: `action=${action} is not supported`,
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
  <title>Sample Memory Plugin Logs</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #e2e8f0; }
    .wrap { max-width: 1100px; margin: 0 auto; padding: 20px; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    button { border: 1px solid #334155; background: #1e293b; color: #e2e8f0; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
    .stats { color: #94a3b8; margin: 10px 0; font-size: 12px; }
    .card { border: 1px solid #334155; border-radius: 10px; margin-bottom: 10px; overflow: hidden; }
    .card-head { background: #111827; padding: 10px; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .chip { border: 1px solid #334155; border-radius: 999px; padding: 2px 8px; font-size: 11px; color: #94a3b8; }
    .body { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px; }
    pre { margin: 0; border: 1px solid #334155; border-radius: 8px; background: #020617; color: #cbd5e1; padding: 10px; max-height: 360px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
    @media (max-width: 900px) { .body { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h2 style="margin:0">Sample Memory Plugin</h2>
        <div style="color:#94a3b8;font-size:12px">Port ${PORT} | endpoint: POST / | mode=probe/transform/result/memory_query</div>
      </div>
      <div class="controls">
        <label style="font-size:12px;color:#94a3b8;display:flex;align-items:center;gap:6px;">
          <input id="autoRefreshChk" type="checkbox" checked /> Auto Refresh
        </label>
        <button id="refreshBtn">Refresh</button>
        <button id="clearBtn">Clear Logs</button>
      </div>
    </div>
    <div id="stats" class="stats">Loading...</div>
    <div id="list"></div>
  </div>
  <script>
    const list = document.getElementById('list');
    const stats = document.getElementById('stats');
    const autoRefreshChk = document.getElementById('autoRefreshChk');
    let timer = null;

    function toJson(v) {
      try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    }

    function card(entry) {
      return [
        '<div class="card">',
        '  <div class="card-head">',
        '    <div>',
        '      <span class="chip">#' + entry.id + '</span> ',
        '      <span class="chip">' + entry.mode + '</span> ',
        '      <span class="chip">' + entry.method + ' ' + entry.path + '</span>',
        '    </div>',
        '    <div>',
        '      <span class="chip">HTTP ' + entry.statusCode + '</span> ',
        '      <span class="chip">' + (entry.elapsedMs || 0) + 'ms</span>',
        '    </div>',
        '  </div>',
        '  <div class="body">',
        '    <pre>' + toJson(entry.request).replace(/</g, '&lt;') + '</pre>',
        '    <pre>' + toJson(entry.response).replace(/</g, '&lt;') + '</pre>',
        '  </div>',
        '</div>'
      ].join('');
    }

    async function refresh() {
      const res = await fetch('/api/logs', { cache: 'no-store' });
      const data = await res.json();
      const items = Array.isArray(data.logs) ? data.logs : [];
      stats.textContent = 'Total logs: ' + items.length + ' | Last updated: ' + new Date().toLocaleTimeString();
      list.innerHTML = items.map(card).join('') || '<div style="color:#94a3b8">No logs yet.</div>';
    }

    async function clearLogs() {
      await fetch('/api/logs/clear', { method: 'POST' });
      await refresh();
    }

    function setAuto(enabled) {
      if (enabled) {
        if (!timer) timer = setInterval(refresh, 1500);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
      try { localStorage.setItem('sample_plugin_auto_refresh', enabled ? '1' : '0'); } catch {}
    }

    document.getElementById('refreshBtn').addEventListener('click', refresh);
    document.getElementById('clearBtn').addEventListener('click', clearLogs);
    autoRefreshChk.addEventListener('change', (e) => setAuto(Boolean(e.target.checked)));

    try {
      const saved = localStorage.getItem('sample_plugin_auto_refresh');
      if (saved === '0') autoRefreshChk.checked = false;
    } catch {}

    refresh();
    setAuto(Boolean(autoRefreshChk.checked));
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
    sendJson(res, 200, { ok: true, name: 'sample-memory-plugin', time: nowIso() });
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

  if (req.method !== 'POST' || requestUrl.pathname !== '/') {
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

  const mode = typeof body.mode === 'string' ? body.mode : 'unknown';
  let statusCode = 200;
  let responsePayload;

  if (mode === 'probe') {
    const result = handleProbe();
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
  } else if (mode === 'memory_query') {
    const result = handleMemoryQuery(body);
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
  console.log(`[sample-memory-plugin] listening on http://0.0.0.0:${PORT}`);
  console.log(`[sample-memory-plugin] log viewer: http://127.0.0.1:${PORT}/`);
});
