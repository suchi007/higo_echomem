# 嵌入式会话 SDK 详细实施设计（正式版）

文档版本：v1.0  
状态：可实施  
适用对象：前端、后端、测试、运维、产品  

---

## 1. 背景与目标

### 1.1 背景

需要提供一套可嵌入能力，使第三方载体（Office 插件、Chrome 插件、其他网站）可以在自己的页面中嵌入 HIGO 对话 Session，并保持与 HIGO 原生会话体系一致的能力（历史、上下文、工具调用、权限）。

### 1.2 核心目标

1. 第三方通过引用一个 SDK JS 地址即可快速接入。
2. SDK 能绑定一个容器并渲染嵌入会话（iframe 承载）。
3. Session 绑定必须提供唯一业务键，支持 upsert（命中则复用，不命中则创建）。
4. 支持为该 Session 注册“会话独有工具”（例如 Excel 操作工具）。
5. 嵌入式 Session 在嵌入处可编辑，在 HIGO 主站普通会话页只读。
6. 会话列表中对嵌入式 Session 做视觉区分。

### 1.3 关键约束

1. 认证方案不使用嵌入 key/token。
2. 认证统一在 iframe 内复用 HIGO 登录页和登录态。
3. SDK 与 iframe 仅通过 postMessage 通信。
4. 禁止父页面跨域直接访问 iframe DOM。

---

## 2. 范围与非范围

### 2.1 本期范围（In Scope）

1. SDK（UMD + ESM）发布与基础 API。
2. 嵌入页路由与会话 upsert。
3. postMessage 协议（握手、命令、事件、错误）。
4. Session 级工具注册与调用回传。
5. 主站对 embedded Session 的只读约束。
6. 会话列表样式差异化。

### 2.2 非范围（Out of Scope）

1. OAuth/OpenID Connect 平台化接入。
2. 多租户第三方应用后台（应用管理、审核、配额运营平台）。
3. 低代码拖拽式集成配置界面。

---

## 3. 术语定义

1. Embedded Session：由外部宿主页面驱动绑定的会话。
2. externalSessionKey：第三方业务唯一键（如文件 ID + 场景 ID）。
3. embedSource：嵌入来源标识（如 office-excel-plugin）。
4. Session Tool：仅在指定 session 可见和可调用的工具。
5. Host：承载 SDK 的第三方页面。
6. Frame App：iframe 内运行的 HIGO 嵌入页。

---

## 4. 总体架构

```text
Host Page (第三方)
  ├─ <script src=".../higo-embed.min.js">
  └─ HigoEmbed.create(options)
        |
        | postMessage (双向)
        v
Iframe: HIGO Frame App (/embed/session)
  ├─ 登录态检查（复用 /login）
  ├─ session upsert
  ├─ 聊天与流式渲染
  └─ session tool 调度
        |
        v
HIGO Backend APIs
  ├─ /api/embed/session/upsert
  ├─ /api/embed/session-tools/*
  └─ /api/chat/*
```

设计原则：
1. 隔离优先：UI 和执行环境隔离在 iframe 内，防污染。
2. 会话一致性优先：同 externalSessionKey 绑定同一 session。
3. 安全优先：postMessage origin 校验 + 后端权限强校验。
4. 渐进式扩展：先支持最小闭环，再扩展权限和运营能力。

---

## 5. 认证与会话态设计

### 5.1 认证原则

1. SDK 初始化参数不接受账号密钥、embed token、签名票据。
2. iframe 内使用 HIGO 原有登录页 `/login`。
3. 登录成功后使用站点会话态（Cookie/JWT Cookie）。
4. 父页面只接收状态事件，不持有 HIGO 用户凭证。

### 5.2 登录流程

```text
SDK create
 -> iframe 加载 /embed/session
 -> Frame App 检查登录态
   -> 已登录：继续 upsert session
   -> 未登录：iframe 内跳转 /login
 -> 用户登录成功后回到 /embed/session
 -> 完成会话绑定，回发 SESSION_BOUND
```

### 5.3 跨域与浏览器限制

1. 优先部署在同站点或可控子域，降低第三方 Cookie 限制风险。
2. 跨站 iframe 场景可能被浏览器拦截第三方 Cookie。
3. 降级方案：在新窗口打开 HIGO 登录页，登录后回嵌入页继续。

---

## 6. SDK 设计

### 6.1 初始化参数

```ts
export type HigoEmbedOptions = {
  container: string | HTMLElement
  baseUrl: string
  session: {
    externalSessionKey: string
    embedSource: string
    title?: string
    metadata?: Record<string, unknown>
  }
  ui?: {
    theme?: 'light' | 'dark' | 'auto'
    locale?: 'zh-CN' | 'en-US'
  }
  transport?: {
    timeoutMs?: number
    maxRetry?: number
  }
}
```

说明：
1. `externalSessionKey` 必填，长度建议 1~128。
2. `embedSource` 必填，便于审计和展示。
3. `metadata` 可选，建议小体积（如 < 4KB）。
4. `baseUrl` 必须是 iframe 页面真实来源，SDK 按该来源严格校验 `event.origin`。
5. `transport` 为通信层参数，默认 `timeoutMs=15000`、`maxRetry=1`。

### 6.2 SDK 实例接口

```ts
export interface HigoEmbedApp {
  upsertSession(): Promise<{ sessionId: string; mode: 'existing' | 'created' }>
  sendMessage(text: string): Promise<void>
  registerTool(spec: SessionToolSpec, handler: SessionToolHandler): Promise<void>
  unregisterTool(name: string): Promise<void>
  setReadonly(readonly: boolean): Promise<void>
  on(event: EmbedEvent, cb: (payload: unknown) => void): () => void
  destroy(): void
}

export type EmbedEvent =
  | 'ready'
  | 'auth-required'
  | 'session-bound'
  | 'message'
  | 'tool-call'
  | 'error'
```

### 6.3 生命周期

1. `create`：创建 iframe、绑定消息监听。
2. `ready`：收到 iframe 就绪事件。
3. `upsertSession`：触发会话绑定。
4. `destroy`：解绑监听、销毁 iframe、清理 handler。

---

## 7. postMessage 协议设计

### 7.1 通用消息结构

```ts
type EmbedMessage<T = Record<string, unknown>> = {
  channel: 'higo-embed'
  version: '1.0'
  type: string
  requestId?: string
  timestamp: number
  payload?: T
}
```

### 7.2 握手与初始化时序

```text
Host SDK                             Frame App
   |                                     |
   |------(iframe load)----------------->|
   |<----- HIGO_EMBED_READY -------------|
   |----- HIGO_EMBED_INIT -------------->|
   |<----- HIGO_AUTH_REQUIRED / SESSION_BOUND
```

### 7.3 命令与事件列表

SDK -> iframe：
1. `HIGO_EMBED_INIT`
2. `HIGO_SESSION_UPSERT`
3. `HIGO_SEND_MESSAGE`
4. `HIGO_REGISTER_TOOL`
5. `HIGO_UNREGISTER_TOOL`
6. `HIGO_SET_READONLY`
7. `HIGO_DESTROY`

iframe -> SDK：
1. `HIGO_EMBED_READY`
2. `HIGO_AUTH_REQUIRED`
3. `HIGO_SESSION_BOUND`
4. `HIGO_MESSAGE_EVENT`
5. `HIGO_TOOL_CALL`
6. `HIGO_ACK`
7. `HIGO_ERROR`

### 7.4 安全校验规则

1. SDK 必须校验 `event.origin === new URL(baseUrl).origin`。
2. Frame App 必须校验父来源 origin 在 allowlist 中。
3. 不符合 `channel/version` 的消息直接丢弃。
4. `requestId` 用于请求响应对账，超时需报错。

### 7.5 重试与超时

1. SDK 命令默认超时 15 秒。
2. 超时后最多重试 1 次（幂等命令可重试，非幂等不可自动重试）。
3. 失败统一触发 `error` 事件。

---

## 8. 后端 API 设计

### 8.1 会话 upsert

接口：`POST /api/embed/session/upsert`

请求：

```json
{
  "externalSessionKey": "excel-file-abc-001",
  "embedSource": "office-excel-plugin",
  "title": "Excel 助手",
  "metadata": {
    "fileId": "abc"
  }
}
```

响应：

```json
{
  "sessionId": "sess_123",
  "mode": "existing",
  "sessionType": "embedded",
  "readonlyInMain": true
}
```

业务规则：
1. 基于 `(userId, embedSource, externalSessionKey)` 查找。
2. 查到则返回 existing；否则创建并返回 created。
3. 创建时 `sessionType=embedded`，`readonlyInMain=true`。

### 8.2 Session 工具注册

接口：`POST /api/embed/session-tools/register`

请求：

```json
{
  "sessionId": "sess_123",
  "tool": {
    "name": "excel.write_cell",
    "description": "写入单元格",
    "inputSchema": {
      "type": "object",
      "properties": {
        "sheet": {"type": "string"},
        "cell": {"type": "string"},
        "value": {}
      },
      "required": ["sheet", "cell", "value"]
    }
  }
}
```

规则：
1. `sessionId` 必须属于当前登录用户。
2. 工具名在 session 维度唯一。
3. 对 schema 做最大深度和大小限制。

### 8.3 工具执行回传

接口：`POST /api/embed/session-tools/call-result`

请求：

```json
{
  "sessionId": "sess_123",
  "callId": "call_456",
  "ok": true,
  "result": {
    "updated": true
  }
}
```

---

## 9. 数据模型设计

### 9.1 session 表扩展

新增字段：
1. `session_type`：`normal | embedded`
2. `embed_source`：varchar(64)
3. `external_session_key`：varchar(128)
4. `readonly_in_main`：boolean default false
5. `embed_metadata`：json/text nullable

索引：
1. 唯一索引 `uk_user_embed_key(user_id, embed_source, external_session_key)`
2. 普通索引 `idx_session_type(session_type)`

### 9.2 session_tool_registry 表（建议）

字段：
1. `id`
2. `session_id`
3. `tool_name`
4. `description`
5. `input_schema`
6. `created_at`
7. `updated_at`

索引：
1. 唯一索引 `uk_session_tool(session_id, tool_name)`

---

## 10. 前端改造设计

### 10.1 Host SDK 侧

1. 新建 SDK 包与构建流程（UMD/ESM）。
2. 维护 requestId 映射与 pending Promise。
3. 维护 tool handler 注册表。
4. 输出标准事件流给接入方。

### 10.2 Frame App（HIGO 嵌入页）

1. 新增路由：`/embed/session`。
2. 初始化检查登录态，未登录则跳 `/login`。
3. 建立 postMessage Router。
4. 调用 upsert 接口后渲染会话。
5. 把工具调用转发给 SDK 并等待回传。

### 10.3 HIGO 主站会话页

针对 `sessionType=embedded`：
1. 输入框禁用。
2. 发送按钮禁用。
3. 上传与交互工具入口禁用。
4. 顶部提示条：仅可在嵌入来源编辑。

### 10.4 HIGO 会话列表

1. 增加 `嵌入式` 标签。
2. 增加来源 tooltip（embedSource）。
3. 样式做轻微区分但不破坏整体一致性。

---

## 11. 权限与安全设计

### 11.1 鉴权

1. 所有 embed API 依赖用户登录态。
2. 所有 session 操作必须校验 `session.userId == currentUserId`。
3. 工具注册与调用必须绑定具体 session。

### 11.2 postMessage 防护

1. 严格 origin allowlist。
2. message schema 校验（字段类型、长度）。
3. 丢弃未知 type。
4. 记录安全日志（非法来源、非法消息）。

### 11.3 工具执行防护

1. 默认拒绝高危工具。
2. 单次调用超时（建议 15~30 秒）。
3. 并发上限（每 session 同时调用数）。
4. 审计日志记录参数摘要和结果状态。

---

## 12. 错误码与可观测性

### 12.1 错误码建议

1. `EMBED_AUTH_REQUIRED`：需要登录。
2. `EMBED_ORIGIN_DENIED`：来源域不允许。
3. `EMBED_SESSION_UPSERT_FAILED`：会话绑定失败。
4. `EMBED_TOOL_REGISTER_FAILED`：工具注册失败。
5. `EMBED_TOOL_TIMEOUT`：工具执行超时。

### 12.2 监控指标

1. SDK 初始化成功率。
2. upsert 命中率（existing/created）。
3. 工具调用成功率与耗时分位数。
4. 跨域消息校验失败次数。
5. embedded session 在主站误编辑拦截次数。

---

## 13. 测试计划

### 13.1 单元测试

1. SDK 消息路由与 requestId 对账。
2. origin 校验逻辑。
3. upsert 参数校验。

### 13.2 集成测试

1. 未登录 -> 登录 -> upsert -> 对话成功闭环。
2. existing session 复用一致性。
3. tool register/call/result 全链路。
4. 主站只读策略生效。

### 13.3 端到端测试

1. Office 插件页面嵌入流程。
2. Chrome 扩展页嵌入流程。
3. 普通网页嵌入流程（同域/跨域各一组）。

---

## 14. 发布与回滚

### 14.1 发布步骤

1. 后端先发（DB 迁移 + embed API + 权限校验）。
2. 前端发布 Frame App 与主站只读能力。
3. 发布 SDK 静态资源。
4. 灰度接入 1~2 个外部宿主验证。

### 14.2 回滚策略

1. 保留 DB 向后兼容字段，不在首版删除旧逻辑。
2. SDK 可回退到上一版本地址。
3. 后端可通过开关关闭 embed API。

---

## 15. 实施里程碑

### M1（1 周）

1. 协议定稿（postMessage + API + 数据结构）。
2. 后端 upsert API 完成。
3. Frame App 路由与登录复用完成。

### M2（1~2 周）

1. SDK create/upsert/send 能力完成。
2. 主站 embedded 只读改造。
3. 会话列表样式差异化。

### M3（1 周）

1. session tool 注册与调用回传。
2. 监控埋点和错误码完善。
3. E2E 验收与灰度。

---

## 16. 验收标准（Definition of Done）

1. 三类宿主（Office、Chrome、普通网页）至少各 1 个样例可跑通。
2. 同 externalSessionKey 复用同一 session，跨次打开历史连续。
3. 未登录时在 iframe 内可完成登录并继续会话。
4. SDK 与 iframe 全程仅 postMessage 通信。
5. 主站对 embedded session 只读严格生效。
6. 工具注册和调用链路可用，超时和错误可观测。

---

## 17. 附录：最小接入示例

```html
<div id="higo-chat" style="width:100%;height:100%;"></div>
<script src="https://www.higo.world/sdk/higo-embed.v1.0.0.min.js"></script>
<script>
  const app = HigoEmbed.create({
    container: '#higo-chat',
    baseUrl: 'https://www.higo.world',
    session: {
      externalSessionKey: 'excel-file-abc-001',
      embedSource: 'office-excel-plugin',
      title: 'Excel 助手'
    }
  })

  app.on('auth-required', () => {
    console.log('请在 iframe 内完成登录')
  })

  app.on('session-bound', (payload) => {
    console.log('session 绑定完成', payload)
  })

  app.registerTool(
    {
      name: 'excel.write_cell',
      description: '写入单元格'
    },
    async (args) => {
      // 调宿主的 Excel API
      return { ok: true, args }
    }
  )
</script>
```

---

## 18. postMessage 协议清单（实施用）

### 18.1 SDK -> iframe 消息

| type | payload 必填字段 | 是否要求 ACK | 幂等性 | 失败处理 |
| --- | --- | --- | --- | --- |
| HIGO_EMBED_INIT | session, ui | 是 | 是 | 超时重试 1 次，仍失败触发 error |
| HIGO_SESSION_UPSERT | externalSessionKey, embedSource | 是 | 是 | 失败后返回 HIGO_ERROR |
| HIGO_SEND_MESSAGE | sessionId, text | 是 | 否 | 不自动重试，避免重复发送 |
| HIGO_REGISTER_TOOL | sessionId, tool | 是 | 是（同名覆盖） | 返回注册错误并提示宿主 |
| HIGO_UNREGISTER_TOOL | sessionId, toolName | 是 | 是 | 未找到按成功处理 |
| HIGO_SET_READONLY | sessionId, readonly | 是 | 是 | 失败回滚宿主状态 |
| HIGO_DESTROY | 无 | 否 | 是 | 本地直接销毁 |

### 18.2 iframe -> SDK 消息

| type | 触发时机 | payload 关键字段 | SDK 处理 |
| --- | --- | --- | --- |
| HIGO_EMBED_READY | iframe 初始化完成 | frameVersion | 触发 ready，发送 INIT |
| HIGO_AUTH_REQUIRED | 检测到未登录 | loginUrl | 触发 auth-required 事件 |
| HIGO_SESSION_BOUND | upsert 成功 | sessionId, mode | 更新本地 session 上下文 |
| HIGO_MESSAGE_EVENT | 聊天消息流更新 | sessionId, message, phase | 触发 message 回调 |
| HIGO_TOOL_CALL | 模型触发工具调用 | callId, toolName, args | 调 handler 并回传结果 |
| HIGO_ACK | 对 requestId 的确认 | requestId, ok | 结束 pending promise |
| HIGO_ERROR | 任意阶段错误 | code, message, detail | 触发 error 回调 |

### 18.3 必须实现的校验

1. SDK 只接收 `origin === new URL(baseUrl).origin` 的消息。
2. iframe 只接收白名单父来源消息。
3. 所有消息必须带 `channel='higo-embed'` 和 `version='1.0'`。
4. 限制消息体大小（建议 <= 256KB），超限直接拒绝。

## 19. 实施计划（任务分解与执行）

### 19.1 任务拆分

| 阶段 | 任务 | 负责人建议 | 产出物 | 预计工期 |
| --- | --- | --- | --- | --- |
| P1 | 数据库字段与索引迁移 | 后端 | migration 脚本 + 回滚脚本 | 1 天 |
| P1 | upsert API 与权限校验 | 后端 | 接口实现 + 单测 | 1 天 |
| P1 | Frame App 路由与登录复用 | 前端 | /embed/session 页面 | 1 天 |
| P2 | SDK create/upsert/send 协议层 | 前端 | SDK 核心包 | 2 天 |
| P2 | postMessage router + ACK 超时机制 | 前端 | 通信模块 + 单测 | 1 天 |
| P2 | 主站 embedded 只读与列表样式 | 前端 | UI 改造 PR | 1 天 |
| P3 | session tool 注册/调用回传 | 前后端 | 工具链路实现 | 2 天 |
| P3 | 可观测性与错误码落地 | 前后端 | 指标、日志、告警 | 1 天 |
| P3 | E2E 验收与灰度发布 | 测试/运维 | 测试报告 + 发布记录 | 1 天 |

### 19.2 执行顺序（必须按序）

1. 先发后端迁移和 API（不启用入口）。
2. 再发 Frame App 与 SDK（灰度域名可见）。
3. 完成主站只读与样式差异化。
4. 打通 session 工具全链路。
5. 完成 E2E 后再全量开放。

### 19.3 完成判定

1. 三类宿主接入样例均通过。
2. 同一 externalSessionKey 多次打开始终复用同一 session。
3. 未登录场景可在 iframe 内完成登录并自动恢复。
4. 主站 embedded 会话仅可读不可写。
5. 安全日志中无高频 origin 拒绝误报。

## 20. 一页总结

本方案通过“SDK + iframe + postMessage + 会话 upsert + session 工具”形成可复用闭环：
1. 接入简单：只需一个 script 和一个容器。
2. 安全可控：认证在 iframe 内完成，不暴露密钥。
3. 一致性强：业务键稳定复用历史会话。
4. 边界清晰：嵌入可写、主站只读、可审计可观测。
