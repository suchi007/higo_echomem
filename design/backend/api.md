# HIGO Backend API

## 1. 基础信息
- Base URL: /v1
- Swagger: /api-docs
- 默认端口: 31020（未配置 PORT 时）

## 2. 认证与安全
- 全局 JWT 守卫开启，除 Public 接口外均需登录。
- Access Token 支持两种来源：
  - Cookie: access_token
  - Header: Authorization: Bearer <token>
- Cookie 鉴权下，写操作（POST/PUT/DELETE）需要 CSRF：
  - Cookie: csrf_token
  - Header: x-csrf-token
  - 两者必须一致
- 使用 Bearer Token 时，CSRF 守卫直接放行。

## 3. 全局约定
- ValidationPipe 已开启：whitelist + forbidNonWhitelisted + transform。
- 时间字段统一返回 ISO 8601 字符串。
- 带 sessionId 的会话接口都做所有权校验。
- 强关联 context_path 的接口统一使用资源层级路径（/sessions/:sessionId/context-paths/:contextPath/...），不再在 body/query 里传 context_path。

## 4. 关键结构（精简）

### 4.1 Session
- id: string
- title: string
- createdAt: ISO string
- updatedAt: ISO string
- isFavorite: boolean
- sshEnvironmentId?: string
- workDirectory?: string

### 4.2 Message
- seq: number
- contextPath: string
- usermsg: string
- target?: string
- focus?: string
- status: generating | completed（由 sections 计算）
- stopReason?: stop | length | error
- error?: string
- createdAt: ISO string
- sections: Section[]
- lastStreamingChunkIndex: number

### 4.3 Section
- subSeq: number
- type: reasoning | content | tool
- completed: boolean
- reasoning/content/toolname/toolargs/toolrsp 等字段按 type 生效
- toolExecutionState?: wait | running | completed | error

### 4.4 SSH Environment
- id, name, networkEnvironmentId, host, port, username
- authType: password | key
- sourceType: manual | auto_provisioned
- isDefault: boolean
- provisionStatus: pending | ready | failed
- provisionError?, remoteHomeDirectory?
- createdAt, updatedAt

### 4.5 Access Mapping
- id, label, envHash, domain
- targetPort: number
- status: active | inactive | error
- sshEnvironmentId: string

## 5. 接口总览

## 5.1 Auth（Public）
| Method | Path | 说明 |
|---|---|---|
| POST | /auth/register | 注册 |
| POST | /auth/login | 登录并下发 cookie |
| POST | /auth/refresh | 刷新令牌 |
| POST | /auth/logout | 登出并清 cookie |

## 5.2 Invite Codes
| Method | Path | 说明 |
|---|---|---|
| POST | /invite-codes/generate | 生成邀请码 |
| GET | /invite-codes/my | 获取我的邀请码概览 |

## 5.3 Sessions
| Method | Path | 说明 |
|---|---|---|
| GET | /sessions | 会话列表 |
| POST | /sessions | 创建会话 |
| PUT | /sessions/:sessionId | 更新会话 |
| DELETE | /sessions/:sessionId | 删除会话 |
| PUT | /sessions/:sessionId/favorite | 切换收藏 |
| GET | /sessions/:sessionId/context-paths | 获取 session 的 context_path 列表（watch=1 时切换为 SSE 变化流） |
| POST | /sessions/:sessionId/context-paths/:contextPath/interactive/input | 交互式工具输入 |
| POST | /sessions/:sessionId/context-paths/:contextPath/tool-input | 工具输入 |
| SSE(GET) | /sessions/:sessionId/context-paths/:contextPath/tool-streaming | 工具独立流 |

- GET /sessions 查询参数：
  - favorite?: boolean
  - limit?: integer（默认 20，最小 1）
  - offset?: integer（默认 0，最小 0）

## 5.4 Messages
| Method | Path | 说明 |
|---|---|---|
| POST | /sessions/:sessionId/context-paths/:contextPath/messages | 获取历史或发送消息 |
| SSE(GET) | /sessions/:sessionId/context-paths/:contextPath/streaming | 主消息流 |
| POST | /sessions/:sessionId/context-paths/:contextPath/stop-streaming | 停止流式输出 |

## 5.5 Settings
| Method | Path | 说明 |
|---|---|---|
| GET | /settings/user-global-prompt | 获取用户全局提示词 |
| PUT | /settings/user-global-prompt | 更新用户全局提示词 |
| DELETE | /settings/user-global-prompt | 清空用户全局提示词 |

## 5.6 SSH Environments
| Method | Path | 说明 |
|---|---|---|
| GET | /ssh-environments | SSH 环境列表 |
| GET | /ssh-environments/:id | SSH 环境详情 |
| POST | /ssh-environments | 创建 SSH 环境 |
| PUT | /ssh-environments/:id | 更新 SSH 环境 |
| DELETE | /ssh-environments/:id | 删除 SSH 环境 |
| POST | /ssh-environments/:id/connect | 手动连接 |
| POST | /ssh-environments/:id/disconnect | 断开连接 |
| GET | /ssh-environments/:id/health | 健康检查 |
| POST | /ssh-environments/:id/restart | 强制重启 |
| GET | /ssh-environments/:id/sessions | 关联会话 |
| POST | /ssh-environments/:id/upload | 上传文件 |
| GET | /ssh-environments/:id/files/* | 文件预览（含 SSE/Range） |
| GET | /ssh-environments/:id/download/* | 文件下载（流式） |

## 5.7 SSH Access Mappings
| Method | Path | 说明 |
|---|---|---|
| GET | /ssh-environments/:envId/access-mappings | 列表 |
| POST | /ssh-environments/:envId/access-mappings | 创建 |
| DELETE | /ssh-environments/:envId/access-mappings/:mappingId | 删除（204） |
| POST | /ssh-environments/:envId/access-mappings/health-check | 批量健康检查 |
| POST | /ssh-environments/:envId/access-mappings/:mappingId/health-check | 单条健康检查 |

## 6. 复杂接口详解

### 6.1 POST /v1/sessions/:sessionId/context-paths/:contextPath/messages
单接口双模式：
- 历史模式：不传 content，必须传 afterSeq 或 beforeSeq（互斥）。
- 发送模式：传 content，必须传 afterSeq，且不能传 beforeSeq。

路径参数：
- contextPath: string（URL 编码后的完整 context_path，例如 `%2Fplanner%2Fresearch`）

请求字段：
- content?: string
- images?: string[]（base64）
- afterSeq?: number | before_head
- beforeSeq?: number | after_tail
- limit?: number（默认 20，最大 100）
- clientContext?: object

发送模式约束：
- afterSeq 不能为 before_head。
- afterSeq 必须等于当前 context 的最新 seq，否则返回 CONTEXT_SEQ_OUTDATED。
- context 被锁时返回 CONTEXT_BUSY。

响应结构（固定包裹）：
- code: 0 | 1
- data:
  - success: boolean
  - latestSeq: number
  - latestContextSeq?: number
  - latestFocus?: { focus?: string; seq?: number }
  - title?: string
  - messages?: Message[]
  - hasMore?: boolean
  - error?: string
  - message?: string

常见业务错误码：
- INVALID_PARAM
- CONTEXT_SEQ_OUTDATED
- CONTEXT_BUSY

### 6.2 SSE /v1/sessions/:sessionId/context-paths/:contextPath/streaming
路径参数：
- contextPath: string（URL 编码后的完整 context_path）

查询参数：
- seq: integer（必填）

请求头：
- Last-Event-ID: integer（必填，>= -1）

事件类型：
- create
- append
- update
- title
- error
- done
- heartbeat

关键行为：
- handler 不存在且消息已 completed：直接发 done。
- handler 不存在且消息未完成：发 error + done，避免前端重试循环。

### 6.3 GET /v1/sessions/:sessionId/context-paths（列表 / SSE 双模式）
用途：
- session 级别实时通知 context_path 集合与状态变化。
- 用于右侧上下文管理器、顶部 context_path 提示、以及跨组件状态同步。

查询参数：
- watch?: 0 | 1（默认 0）
- include_snapshot?: boolean（仅 watch=1 时生效，默认 true）

模式 A：watch=0（默认）
- 返回普通 JSON：
  - items: SessionContextPathItem[]
  - defaultContextPath: string

模式 B：watch=1（SSE）
- 响应 Content-Type: text/event-stream
- 请求头：
  - Last-Event-ID: integer（建议传，首连可传 -1）

- 事件类型：
  - snapshot
  - upsert
  - remove
  - heartbeat
  - error

SSE 事件语义：
- snapshot：首连或需要全量重建时发送，包含当前 session 下全部 context_path 视图。
- upsert：某个 context_path 新增或字段更新（latestSeq / latestMessageCreatedAt / latestStopReason / latestError / hasRunningHandler 等）。
- remove：某个 context_path 被移除（当前阶段通常较少，保留兼容）。
- heartbeat：心跳保活。
- error：不可恢复错误，随后服务端可结束当前 SSE。

SSE 顺序与幂等：
- 同一 session 内按 event_index 单调递增。
- 客户端按 event_index 去重与乱序保护（仅接受更大 event_index）。
- Last-Event-ID 命中缓存窗口时，服务端应补发缺失事件；否则直接发送 snapshot（全量重建）。

### 6.4 SSE /v1/sessions/:sessionId/context-paths/:contextPath/tool-streaming
路径参数：
- contextPath: string（URL 编码后的完整 context_path）

查询参数：
- seq: integer（必填）
- sub_seq: integer（必填）

请求头：
- Last-Event-ID: integer（必填，>= -1）

事件包：
- id = eventIndex
- data = { event_index, ...payload }

### 6.4.1 SSE 事件字段表（主消息流）

通用包结构：
- event: 事件名（create/append/update/title/error/done/heartbeat）
- id: chunkIndex（字符串）
- data: 各事件负载（如下）

create:
- subSeq: integer
- type: reasoning | content | tool
- completed: boolean
- reasoning?: string
- content?: string
- toolname?: string
- toolargs?: string
- argsReady?: boolean
- tool_execution_state?: wait | running | error | completed
- error?: string

append:
- subSeq: integer
- reasoning?: string
- content?: string
- toolargs?: string
- argsReady?: boolean
- toolrsp?: string

update:
- subSeq: integer
- completed?: boolean
- toolargs?: string
- argsReady?: boolean
- toolrsp?: string
- tool_execution_state?: wait | running | error | completed
- error?: string

title:
- title: string

error:
- message: string

done:
- stopReason: stop | length | error

heartbeat:
- ts: number（毫秒时间戳）

### 6.4.2 SSE 事件字段表（工具流）

通用包结构：
- event: start | update | append | state | done | error | heartbeat | control
- id: eventIndex（字符串）
- data: { event_index, ...payload }

说明：
- 工具流 payload 字段由工具运行时按事件动态生成，后端保证 `event_index` 始终存在。
- 常见 payload 字段包括（按事件可能出现）：
  - stream?: stdout | stderr
  - chunk?: string
  - state?: wait | running | completed | error
  - message?: string
  - stopReason?: string
  - snapshot?: { version, mime, content, meta? }

### 6.4.3 SSE 事件字段表（session context_path 事件流）

通用包结构：
- event: snapshot | upsert | remove | heartbeat | error
- id: event_index（字符串）
- data: { event_index, ...payload }

SessionContextPathItem（事件内结构）：
- contextPath: string
- parentContextPath?: string
- latestSeq?: number
- latestMessageCreatedAt?: string（ISO 8601）
- latestStopReason?: stop | length | error
- latestError?: string
- hasRunningHandler?: boolean

snapshot:
- items: SessionContextPathItem[]
- defaultContextPath: string（当前固定 '/'）

upsert:
- item: SessionContextPathItem
- changedFields?: string[]（可选；用于前端精细更新）

remove:
- contextPath: string

heartbeat:
- ts: number（毫秒时间戳）

error:
- code: string
- message: string

### 6.4 SSH 文件接口

#### POST /v1/ssh-environments/:id/upload
- Content-Type: multipart/form-data
- 字段：
  - path: string（必填，目标目录）
  - overwrite: boolean（可选）
  - files: file[]
- 限制：最多 20 个文件；单文件最大 200MB。
- 返回：
  - envId, path
  - summary: total/succeeded/failed/uploadedAt
  - files: [{ name, path, size, contentType, status, error? }]

#### GET /v1/ssh-environments/:id/files/*
- * 为必填文件路径（通过通配参数传入，支持多级子目录）。
- Header:
  - Range?: bytes=...
  - Accept?: text/event-stream（启用 SSE 预览模式）
- 普通模式：文件预览，支持 Range，返回 200/206。
- SSE 模式：Accept: text/event-stream 时返回 chunk/done/error 事件。

#### GET /v1/ssh-environments/:id/download/*
- * 为必填文件路径（通过通配参数传入，支持多级子目录）。
- Header:
  - Range?: bytes=...
- 文件下载流，支持 Range，返回 200/206。

### 6.5 工具输入接口

#### POST /v1/sessions/:sessionId/context-paths/:contextPath/interactive/input
#### POST /v1/sessions/:sessionId/context-paths/:contextPath/tool-input
- 路径参数：
  - contextPath: string（URL 编码后的完整 context_path）
- Body:
  - seq: integer
  - subSeq: integer
  - input: any
- 返回：
  - interactive/input: { success: true }
  - tool-input: { accepted: true }

## 7. 请求体速查

### 7.1 Register
- username: string(3-100)
- email: email
- password: string(>=6)
- inviteCode: string(6-32)

### 7.2 Login
- username: string
- password: string(>=6)

### 7.3 CreateSession
- title?: string
- sshEnvironmentId?: uuid
- workDirectory?: string

### 7.4 UpdateSession
- 同 CreateSession 全部可选
- isFavorite?: boolean

### 7.5 CreateSshEnvironment
- name: string
- networkEnvironmentId?: string
- host: string
- port?: number(1-65535, 默认 22)
- username: string
- authType: password | key
- authValue: string

### 7.6 CreateAccessMapping
- label?: string（2-32，小写字母/数字/连字符）
- targetPort: number(1-65535)
- 路径参数：envId（必填）
- 若未提供 label，服务端默认使用 p{targetPort}（例如 p3000）

### 7.7 StopStreaming
- Path: /v1/sessions/:sessionId/context-paths/:contextPath/stop-streaming
- Body:
  - seq: number

### 7.8 UpdateUserGlobalPrompt
- content: string（最大 8000）

## 8. 映射域名网关（Host 路由，路径透传）
- 入口：https://{label}-{envHash}.{BASE_DOMAIN}
- 实现位置：Express 中间件代理（非 Controller 路由）
- 支持：HTTP 全方法 + WebSocket Upgrade
- 鉴权：仅 access_token Cookie（无 Bearer 通道）
- 常见返回：
  - 401 未登录
  - 404 映射不存在或无权限（隐藏权限细节）
  - 502 上游代理失败

