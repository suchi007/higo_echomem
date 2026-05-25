# Session 自定义记忆引擎 V2 设计（Mode 分流）

## 1. 变更目标

本版将插件交互从“每次模型调用（turn）都可触发”调整为“每个用户消息（round）只交互一次 transform + 一次 result”。

核心目标：

1. 插件 API 使用单 endpoint，并通过 `mode` 分流（`probe/transform/result`）。
2. 与插件交互粒度固定为用户对话级（message/round），不在工具调用中间轮次交互。
3. `result` 回调包含该 round 的完整内容（按 `message -> sections` 组织），并明确包含 `system prompt` 与 `context_environment`；耗时/token 等统计信息作为可选扩展字段。

## 2. 术语

1. round：一次用户消息触发的完整对话处理过程，从“收到用户消息”到“最终落库完成/失败/中止”。
2. turn：round 内部一次模型调用。一个 round 可能有 1..N 次 turn（例如包含工具调用时）。
3. roundId：由后端生成的 round 级唯一 ID，用于串联 transform 与 result。

## 3. 总体行为

## 3.1 调用时机

1. 每个 round 开始时：后端调用插件 `transform`，获取修正后的首轮模型请求。
2. round 内工具循环阶段：不再调用插件。
3. round 结束时（成功/失败/中止）：后端调用插件 `result`，回传完整 round 信息。
4. 配置探测阶段：后端调用插件 `probe`（可走独立路径或 `mode=probe`）验证可用性。

## 3.2 关键约束

1. `transform` 只调用一次（每个 round 恰好一次）。
2. `result` 只回调一次（每个 round 最终态一次）；失败可重试，但语义上仍是同一条 result。
3. transform 与 result 通过 `roundId` 强关联。
4. 插件无法介入 round 中间 turn 的决策（避免工具循环期间策略漂移）。

## 4. 时序

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as Backend Session API
    participant AH as AiHandlerService
    participant PLG as Memory Plugin
    participant AI as LLM
    participant TOOL as Tools

    UI->>API: 用户发送 message
    API->>AH: start round
    AH->>AH: 生成 roundId

    AH->>PLG: POST / (mode=transform, roundId + 初始request)
    PLG-->>AH: transformed request

    AH->>AI: 首轮模型调用
    AI-->>AH: tool_calls / final

    alt 有工具调用
        AH->>TOOL: 执行工具
        TOOL-->>AH: tool results
        AH->>AI: 后续turn模型调用（不再请求插件）
        AI-->>AH: final
    end

    AH->>PLG: POST / (mode=result, roundId + 全量round信息)
    PLG-->>AH: ack

    AH-->>UI: 最终输出
```

## 5. 插件 API 设计

协议建议：

1. 使用单 endpoint（例如 `POST {pluginBaseUrl}`）。
2. 请求体必须携带 `mode`，取值为 `probe/transform/result`。

## 5.1 Transform API

建议路径：

1. `POST {pluginBaseUrl}`（`mode=transform`）

用途：

1. 接收本 round 的初始模型请求种子。
2. 返回修正后的 `request.messages`（只影响首轮模型输入基座）。

### 5.1.1 Transform 请求示例

```json
{
  "mode": "transform",
  "protocolVersion": "2026-05-25",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
    "contextPath": "/",
    "userId": "a6f28d74-0bb6-4be1-b138-80d88f2f2fd0"
  },
  "round": {
    "roundId": "rnd_20260525_000001_f4c5a8b3",
    "seq": 128,
    "startedAt": "2026-05-25T12:00:00.000Z"
  },
  "request": {
    "messages": [
      { "role": "system", "content": "你是一个专业的工程助手..." },
      { "role": "user", "content": "context_environment（已净化）" },
      { "role": "user", "content": "本轮用户输入" }
    ]
  },
  "meta": {
    "modelContextWindowTokens": 128000
  }
}
```

### 5.1.2 Transform 成功响应示例

```json
{
  "ok": true,
  "summary": "transform ok",
  "result": {
    "request": {
      "messages": [
        { "role": "system", "content": "你是一个专业的工程助手..." },
        { "role": "user", "content": "[memory] 用户长期偏好：回答先给结论后给步骤" },
        { "role": "user", "content": "context_environment（已净化）" },
        { "role": "user", "content": "本轮用户输入" }
      ]
    },
    "pluginContext": {
      "memoryRevision": "r20260525-01",
      "strategy": "summary+recency"
    }
  }
}
```

### 5.1.3 Transform 失败响应示例

```json
{
  "ok": false,
  "summary": "memory backend unavailable",
  "error": {
    "code": "MEMORY_BACKEND_UNAVAILABLE",
    "message": "redis timeout"
  }
}
```

### 5.1.4 Transform 校验规则（后端）

1. `result.request` 必须是对象，且仅允许 `messages` 字段。
2. `messages` 必须保留固定锚点：system / context_environment / current_user。
3. 最后一条 `user` 必须是 current_user。
4. 不允许在 transform 阶段注入工具响应消息（tool role 消息）。

## 5.2 Result API

建议路径：

1. `POST {pluginBaseUrl}`（`mode=result`）

用途：

1. 在 round 完整结束后，把全量执行结果回传插件。
2. 插件可据此更新外部记忆存储、质量评估、回放索引。

### 5.2.1 Result 请求示例（成功，含工具调用）

```json
{
  "mode": "result",
  "protocolVersion": "2026-05-25",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
    "contextPath": "/",
    "userId": "a6f28d74-0bb6-4be1-b138-80d88f2f2fd0"
  },
  "round": {
    "roundId": "rnd_20260525_000001_f4c5a8b3",
    "seq": 128,
    "status": "completed",
    "finishReason": "stop",
    "startedAt": "2026-05-25T12:00:00.000Z",
    "endedAt": "2026-05-25T12:00:08.420Z"
  },
  "transform": {
    "applied": true,
    "summary": "transform ok",
    "pluginContext": {
      "memoryRevision": "r20260525-01",
      "strategy": "summary+recency"
    }
  },
  "message": {
    "seq": 128,
    "usermsg": "帮我排查生产环境超时问题",
    "systemPrompt": "你是一个专业的工程助手...",
    "contextEnvironment": "context_environment（已净化）",
    "sections": [
      {
        "subSeq": 1,
        "type": "content",
        "content": "我先执行日志检查"
      },
      {
        "subSeq": 2,
        "type": "tool",
        "toolname": "ssh_execute",
        "toolCallId": "call_01",
        "toolargs": "{\"params\":{\"k\":\"v\"}}",
        "toolrsp": "{\"success\":true,\"result\":{\"k\":\"v\"}}",
        "toolExecutionState": "completed"
      },
      {
        "subSeq": 3,
        "type": "content",
        "content": "根因是上游服务连接池耗尽，建议先扩容并调高超时..."
      }
    ]
  },
  "errors": []
}
```

### 5.2.2 Result 请求示例（失败）

```json
{
  "mode": "result",
  "protocolVersion": "2026-05-25",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
    "contextPath": "/",
    "userId": "a6f28d74-0bb6-4be1-b138-80d88f2f2fd0"
  },
  "round": {
    "roundId": "rnd_20260525_000002_9a7d1190",
    "seq": 129,
    "status": "failed",
    "finishReason": "error",
    "startedAt": "2026-05-25T12:05:00.000Z",
    "endedAt": "2026-05-25T12:05:03.110Z"
  },
  "transform": {
    "applied": true,
    "summary": "transform ok",
    "pluginContext": {
      "memoryRevision": "r20260525-01"
    }
  },
  "message": {
    "seq": 129,
    "usermsg": "继续分析刚才问题",
    "systemPrompt": "你是一个专业的工程助手...",
    "contextEnvironment": "context_environment（已净化）",
    "sections": []
  },
  "errors": [
    {
      "code": "MODEL_STREAM_ABORTED",
      "message": "upstream aborted",
      "at": "2026-05-25T12:05:03.109Z"
    }
  ]
}
```

### 5.2.3 Result 响应示例

```json
{
  "ok": true,
  "summary": "result accepted",
  "ack": {
    "roundId": "rnd_20260525_000001_f4c5a8b3",
    "stored": true,
    "memoryRevision": "r20260525-02"
  }
}
```

## 6. 后端实现约束

## 6.1 与插件交互粒度

1. 仅在 round 起点调用一次 transform（`subSeq=0` 用户轮次起始）。
2. round 内后续 turn（工具调用后的继续推理）只在后端内部循环，不访问插件。
3. round 终态调用一次 result，回传本轮全量信息。

## 6.2 失败处理建议

1. transform 失败：按现有策略使本 round 失败（不静默回退）。
2. result 失败：不影响用户已完成响应，进入异步重试队列。
3. result 重试必须携带同一 `roundId`，确保插件侧幂等。

## 6.3 result 投递可靠性

建议字段（可选）：

1. `delivery`: `{ "attempt": 1, "maxAttempts": 5 }`
2. 插件应以 `roundId` 作为主幂等键。
3. `stats`（如 tokenUsage、timing）建议作为可选扩展块，不作为接入必填项。

## 7. 与当前 V1 协议差异

1. V1：`POST endpoint` + `mode=probe/transform`。
2. V2：继续使用 `POST endpoint`，但扩展 `mode=result` 并统一 round 级语义。
3. V1：可能在多 turn 中多次 transform。
4. V2：每个 round 只 transform 一次，turn 阶段不交互插件。
5. V1：无标准 result 回传。
6. V2：引入按 `message -> sections` 组织的完整 round result 回传。

## 8. 兼容与迁移建议

## 8.1 配置模型

继续使用单 `endpoint`：

```json
{
  "endpoint": "https://plugin.example.com/higo-memory"
}
```

兼容策略：

1. `mode=probe/transform/result` 均请求同一 endpoint。
2. 若插件暂不支持 `mode=result`，后端记录回调失败并可重试，不影响用户主流程响应。

## 8.2 测试接口调整

建议保持一个探测接口：

1. `POST /sessions/:id/memory-engine/test`（后端向插件发送 `mode=probe`）

## 9. 最小可用插件实现建议

1. 提供单个 `POST endpoint`，按 `mode` 分流处理。
2. `mode=transform`：读取 `request.messages`，注入 memory 消息，返回标准结构。
3. `mode=result`：接收并持久化整轮结果（至少记录 roundId、status、message.sections）。
4. 对 `roundId` 做幂等（重复 result 不重复写）。

## 10. 验收标准（针对本次方向）

1. 后端每个 round 仅调用一次 transform。
2. round 内工具 turn 不再访问插件。
3. round 结束必有 result 回调（成功/失败/中止都回调）。
4. result 可完整还原该 round 的执行链路。
5. 文档样例可直接用于插件联调。
