# Session Memory Plugin Sample

Single-endpoint (`POST /`) reference plugin for Higo custom memory engine.

## Features

- `POST /` handles:
  - `mode=probe`
  - `mode=transform`
  - `mode=result`
  - `mode=memory_query` (`action=help/query`)
- `GET /healthz` health check
- `GET /api/logs` request/response logs
- `POST /api/logs/clear` clear logs
- `GET /` log UI

## Quick Start

1. Ensure Node.js 18+ is installed.
2. Open terminal in this project directory.
3. Run one of the start scripts:

- Linux: `bash scripts/start-linux.sh`
- macOS: `bash scripts/start-macos.sh`
- Windows: `scripts\\start-windows.bat`

Default port is `31030`. You can set `PORT` environment variable to override.

## Configure in Higo

In the session config page:

1. Enable custom memory engine.
2. Set endpoint to `http://127.0.0.1:31030/` (or your custom host/path).
3. Click `测试 endpoint` and then `保存配置`.

## Contract Notes

Transform must preserve required anchors:

- `system`
- context environment user message
- current user message as the last user item

Result callback (`mode=result`) is sent once per user round and contains `message.sections`.

Memory query tool callback (`mode=memory_query`) supports:

- `action=help`: returns help information.
- `action=query`: accepts engine-defined query object and returns engine-defined result.

Notes:

- `query` object schema is plugin-defined.
- This sample returns fixed testing explanations for quick verification.

Current testing behavior in this stub:

- `action=help` returns a fixed testing explanation.
- `action=query` also returns a fixed testing explanation (with echoed query payload for verification).
