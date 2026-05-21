# Session 自定义记忆引擎插件实现指导书

## 1. 目标

本文档用于指导你实现一个可对接 Higo Session 自定义记忆引擎的 HTTP 插件服务。

对接完成后，Higo 在会话内会把模型请求发送到你的插件进行 `transform` 加工。

## 2. 接口约定

系统会向你配置的同一个 `endpoint` 发送 `POST` 请求，使用请求体字段 `mode` 区分两类调用：

1. `mode=probe`：测试连接可用性。
2. `mode=transform`：加工本轮模型请求。

建议插件统一使用 `Content-Type: application/json`。

## 3. Probe（测试）

### 3.1 请求示例

```json
{
  "mode": "probe",
  "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
  "timestamp": "2026-05-21T06:00:00.000Z",
  "source": "higo"
}
```

### 3.2 响应示例

```json
{
  "ok": true,
  "summary": "probe ok",
  "engine": {
    "name": "my-memory-plugin",
    "version": "1.0.0"
  }
}
```

其中：

1. `ok=true` 表示测试成功。
2. `summary` 会显示在配置页面“最近测试结果”中。

## 4. Transform（加工请求）

### 4.1 请求示例

```json
{
  "mode": "transform",
  "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
  "contextPath": "/",
  "anchor": {
    "seq": 2,
    "subSeq": 0
  },
  "request": {
    "messages": [
      { "role": "system", "content": "..." },
      { "role": "assistant", "content": "上一轮模型回复（若存在）" },
      { "role": "user", "content": "上下文环境信息..." },
      { "role": "user", "content": "本轮用户消息" }
    ]
  },
  "meta": {
    "modelContextWindowTokens": 128000,
    "historyDefaultCount": 0,
    "historySource": "none",
    "requestKind": "user_turn",
    "source": "higo"
  }
}
```

注意：`request.messages` 的顺序是固定语义，当前实现为：

1. `system`
2. `assistant`（上一轮回复，若存在）
3. `user`（context environment）
4. `user`（current user message）

### 4.2 响应示例

```json
{
  "ok": true,
  "result": {
    "request": {
      "messages": [
        { "role": "system", "content": "..." },
        { "role": "user", "content": "[memory] summary ..." },
        { "role": "assistant", "content": "上一轮模型回复（可保留）" },
        { "role": "user", "content": "上下文环境信息..." },
        { "role": "user", "content": "本轮用户消息" }
      ]
    },
    "debug": {
      "source": "my-memory-plugin"
    }
  },
  "summary": "transform ok"
}
```

必须满足：

1. 返回 `ok=true`。
2. `result.request` 必须是对象，且仅包含 `messages` 字段。
3. `result.request.messages` 必须是数组。
4. 必须保留 system/context-environment/current-user 三个锚点语义。
5. 最后一条 `user` 必须是当前用户消息。

## 5. 常见失败原因

1. 返回结构不是 `result.request.messages`。
2. 丢失当前用户消息。
3. 最后一条 `user` 不是本轮用户消息。
4. HTTP 非 2xx 或 `ok` 不为 `true`。

上述情况会导致 Higo 返回 `SESSION_MEMORY_ENGINE_INVALID_RESPONSE` 或 `SESSION_MEMORY_ENGINE_TRANSFORM_FAILED`。

## 6. 与 AI_MODEL_REASONING_CONTENT_FEEDBACK 的关系

在自定义记忆引擎开启场景，Higo 会在插件返回后、发给模型前，按 `AI_MODEL_REASONING_CONTENT_FEEDBACK` 对 assistant 消息中的 `reasoning_content` 做统一处理：

1. `RAW`：原样透传。
2. `EMPTY`：保留字段但置空。
3. `NONE`：移除字段。

建议插件不要依赖该字段一定存在。

## 7. 最小实现建议

一个最小可用插件可按下面步骤实现：

1. 提供 `POST endpoint`，解析 JSON。
2. `mode=probe` 返回固定成功对象。
3. `mode=transform`：
   1. 读取 `request.messages`。
   2. 注入一条你的 summary/user memory 消息。
   3. 保证锚点与最后 user 约束。
   4. 返回标准结构。

## 8. 本地联调

你可以使用项目内置桩服务作为参考实现：

1. 文件：`dev/backend/test/test-server/memory-plugin-stub.js`
2. 启动后默认地址：`http://127.0.0.1:31030/`
3. 可视化日志页：同地址 `GET /`
