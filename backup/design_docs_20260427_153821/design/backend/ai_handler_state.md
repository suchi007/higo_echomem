# AI Handler 状态与流程

---

## 1. 整体架构

```mermaid
flowchart TB
    subgraph HandlerInstance["HandlerInstance"]
        B["buffer: StreamingBuffer"]
        S["subscribers: Set"]
        H["chunkHistory: StreamChunk[]"]
        A["abortController"]
        St["stopped"]
        Cp["completed"]
    end

    subgraph StreamingBuffer["StreamingBuffer"]
        R["reasoning: string"]
        C["content: string"]
        T["toolCalls: Map"]
        TR["toolResponses: Map"]
        CI["chunkIndex: number"]
    end
```

---

## 2. Handler 生命周期

```mermaid
sequenceDiagram
    participant Client
    participant Handler
    participant AI
    participant DB

    Client->>Handler: startHandler
    Handler->>Handler: 创建 HandlerInstance
    Handler->>DB: buildMessages
    DB-->>Handler: messages[]

    opt 主上下文第一条消息
        Handler->>Handler: generateTitle(异步)
        Handler->>Client: 推送 title
        Handler->>DB: 保存标题
    end

    Handler->>AI: chatCompletionStream
    AI-->>Handler: Stream

    loop 处理每个 chunk
        Handler->>Handler: 累积 buffer
        Handler->>Client: SSE 推送
        Handler->>Handler: chunkHistory.push
        Handler->>Handler: checkSplitPoint
        opt 满足分割条件
            Handler->>DB: writeSection
        end
    end

    AI-->>Handler: 流结束
    Handler->>DB: writeSection('done')
    Handler->>Client: done 事件
    Handler->>Handler: 5s后清理
```

---

## 3. 消息历史构建

```mermaid
flowchart LR
    DB[(数据库)] -->|历史消息<br/>含当前用户消息| P[buildMessages]
    P -->|转换| M1["user"]
    P -->|转换| M2["assistant/content"]
    P -->|转换| M3["assistant/tool_calls"]
    P -->|转换| M4["tool"]
    M1 & M2 & M3 & M4 -->|messages[]| AI[AI API]
```

---

## 4. 状态机

```mermaid
stateDiagram-v2
    [*] --> 运行中: startHandler
    运行中 --> 运行中: chunk 处理
    运行中 --> 已完成: 流结束/停止/异常
    已完成 --> 已销毁: 延迟5s
    已销毁 --> [*]
```

---

## 5. 数据持久化

```mermaid
flowchart TB
    CP{"checkSplitPoint"} -->|reasoning_content| W1["writeSection: {reasoning, content}"]
    CP -->|tool_call| W2["writeSection: {toolname, args, rsp}"]
    CP -->|null| NC["继续累积"]
    W1 & W2 --> DB[(数据库)]
    
    FE["流结束"] -->|done| W3["writeSection: final, streaming=false"]
    W3 --> DB
```

**checkSplitPoint 条件：**
- `reasoning_content`: reasoning>0 && content>0 && 两者同时增长
- `tool_call`: args以`}`结尾 && toolResponses有对应id

---

## 6. 断点续连

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Handler
    participant Hist as chunkHistory

    C->>H: getStreamingContent(fromIndex)
    loop 回放历史
        H->>Hist: 读取 >= fromIndex
        Hist-->>H: chunks
        H->>C: yield
    end
    loop 实时订阅
        H->>C: yield
    end
    H->>C: done
```

---

## 7. 工具调用

```mermaid
flowchart LR
    AI["AI tool_calls"] --> B1["buffer.toolCalls"]
    Ext["外部 addToolResponse"] --> B2["buffer.toolResponses"]
    B1 & B2 --> CP["checkSplitPoint"]
    CP -->|条件满足| W["writeSection"]
    W --> DB[(数据库)]
```

---

## 8. 接口

```mermaid
flowchart LR
    subgraph 外部
        S1[startHandler]
        S2[stopHandler]
        S3[getStreamingContent]
        S4[addToolResponse]
    end
    subgraph 内部
        P1[processAiStream]
        P2[buildMessages]
        P3[writeSection]
    end
    S1 --> P1
    P1 --> P2
    P1 --> P3
```
