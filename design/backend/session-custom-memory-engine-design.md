# Session 自定义记忆引擎设计文档（草案）

## 1. 目标

为单个 session 增加可选的“自定义记忆引擎”扩展机制，使用户可以为该 session 指定一个外部 endpoint，由该 endpoint 参与构造发给模型的历史记忆部分。

目标对应用户诉求如下：

1. 右侧栏新增“配置”入口，用于配置当前 session。
2. 配置中可开启当前 session 的自定义“记忆引擎”。
3. 记忆引擎配置至少包含 `endpoint`，并提供“测试”按钮验证是否可用。
4. 当某个 session 开启自定义记忆引擎后，模型请求中的 `summary/history` 不再由内置逻辑构造，而是交给该引擎加工；`system prompt`、工具定义、`context_environment`、当前用户消息、当前轮工具回应仍由系统构造。
5. 发给记忆引擎的请求入参包含 `sessionId`、`seq/subSeq` 和 `request`（标准 `chat/completions` 请求体子集）；其中 `request.messages` 至少包含系统 prompt、上下文环境消息与本条用户消息；若存在上一轮模型回复，则应在本条用户消息前携带最近一条 assistant 消息。
6. 开启自定义记忆引擎后，该 session 不启用记忆压缩工具，且该工具对模型不可见。

本设计只覆盖 session 级自定义记忆引擎，不扩展到用户级全局记忆策略。

---

## 2. 当前代码事实

### 2.1 前端右侧栏已有扩展点

当前右侧栏 tab 定义位于：

- `dev/frontend/src/types/index.ts`

当前枚举值为：

```ts
type RightPanelTab = 'user' | 'focus' | 'context' | 'objects'
```

因此右侧栏新增一个 `config` tab 属于自然扩展，不需要推翻现有布局。

当前右侧栏组件位于：

- `dev/frontend/src/components/RightSidebar.tsx`

该组件已按 tab 渲染不同面板，并且已经具备“当前 session 相关状态通过事件同步到右栏”的实现模式。

### 2.2 发给模型的 messages 已有统一组装入口

当前真正控制模型输入构造的核心链路是：

1. `AiHandlerService.processAiStream(...)`
2. `AiHandlerService.buildMessages(...)`
3. `ContextAssemblyService.buildMessages(...)`
4. `AiService.chatCompletionStream(messages, ..., tools)`

其中：

- `ContextAssemblyService.buildMessages(...)` 负责组装 `system prompt`、历史消息、`context_environment`、工具补偿、当前用户消息。
- `AiHandlerService.processAiStream(...)` 在每轮工具调用前后获取 `tools = this.toolRegistry.getDefinitions(sessionId)` 并实际发起模型调用。

这意味着：

1. 自定义记忆引擎的最佳插入点，不是前端，也不是 `AiService`。
2. 最合理的插入层是 `ContextAssemblyService` 与 `AiHandlerService` 之间，或者对 `ContextAssemblyService` 做分层拆分后，在“固定片段已构造、历史记忆待决策”这一阶段调用外部引擎。

### 2.3 当前已有内置记忆摘要能力

现有系统中已经存在内置记忆摘要相关能力：

- `memory_summary_text` 等字段已落在 `sections` 表结构中。
- 内建工具存在：`dev/backend/src/modules/session/tools/builtins/memory-summarize-to-section.tool.ts`

因此自定义记忆引擎不是“新增另一套辅助记忆”，而是“对该 session 替换内置 summary/history 构造策略”。

---

## 3. 设计结论

## 3.1 总体方案

新增一套 session 级记忆引擎配置：

1. 前端右侧栏新增 `config` tab，承载当前 session 的配置面板。
2. 后端新增 session 级 `custom_memory_engine` 配置读写与探测接口。
3. 后端将当前模型请求构造拆为两类片段：
   - 固定片段：系统必须控制的部分
   - 记忆片段：可交给外部记忆引擎加工的部分
4. 当 session 开启自定义记忆引擎时：
   - 内置 history/summary 预算选择逻辑不再作为最终来源
   - 外部记忆引擎返回加工后的模型请求
   - 后端校验该请求后，实际发给模型
5. 当 session 开启自定义记忆引擎时：
   - 记忆压缩工具不注册到当前 session 的工具定义中
   - 模型无法看到该工具
   - 本轮及后续轮次均不再走内置记忆压缩生成链路

## 3.2 设计原则

1. 配置粒度为 session，不影响其他 session。
2. 固定片段由系统控制，避免外部 endpoint 篡改系统约束。
3. 自定义记忆引擎失败时默认“失败即中止”，不静默回退到内置记忆，以免行为漂移。
4. 探测协议与正式加工协议复用同一个 endpoint，减少接入复杂度。
5. 保留“实际发给模型的消息格式”和“原始 message/section 结构”两种视图，便于外部引擎理解和重写。

---

## 4. 前端设计

## 4.1 右侧栏新增配置 Tab

扩展：

```ts
type RightPanelTab = 'user' | 'focus' | 'context' | 'objects' | 'config'
```

文案建议：

1. Tab 标题：`配置`
2. 面板标题：`会话配置`

该 tab 仅在当前路由是 session 页面时可用；如果用户位于非 session 页，可显示空态文案。

## 4.2 SessionConfigPanel 面板结构

建议新增组件：

- `dev/frontend/src/components/SessionConfigPanel.tsx`

面板内容分为四块：

### 4.2.1 当前 session 信息区

展示：

1. `sessionId`
2. 当前标题
3. 当前状态：`未配置 / 已配置未启用 / 已启用`

### 4.2.2 自定义记忆引擎开关区

字段：

1. `启用自定义记忆引擎` 开关
2. `endpoint` 输入框

交互约束：

1. 开关打开但 `endpoint` 为空时，不允许保存。
2. `endpoint` 只接受 `http/https` URL。
3. 若启用状态下修改了 endpoint，保存前必须重新测试，避免“测试通过的不是当前值”。

### 4.2.3 探测区

按钮：

1. `测试连接`
2. `保存配置`

反馈字段：

1. 最近测试结果：`成功 / 失败 / 未测试`
2. 最近测试时间
3. 错误摘要或返回能力摘要

建议行为：

1. `测试连接` 对当前表单值发起探测，不要求先保存。
2. 若用户要保存为“启用”，则要求最近一次测试成功且 endpoint 未变化。
3. 若只是先保存草稿为“未启用”，则可不强制测试。

### 4.2.4 行为说明区

需向用户明确展示三点：

1. 开启后，该 session 的历史记忆构造将由外部 endpoint 决定。
2. 开启后，内置记忆压缩工具会被禁用且模型不可见。
3. 若外部 endpoint 不可用，本 session 的后续对话会直接失败，而不是回退到默认记忆链路。

---

## 5. 后端配置模型设计

## 5.1 建议新增表

建议新增表：`session_memory_engines`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| session_id | varchar(36) PK/FK | 绑定 session |
| enabled | boolean | 是否启用 |
| endpoint | varchar(1000) | 外部记忆引擎 URL |
| last_test_status | varchar(16) | `unknown/success/error` |
| last_test_message | text | 最近测试摘要 |
| last_tested_at | datetime | 最近测试时间 |
| created_at | datetime | 创建时间 |
| updated_at | datetime | 更新时间 |
| updated_by_user_id | varchar(36) | 最近修改人 |

本期只存 `endpoint`，不引入额外鉴权字段。若未来需要签名或 token，可再扩展。

## 5.2 为什么不直接塞进 sessions 表

不建议直接往 `sessions` 表追加此类字段，原因：

1. 该配置属于可选扩展，不是 session 核心字段。
2. 后续可能继续增加探测结果、版本号、策略标签等扩展属性。
3. 独立表更利于后续审计和灰度演进。

---

## 6. 后端接口设计

## 6.1 获取配置

```http
GET /sessions/:sessionId/memory-engine
```

返回：

```json
{
  "sessionId": "s_123",
  "enabled": true,
  "endpoint": "https://memory.example.com/higo/session-engine",
  "lastTestStatus": "success",
  "lastTestMessage": "probe ok",
  "lastTestedAt": "2026-05-21T09:30:00.000Z"
}
```

## 6.2 保存配置

```http
PUT /sessions/:sessionId/memory-engine
```

请求：

```json
{
  "enabled": true,
  "endpoint": "https://memory.example.com/higo/session-engine"
}
```

规则：

1. `enabled=true` 时 `endpoint` 必填。
2. `enabled=true` 时要求当前 endpoint 最近一次测试成功，且测试结果未过期、未变更。
3. 权限校验与 session owner 一致。

## 6.3 探测接口

```http
POST /sessions/:sessionId/memory-engine/test
```

请求：

```json
{
  "endpoint": "https://memory.example.com/higo/session-engine"
}
```

返回：

```json
{
  "ok": true,
  "summary": "probe ok",
  "latencyMs": 183,
  "engine": {
    "name": "custom-memory-engine",
    "version": "1.0.0"
  }
}
```

说明：

1. 测试按钮使用“当前输入值”，不依赖数据库中已保存的 endpoint。
2. 后端负责向外部 endpoint 发起标准 `probe` 请求。
3. 探测成功仅说明协议可用，不代表业务逻辑一定正确。

---

## 7. 外部记忆引擎协议设计

## 7.1 总体约束

外部 endpoint 统一接收 `POST` JSON，请求体中使用 `mode` 区分“探测”和“加工”：

1. `mode=probe`
2. `mode=transform`

这样前端只需要维护一个 endpoint 输入项。

## 7.2 Probe 请求

请求示例：

```json
{
  "mode": "probe",
  "sessionId": "s_123",
  "timestamp": "2026-05-21T09:30:00.000Z",
  "source": "higo"
}
```

响应示例：

```json
{
  "ok": true,
  "engine": {
    "name": "custom-memory-engine",
    "version": "1.0.0"
  },
  "summary": "probe ok"
}
```

## 7.3 Transform 请求

### 7.3.1 请求结构

```json
{
  "mode": "transform",
  "sessionId": "s_123",
  "contextPath": "/",
  "anchor": {
    "seq": 128,
    "subSeq": 0
  },
  "request": {
    "messages": [
      { "role": "system", "content": "..." },
      { "role": "user", "content": "上下文环境信息：..." },
      { "role": "user", "content": "本轮用户消息" }
    ]
  },
  "meta": {
    "modelContextWindowTokens": 32000,
    "historyDefaultCount": 0,
    "historySource": "none",
    "requestKind": "user_turn",
    "source": "higo"
  }
}
```

### 7.3.2 字段语义

`anchor.seq/subSeq` 定义如下：

1. 首轮模型请求时：
   - `seq = 当前用户消息所在 message.seq`
   - `subSeq = 0`
2. 同一轮中发生工具调用并继续向模型发下一次请求时：
   - `seq = 当前轮 message.seq`
   - `subSeq = 当前轮已持久化到 sections 的最新 sub_seq`

这样外部记忆引擎可以感知“这是同一轮内的继续调用”，还是“新的用户轮次”。

`request` 字段约束：

1. `request` 必须保持为标准模型 `chat/completions` 请求体的子集。
2. 本期 `request` 仅包含 `messages`。
3. 不在 `request` 下再扩展任何自定义字段（例如 `inputs`、`system/history/context_environment/user_message/tool_response_messages`）。
4. `request.messages` 的最小组成：
  - `system prompt`
  - `context_environment` 消息
  - 本条 `user_message`
5. 若存在上一轮模型回复，需附带最近一条 `assistant` 消息，位置在本条 `user_message` 之前。
6. 传给外部记忆引擎的 `context_environment` 必须是“去压缩提示版”：
  - 不包含上下文压缩相关内容
  - 不包含 token 预算提示
  - 不包含 summary 截断锚点或记忆范围提示
  - 不包含类似 `[CTX_BUDGET]`、`[CTX_BUDGET_PARTS]`、`[CTX_MEMORY_WARNING]` 的内部控制标记

这满足两个目标：

1. 外部引擎可以直接基于 `request.messages` 做“同格式重写”，因为 `request` 本身就是标准模型请求子集。
2. 请求足够精简，只暴露本次需要加工的最小上下文。

`meta` 关键字段：

1. `modelContextWindowTokens`：当前模型可用上下文窗口大小（token 数）。
2. 该字段用于外部记忆引擎在加工 `request.messages` 时做预算裁剪与摘要压缩策略决策。
3. 该字段由后端按当前模型配置计算并下发，外部引擎不应回写。

说明：`modelContextWindowTokens` 用于外部记忆引擎自行做预算策略，不应通过 `context_environment` 再注入内部压缩提示，避免对外部记忆策略形成干扰。

## 7.4 Transform 响应

响应示例：

```json
{
  "ok": true,
  "result": {
    "request": {
      "messages": [
        { "role": "system", "content": "..." },
        { "role": "user", "content": "这是经过外部记忆引擎重写后的 summary/history" },
        { "role": "user", "content": "上下文环境信息：..." },
        { "role": "user", "content": "本轮用户消息" }
      ]
    },
    "debug": {
      "summary": "used external summary"
    }
  }
}
```

返回语义：

1. 返回的是“加工后的模型请求”，且 `result.request` 仍必须是标准 `chat/completions` 请求体子集。
2. 系统将校验通过后的 `result.request` 实际发给模型。
3. `debug` 仅用于日志与排障，不进入模型输入。

---

## 8. 固定片段与可变片段边界

这是本设计最关键的约束。

## 8.1 固定片段

以下内容必须由系统构造，并在外部引擎返回后做一致性校验：

1. `system prompt`
2. `tools`
3. `context_environment`
4. 当前 `user_message`
5. 当前轮 `tool_response_messages`

其中对外部记忆引擎可见的是 `system prompt`、`context_environment`、当前 `user_message`，以及（若存在）最近一条上一轮 `assistant` 消息（通过 `request.messages`）；`tools/tool_response_messages` 仍由后端在外部引擎返回后再拼装到最终模型请求。

其中 `context_environment` 采用“无压缩干扰”版本，不携带任何内置上下文压缩与记忆截断控制信息。

原因：

1. `system prompt` 是系统约束，不应由外部 endpoint 篡改。
2. `tools` 是后端能力边界，不应允许外部 endpoint 添加未授权工具。
3. `context_environment` 来自当前客户端与后端状态，应保持可信。
4. 当前用户消息与当前轮工具回应是事实输入，不应被外部记忆引擎伪造或省略。

## 8.2 可变片段

以下内容允许由外部引擎加工：

1. `summary`
2. `history`
3. 它们在最终 `messages` 数组中的组织方式

允许的典型行为：

1. 将最后一条历史 message 扩展为多轮摘要。
2. 将多条原始历史折叠成一条 summary。
3. 根据 `seq/subSeq` 与外部记忆库拼接附加记忆。

## 8.3 校验策略

后端收到外部引擎返回的加工结果后，必须校验：

1. `result.request` 是合法对象，且字段集合属于标准 `chat/completions` 请求体子集。
2. `result.request.messages` 是合法数组。
3. `result.request.messages` 必须仍然包含并保留以下锚点：`system prompt`、`context_environment`、当前 `user_message`。
4. 最后一条用户消息必须仍然是当前用户消息。
5. 后端拼装最终模型请求时，强制追加系统原始的 `system prompt/tools/tool_response_messages`，不允许由外部引擎覆盖。

补充约束：

1. 请求下发给外部记忆引擎前，后端必须对 `context_environment` 执行过滤，移除所有压缩控制标记和预算提示。
2. 若过滤后 `context_environment` 为空，应以空消息策略处理（不补压缩提示占位文本）。

任一校验失败，直接返回错误：

- `SESSION_MEMORY_ENGINE_INVALID_RESPONSE`

这样可以满足“返回加工后的请求再发给模型”的需求，同时避免外部服务越权控制系统边界。

---

## 9. 上下文构造链路改造

## 9.1 当前问题

当前 `ContextAssemblyService.buildMessages(...)` 同时负责：

1. 固定片段构造
2. 历史轮选择
3. summary 截断
4. 预算控制
5. 最终 messages 拼装

这会导致外部记忆引擎无法干净接管 history/summary。

## 9.2 建议拆分

建议将现有 `ContextAssemblyService.buildMessages(...)` 拆成三层：

### A. 固定片段构造层

返回：

1. `systemMessage`
2. `contextEnvironmentMessage`
3. `currentUserMessage`
4. `requiredToolCompensation` 或当前轮工具回应片段

新增约束：

1. 固定片段构造层需要同时产出两份上下文环境：
  - 面向模型调用的原始版本（可含系统内部预算提示）
  - 面向外部记忆引擎的净化版本（去除压缩相关内容）
2. 传给外部记忆引擎时必须使用净化版本。

### B. 默认记忆种子层

仅生成外部引擎的默认输入种子，而不是直接作为最终模型历史：

1. 默认不传完整历史轮次消息，`request.messages` 放当前轮必要上下文与最近一条上一轮 assistant 回复（若存在）
2. `request.messages` 包含 `system prompt`、`context_environment`、本条 `user_message`，并在 `user_message` 前附带上一轮最近 assistant 消息（若存在）
3. 外部记忆引擎如需历史，需自行通过外部存储恢复，不由本接口透传
4. 这里的 `context_environment` 固定使用“去压缩提示版”。

### C. 记忆决策层

分两种分支：

1. 未开启自定义记忆引擎：
   - 继续使用现有内置 budget + summary/history 组装逻辑
2. 已开启自定义记忆引擎：
   - 调用外部 endpoint
   - 校验返回
   - 用返回结果作为最终模型请求

## 9.3 建议新增服务

建议新增：

- `SessionMemoryEngineService`

职责：

1. 读取 session 记忆引擎配置
2. 发起 `probe/transform` HTTP 请求
3. 做 schema 校验和固定片段一致性校验
4. 产出最终 `request`

建议调用位置：

1. `AiHandlerService.processAiStream(...)` 在每次真正调用 `AiService.chatCompletionStream(...)` 前统一执行
2. 首次用户轮与工具续轮均走同一逻辑

---

## 10. 工具可见性与记忆压缩禁用规则

## 10.1 禁用范围

当 session 开启自定义记忆引擎后：

1. 内置记忆压缩工具不应出现在 `toolRegistry.getDefinitions(sessionId)` 返回结果里。
2. 模型看不到该工具定义。
3. 服务端不再为该 session 主动触发或调度内置记忆压缩。

## 10.2 原因

如果不禁用，会出现双路记忆：

1. 一路是内置记忆摘要写入 `memory_summary_text`
2. 一路是外部记忆引擎改写 history/summary

这会导致：

1. 模型上下文不可预测
2. 记忆边界冲突
3. 排障极难进行

因此该规则必须是强约束，而不是“尽量避免”。

## 10.3 已有旧 summary 的处理

当某 session 在开启自定义记忆引擎前已经生成过内置 summary section 时：

1. 数据保留，不回收。
2. 自定义记忆链路下，默认不再把这些 summary 作为内置历史截断依据。
3. 若外部引擎需要使用旧 summary，可通过自身后续扩展接口拉取；本期不自动注入。

---

## 11. 失败语义与回退策略

## 11.1 失败策略

当 session 已启用自定义记忆引擎时，以下情况直接使本轮对话失败：

1. endpoint 超时
2. endpoint 返回非 2xx
3. endpoint 返回 JSON 非法
4. endpoint 返回结构不满足协议
5. 固定片段一致性校验失败

错误码建议：

1. `SESSION_MEMORY_ENGINE_UNAVAILABLE`
2. `SESSION_MEMORY_ENGINE_TIMEOUT`
3. `SESSION_MEMORY_ENGINE_INVALID_RESPONSE`

## 11.2 为什么不静默回退

不建议失败后自动回退到默认记忆构造，原因：

1. 用户已经明确为该 session 选择了外部记忆策略。
2. 静默回退会造成同一 session 行为在不同轮次间漂移。
3. 排障时无法知道模型到底使用了哪套记忆。

因此应让失败显式暴露给用户，并提示用户修复 endpoint 或关闭该能力。

---

## 12. 安全与资源控制

## 12.1 基础校验

1. endpoint 仅允许 `http/https`。
2. 后端需要设置请求超时，建议 `3s` 用于 probe，`10s` 用于 transform。
3. 后端需要限制响应体大小，避免外部 endpoint 返回超大 JSON。
4. 需要限制 `messages` 数量和总字符数，防止外部引擎返回失控上下文。

## 12.2 SSRF 风险

本期先不纳入 SSRF 专项治理要求，不作为该设计的阻塞项。

说明：

1. 本文档当前版本仅约束功能链路与基础请求校验。
2. SSRF 专项策略（如域名白名单、网段限制、外呼审计）延后到后续安全专题统一设计。

---

## 13. 时序

```mermaid
sequenceDiagram
    participant UI as Frontend SessionConfigPanel
    participant API as Backend Session API
    participant DB as session_memory_engines
    participant AH as AiHandlerService
    participant ME as SessionMemoryEngineService
    participant EXT as External Memory Engine
    participant AI as AiService

    UI->>API: PUT /sessions/:id/memory-engine
    API->>DB: save enabled + endpoint
    API-->>UI: config saved

    UI->>API: POST /sessions/:id/context-paths/:path/messages
    API->>AH: start handler
    AH->>ME: resolve session memory config
    ME->>EXT: POST mode=transform
    EXT-->>ME: transformed request
    ME-->>AH: validated request
    AH->>AI: chatCompletionStream(messages, tools)
    AI-->>AH: stream output
    AH-->>UI: SSE chunks
```

---

## 14. 代码落点建议

## 14.1 前端

1. `dev/frontend/src/types/index.ts`
   - 扩展 `RightPanelTab`
2. `dev/frontend/src/components/RightSidebar.tsx`
   - 新增 `config` tab 与渲染分支
3. `dev/frontend/src/components/SessionConfigPanel.tsx`
   - 新组件，承载 session 配置 UI
4. `dev/frontend/src/api/...`
   - 新增 memory-engine 配置与测试接口封装
5. `dev/frontend/src/pages/features/SessionPage.tsx` 或当前 session 状态承载层
   - 将当前 `sessionId` 同步给右栏配置面板

## 14.2 后端

1. `dev/backend/src/modules/session/...`
   - 新增 `session-memory-engine` controller/service/entity
2. `dev/backend/src/modules/session/context/context-assembly.service.ts`
   - 拆分固定片段构造与默认记忆种子构造
3. `dev/backend/src/modules/session/ai-handler.service.ts`
   - 在模型调用前接入 `SessionMemoryEngineService`
4. `dev/backend/src/modules/session/tools/...`
   - 对启用自定义记忆引擎的 session 过滤记忆压缩工具定义
5. `dev/backend/src/database/migrations/...`
   - 新增 `session_memory_engines` 表迁移

---

## 15. 验收标准

1. 右侧栏出现“配置”tab，并可读取当前 session 记忆引擎状态。
2. 用户可以填写 endpoint、点击测试，并看到明确成功或失败结果。
3. 用户可以为某个 session 保存并启用自定义记忆引擎，其他 session 不受影响。
4. 启用后，当前 session 的模型请求中，history/summary 不再来自内置 `ContextAssemblyService` 的最终输出，而是来自外部引擎返回。
5. 发给外部引擎的请求同时包含：
   - `sessionId`
   - `seq/subSeq`
  - `request`（标准 `chat/completions` 子集）
  - `request.messages` 包含：`system prompt`、`context_environment`（去压缩提示版）、当前用户消息，以及（若存在）上一轮最近 assistant 消息
  - `meta.modelContextWindowTokens`（当前模型上下文窗口大小）
6. 外部引擎返回加工后的请求后，系统会校验并将其实际发给模型。
7. 启用后，内置记忆压缩工具对该 session 的模型不可见，且不会被启用。
8. 外部 endpoint 失败时，本轮对话显式失败，不静默回退。

---

## 16. 后续可选扩展

1. 为外部记忆引擎增加签名头或 bearer token。
2. 增加“调试查看加工前/加工后模型请求”的只读诊断面板。
3. 增加按范围拉取更多历史的二级接口。
4. 支持按 `context_path` 维度配置更细粒度的记忆引擎。

---

## 17. 实施计划（可执行）

## 17.1 里程碑拆分

### M1：后端配置能力落地

目标：具备 session 级开关与 endpoint 管理能力。

交付项：

1. 新增 `session_memory_engines` 表迁移与实体。
2. 提供 `GET/PUT /sessions/:sessionId/memory-engine`。
3. 提供 `POST /sessions/:sessionId/memory-engine/test`。

验收点：

1. 同一用户可独立配置多个 session，互不影响。
2. 启用态保存前必须有最近一次测试成功记录。

### M2：模型请求改造接入

目标：将自定义记忆引擎接入主对话链路。

交付项：

1. 新增 `SessionMemoryEngineService` 负责 `transform` 调用与结果校验。
2. `AiHandlerService` 在每次模型调用前判断是否启用并走外部记忆引擎。
3. `request.messages` 按本文约束组装：`system prompt` + 去压缩版 `context_environment` + （可选）上一轮最近 `assistant` + 当前 `user_message`。

验收点：

1. 启用时真实走外部 endpoint；未启用时保持原行为。
2. 外部返回非法结构时抛 `SESSION_MEMORY_ENGINE_INVALID_RESPONSE`。

### M3：工具可见性与压缩禁用

目标：避免双路记忆冲突。

交付项：

1. 启用自定义记忆引擎后，从 `toolRegistry.getDefinitions(sessionId)` 过滤记忆压缩工具。
2. 禁止该 session 的内置记忆压缩调度。

验收点：

1. 启用后模型不可见记忆压缩工具。
2. 启用后不再产生新的内置压缩输出。

### M4：前端配置面板落地

目标：用户可在右侧栏完成配置与测试。

交付项：

1. 新增 `config` tab 与 `SessionConfigPanel`。
2. 接入配置读取、保存、测试接口。
3. 完成启用前测试校验与状态展示。

## 17.2 回归脚本（已落地）

为了稳定验证“下一轮 transform 请求携带上一轮 assistant 回复”，已提供一键脚本：

- `dev/backend/test/test-server/verify-memory-plugin-prev-assistant.sh`

执行方式：

```bash
cd /root/vscodeprj/higo2
dev/backend/test/test-server/verify-memory-plugin-prev-assistant.sh
```

脚本通过标准：

1. 第二轮 `seq=2` 的 transform 请求存在。
2. `request.messages` 中包含 `assistant` 角色消息。
3. 默认场景下可观测到 `assistant_preview=AlphaReply`。

验收点：

1. 表单校验完整。
2. 成功/失败反馈可追踪。

## 17.2 执行顺序

1. 先做 M1（后端配置）保证数据闭环。
2. 再做 M2（调用链接入）打通核心能力。
3. 接着做 M3（工具过滤）消除冲突风险。
4. 最后做 M4（前端面板）提供可视入口。

## 17.3 本轮已实施

1. 已收敛协议为标准 `chat/completions` 子集请求。
2. 已明确 `context_environment` 使用去压缩提示版。
3. 已加入 `meta.modelContextWindowTokens` 参数。
4. 已将 SSRF 专项治理标记为后续安全专题（本期非阻塞）。
