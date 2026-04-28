# API 代码清单（控制器事实）

说明：本清单仅来自 Controller 注解扫描与代码阅读，统一受后端全局前缀 `/v1` 影响。

## 1. Auth
来源：dev/service/backend/src/modules/auth/auth.controller.ts

- POST /v1/auth/register
- POST /v1/auth/login
- POST /v1/auth/refresh
- POST /v1/auth/logout

## 2. Invite Codes
来源：dev/service/backend/src/modules/auth/invite-code.controller.ts

- POST /v1/invite-codes/generate
- GET /v1/invite-codes/my

## 3. Settings
来源：dev/service/backend/src/modules/settings/settings.controller.ts

- GET /v1/settings/user-global-prompt
- PUT /v1/settings/user-global-prompt
- DELETE /v1/settings/user-global-prompt

## 4. Sessions
来源：
- dev/service/backend/src/modules/session/session.controller.ts
- dev/service/backend/src/modules/session/message.controller.ts

会话管理：
- GET /v1/sessions
- POST /v1/sessions
- PUT /v1/sessions/:sessionId
- DELETE /v1/sessions/:sessionId
- PUT /v1/sessions/:sessionId/favorite

消息与流：
- POST /v1/sessions/:sessionId/messages
- SSE /v1/sessions/:sessionId/streaming
- POST /v1/sessions/:sessionId/stop-streaming

工具交互：
- POST /v1/sessions/:sessionId/interactive/input
- SSE /v1/sessions/:sessionId/tool-streaming
- POST /v1/sessions/:sessionId/tool-input

## 5. SSH Environments
来源：dev/service/backend/src/modules/ssh/controllers/ssh-environment.controller.ts

- GET /v1/ssh-environments
- GET /v1/ssh-environments/:id
- POST /v1/ssh-environments
- PUT /v1/ssh-environments/:id
- DELETE /v1/ssh-environments/:id
- POST /v1/ssh-environments/:id/connect
- POST /v1/ssh-environments/:id/disconnect
- GET /v1/ssh-environments/:id/health
- POST /v1/ssh-environments/:id/restart
- GET /v1/ssh-environments/:id/sessions
- POST /v1/ssh-environments/:id/upload
- GET /v1/ssh-environments/:id/files/*
- GET /v1/ssh-environments/:id/download/*

## 6. Access Mappings
来源：dev/service/backend/src/modules/ssh/controllers/access-mapping.controller.ts

- GET /v1/ssh-environments/:envId/access-mappings
- POST /v1/ssh-environments/:envId/access-mappings/health-check
- POST /v1/ssh-environments/:envId/access-mappings
- DELETE /v1/ssh-environments/:envId/access-mappings/:mappingId
- POST /v1/ssh-environments/:envId/access-mappings/:mappingId/health-check

## 7. 认证与守卫补充
- 默认全局守卫：JwtAuthGuard + CsrfGuard
- `@Public()` 的 Auth 接口允许匿名访问
- Cookie + CSRF 机制参与非 GET 请求（前后端协同）