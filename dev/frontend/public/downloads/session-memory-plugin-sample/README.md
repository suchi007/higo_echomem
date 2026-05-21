# Session Memory Plugin Sample

This project is a reference implementation for Higo custom memory engine integration.

## Features

- `POST /` handles both:
  - `mode=probe`
  - `mode=transform`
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

The plugin returns transformed messages while preserving required anchors:

- `system`
- context environment user message
- current user message as the last user item

If response shape is invalid, Higo will reject it with validation errors.
