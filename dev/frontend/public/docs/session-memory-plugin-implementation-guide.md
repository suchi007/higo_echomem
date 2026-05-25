# Session 自定义记忆引擎插件实现指导书（精简版）

## 1. 协议总览

使用单 endpoint，例如：`POST http://127.0.0.1:31030/`。

通过 `mode` 分流三类请求：

1. `mode=probe`：连通性测试。
2. `mode=transform`：加工首轮模型请求。
3. `mode=result`：回传该 round 的最终结果。

## 2. Probe

请求：

```json
{
  "mode": "probe",
  "protocolVersion": "2026-05-25",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e"
  },
  "timestamp": "2026-05-25T08:00:00.000Z"
}
```

响应：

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

## 3. Transform

请求（示例）：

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
    "roundId": "rnd_xxx",
    "seq": 128,
    "startedAt": "2026-05-25T12:00:00.000Z"
  },
  "request": {
    "messages": [
      { "role": "system", "content": "..." },
      { "role": "user", "content": "context_environment（已净化）" },
      { "role": "user", "content": "本轮用户输入" }
    ]
  },
  "meta": {
    "modelContextWindowTokens": 128000
  }
}
```

响应（示例）：

```json
{
  "ok": true,
  "summary": "transform ok",
  "result": {
    "request": {
      "messages": [
        { "role": "system", "content": "..." },
        { "role": "user", "content": "[memory] summary ..." },
        { "role": "user", "content": "context_environment（已净化）" },
        { "role": "user", "content": "本轮用户输入" }
      ]
    },
    "pluginContext": {
      "memoryRevision": "r1"
    }
  }
}
```

硬约束：

1. 返回 `ok=true`。
2. `result.request` 仅允许 `messages` 字段。
3. 必须保留 system / context_environment / current_user。
4. 最后一条 `user` 必须是 current_user。

## 4. Result

请求（示例）：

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
    "roundId": "rnd_xxx",
    "seq": 128,
    "status": "completed",
    "finishReason": "stop",
    "startedAt": "2026-05-25T12:00:00.000Z",
    "endedAt": "2026-05-25T12:00:08.420Z"
  },
  "message": {
    "seq": 128,
    "usermsg": "帮我排查生产环境超时问题",
    "systemPrompt": "...",
    "contextEnvironment": "...",
    "sections": []
  },
  "errors": []
}
```

`message.sections` 建议按以下最小结构理解：

1. `type=content`：模型自然语言输出片段。
2. `type=tool`：工具调用与工具响应记录。

`sections` 示例（含 content + tool）：

```json
[
  {
    "subSeq": 1,
    "type": "content",
    "content": "我先检查最近 5 分钟的错误日志。"
  },
  {
    "subSeq": 2,
    "type": "tool",
    "toolname": "ssh_execute",
    "toolCallId": "call_01",
    "toolargs": "{\"command\":\"tail -n 200 /var/log/app.log\"}",
    "toolrsp": "{\"success\":true,\"result\":\"...日志内容...\"}",
    "toolExecutionState": "completed"
  },
  {
    "subSeq": 3,
    "type": "content",
    "content": "根因是连接池耗尽，建议先扩容并调高超时。"
  }
]
```

说明：

1. `subSeq` 表示消息内顺序，插件可据此还原执行链路。
2. `toolargs/toolrsp` 为字符串化 JSON，便于透传与存储。
3. 失败 round 中 `sections` 可能为空数组，插件应兼容。

响应：

```json
{
  "ok": true,
  "summary": "result accepted",
  "ack": {
    "roundId": "rnd_xxx",
    "stored": true
  }
}
```

## 5. 最小实现清单

1. 提供一个 `POST /`。
2. 按 `mode` 分支：`probe/transform/result`。
3. `transform` 严格按 `result.request.messages` 返回。
4. `result` 至少按 `roundId` 做幂等写入。

