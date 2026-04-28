# 关键时序图（Mermaid）

## 1. 发送消息到流式完成
```mermaid
sequenceDiagram
  participant FE as Frontend(SessionPage)
  participant MC as MessageController
  participant MS as MessageService
  participant AH as AiHandlerService
  participant AS as AiService
  participant SSE as Streaming Endpoint

  FE->>MC: POST /sessions/:id/messages (content, afterSeq, contextPath)
  MC->>MS: createMessage(...)
  MC->>AH: startHandler(sessionId, seq, contextPath, content)
  MC-->>FE: immediate response (messages + latest seq)

  FE->>SSE: connect /sessions/:id/streaming (Last-Event-ID)
  AH->>AS: chatCompletionStream(messages, tools)
  AS-->>AH: stream chunks
  AH-->>SSE: create/append/update/title/error/done
  SSE-->>FE: SSE events
```

## 2. 工具调用循环
```mermaid
sequenceDiagram
  participant AH as AiHandlerService
  participant STR as SessionTurnStreamRunner
  participant TTC as SessionTurnToolCallService
  participant TEX as ToolExecutorService
  participant TRS as ToolResultSettlementService
  participant TMA as ToolMessageAssemblerService
  participant AS as AiService

  AH->>AS: chatCompletionStream(messages)
  AS-->>STR: chunk(tool_calls...)
  STR->>TTC: accumulate + resolve tool calls
  TTC->>TEX: execute tool(s)
  TEX-->>TRS: tool result
  TRS-->>AH: section/tool state updated
  AH->>TMA: append assistant tool_call + tool result
  TMA-->>AH: new messages
  AH->>AS: next turn with appended messages
```

## 3. 工具交互输入
```mermaid
sequenceDiagram
  participant FE as Frontend
  participant SC as SessionController
  participant AH as AiHandlerService
  participant TIS as ToolInputSessionService
  participant Tool as Running Tool

  FE->>SC: POST /sessions/:id/tool-input (contextPath, seq, subSeq, input)
  SC->>AH: handleToolInput(...)
  AH->>TIS: locate current tool controller
  TIS->>Tool: dispatch dynamic input
  Tool-->>AH: continue execution state
  AH-->>FE: tool-streaming events
```

## 4. 说明
- 以上流程均来自当前代码链路，不包含未落地设计。
- 细节字段（seq/subSeq/chunkIndex）是排障与断点续流关键。