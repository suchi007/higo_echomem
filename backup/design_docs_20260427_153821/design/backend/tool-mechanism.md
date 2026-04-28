# AI Handler 工具调用机制设计

## 1. 架构概览

```mermaid
flowchart TB
    subgraph 外部API保持不变
        API1[startHandler]
        API2[stopHandler]
        API3[getStreamingContent]
    end

    subgraph 内部工具模块
        TR[ToolRegistry<br/>工具注册管理]
        TE[ToolExecutor<br/>工具执行调度]
    end

    subgraph AI Handler 核心
        LP[循环处理器<br/>请求→执行→再请求]
        SB[StreamingBuffer<br/>toolCalls/toolResponses]
        SM[消息重建<br/>buildMessages]
    end

    subgraph 数据输出
        SC[StreamChunk<br/>+ tool_execution 状态]
    end

    API1 --> LP
    LP --> SM
    SM --> LP
    LP --> TR
    TR --> TE
    TE --> LP
    LP --> SB
    SB --> LP
    LP --> SC
    SC --> API3
```

## 2. 核心处理流程

### 2.1 单次对话循环（支持多轮工具调用）

```mermaid
sequenceDiagram
    participant Client
    participant Handler as AI Handler
    participant Buffer as StreamingBuffer
    participant AI as AI Service
    participant TR as ToolRegistry
    participant TE as ToolExecutor
    participant DB as DataStorage

    Client->>Handler: startHandler
    Handler->>DB: buildMessages 重建历史
    DB-->>Handler: messages[]

    loop 最多10轮（防无限循环）
        Handler->>TR: getDefinitions 获取可用工具
        TR-->>Handler: tools[]

        Handler->>AI: chatCompletionStream(messages, tools)

        alt 正常内容生成
            AI-->>Handler: delta.content / delta.reasoning
            Handler->>Buffer: 累积 content/reasoning
            Handler->>Client: SSE 推送内容
        else 工具调用
            AI-->>Handler: delta.tool_calls
            Handler->>Buffer: 累积工具调用参数
        end

        opt 检测到完整 tool_calls
            Handler->>TE: executeBatch 批量执行

            TE->>TE: 并行/串行执行工具
            TE->>Handler: 状态回调
            Handler->>Client: SSE 推送 tool_execution 状态

            TE-->>Handler: 执行结果
            Handler->>Buffer: toolResponses.set
            Handler->>DB: writeSection 保存工具调用

            Handler->>Handler: 追加 tool 结果到 messages
            Note over Handler: 循环继续，重新请求 AI
        end
    end

    Handler->>DB: writeSection('done')
    Handler->>Client: done
```

### 2.2 工具执行状态流转

```mermaid
stateDiagram-v2
    [*] --> 生成中: startHandler

    生成中 --> 生成中: 接收 content/reasoning chunk
    生成中 --> 收集工具参数: 接收 tool_calls delta

    收集工具参数 --> 收集工具参数: 继续累积参数
    收集工具参数 --> 工具待执行: 参数收集完成

    工具待执行 --> 工具执行中: 开始执行
    工具执行中 --> 工具执行成功: 正常返回
    工具执行中 --> 工具执行失败: 抛出异常

    工具执行成功 --> 生成中: 结果追加到 messages
    工具执行失败 --> 生成中: 错误追加到 messages

    生成中 --> 已完成: 流结束且无待执行工具
    已完成 --> [*]: 延迟销毁
```

## 3. 消息历史构建

```mermaid
flowchart LR
    subgraph 存储的 Section 类型
        S1[role=user<br/>用户输入]
        S2[role=assistant<br/>assistantReasoning+content]
        S3[role=assistant<br/>toolCalls]
        S4[role=tool<br/>toolResponses]
    end

    subgraph 重建后的 Messages
        M1[user]
        M2[assistant<br/>reasoning+content]
        M3[assistant<br/>+ tool_calls]
        M4[tool<br/>+ tool_call_id]
    end

    S1 --> M1
    S2 --> M2
    S3 --> M3
    S4 --> M4

    M3 -->|执行后| M4
```

## 4. SSE 推送扩展

### 4.1 StreamChunk 数据结构扩展

```mermaid
classDiagram
    class StreamChunk {
        +number chunkIndex
        +string role
        +string content
        +string reasoning
        +array tool_calls
        +ToolExecution tool_execution
        +boolean done
        +string error
    }

    class ToolExecution {
        +string callId
        +string name
        +string status
        +object args
        +object result
        +string error
        +number executionTime
    }

    StreamChunk --> ToolExecution
```

### 4.2 工具状态推送时机

```mermaid
sequenceDiagram
    participant TE as ToolExecutor
    participant H as Handler
    participant C as Client

    TE->>H: status: pending
    H->>C: SSE: tool_execution.pending

    TE->>H: status: running
    H->>C: SSE: tool_execution.running

    alt 执行成功
        TE->>H: status: completed + result
        H->>C: SSE: tool_execution.completed
    else 执行失败
        TE->>H: status: error + error
        H->>C: SSE: tool_execution.error
    end
```

## 5. 循环控制与防溢出

```mermaid
flowchart TD
    Start([开始]) --> Init[初始化 messages<br/>turnCount=0]
    Init --> Loop{turnCount < 10?}

    Loop -->|是| Request[请求 AI<br/>携带 tools]
    Request --> Stream{流类型}

    Stream -->|内容| AccumContent[累积 content/reasoning]
    AccumContent --> PushContent[SSE 推送内容]
    PushContent --> Stream

    Stream -->|工具调用| AccumTool[累积 tool_calls]
    AccumTool --> Stream

    Stream -->|结束| HasTool{有完整 tool_calls?}

    HasTool -->|是| Execute[执行工具]
    Execute --> PushTool[SSE 推送 tool_execution]
    PushTool --> SaveTool[writeSection 保存]
    SaveTool --> Append[追加结果到 messages]
    Append --> Inc[turnCount++]
    Inc --> Loop

    HasTool -->|否| Done[writeSection done]
    Loop -->|否| Done

    Done --> End([结束])
```

## 6. 模块职责划分

```mermaid
flowchart TB
    subgraph tools模块
        T1[tool.types.ts<br/>类型定义]
        T2[tool-registry.service.ts<br/>工具注册/发现]
        T3[tool-executor.service.ts<br/>工具执行调度]
        T4[builtins/<br/>内置工具实现]
    end

    subgraph ai-handler模块
        A1[ai-handler.service.ts<br/>循环控制/流处理]
        A2[StreamingBuffer<br/>数据缓冲]
    end

    subgraph 数据层
        D1[DataStorage<br/>Section 存储]
    end

    T1 --> T2
    T1 --> T3
    T2 --> T3
    T4 --> T2

    T2 --> A1
    T3 --> A1
    A1 --> A2
    A1 --> D1
```

## 7. 关键设计决策

| 决策点 | 方案 | 说明 |
|--------|------|------|
| 工具注册时机 | 系统启动时注册 | 不暴露给用户 API，内部闭环管理 |
| 工具执行方式 | 并行执行 | 多个 tool_calls 同时执行，提高效率 |
| 循环上限 | 10轮 | 防止无限循环消耗资源 |
| 错误处理 | 失败继续 | 工具执行错误也追加到 messages，让 AI 感知并决策 |
| 状态通知 | SSE 实时推送 | 前端可展示工具执行进度 |

## 8. 工具组上下文（自定义访存）机制

### 8.1 设计目标

- **工具必须属于 Group**：每个工具定义必须指定 `group`，工具实现必须放在对应 group 目录下
- **Group 共享上下文**：不同 `sessionId`、`contextPath`、`group` 组合拥有独立的存储空间，同组工具共享上下文
- 工具执行期间可读写上下文数据
- 数据变化后立即持久化（会话上下文不常驻内存）
- 变化检测和持久化逻辑对前端透明

### 8.2 工具 Group 设计

```mermaid
flowchart TB
    subgraph ToolGroup
        direction TB
        G1[group: 'ssh_state'] --> T1[ssh_current]
        G1 --> T2[ssh_switch]
        G1 --> T3[ssh_cd]
        G1 --> T4[ssh_execute]
    end

    subgraph 独立工具
        G2[group: 'default'] --> T5[get_current_time]
    end

    subgraph 上下文存储
        C1[(session_id + context_path + 'ssh_state')]
        C2[(session_id + context_path + 'default')]
    end

    G1 -.共享.-> C1
    T5 -.独立.-> C2
```

**设计约束**：
1. 所有工具必须指定 `group`（必填字段）
2. 同组工具共享同一个上下文存储空间
3. 工具实现代码必须组织在 `builtins/{group}/` 目录下
4. 注册时验证 group 必须存在

### 8.3 数据库存储

```mermaid
erDiagram
    TOOL_CONTEXT {
        string id PK
        string session_id "会话ID"
        string context_path "上下文路径"
        string group_name "工具组名"
        string context_data "工具组上下文数据（JSON字符串）"
        datetime created_at
        datetime updated_at
    }
```

**索引设计**: 复合唯一键 `(session_id, context_path, group_name)`

> **变更说明**: 从 `tool_name` 改为 `group_name`，同组工具共享同一个上下文记录

### 8.4 核心类型定义

```typescript
// ToolDefinition - group 为必填字段
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: object;
    group: string;  // 必填！工具所属组
  };
}

// ToolContext 接口
export interface ToolContext {
  sessionId: string;   // 会话ID
  contextPath: string; // 上下文路径
  seq: number;         // 当前序列号
  data: object;        // 内存态工具数据（执行期间读写）
}

// 工具执行器签名
async executeSingle(
  toolCall: ToolCall,
  context: ToolContext,
  onStatusUpdate?: (
    status: ToolExecutionStatus,
    data?: object | null  // null=无变化, object=变化后数据
  ) => void,
): Promise<{ callId: string; result: ToolResult }>
```

### 8.5 执行流程与数据流

```mermaid
sequenceDiagram
    participant Handler as AiHandlerService
    participant TR as ToolRegistry
    participant TE as ToolExecutor
    participant Tool as 工具实现
    participant DB as DataStorage

    Handler->>TR: getDefinitions()
    TR-->>Handler: 工具定义列表（包含 group）

    Handler->>Handler: 按 group 分组加载 tool_contexts 到 context.data
    Handler->>TE: executeSingle(toolCall, toolDef, context, onStatusUpdate)

    TE->>TE: 从 toolDef.function.group 获取 groupName
    TE->>Tool: 执行工具（可读写 context.data）
    Tool-->>TE: 返回执行结果

    TE->>TE: 对比执行前后 context.data 快照

    alt 数据发生变化
        TE->>Handler: onStatusUpdate(status, groupName, changedData)
        Handler->>DB: 立即持久化到 tool_contexts 表（key=groupName）
        Handler->>Handler: pushToolExecutionStatus（不含 data）
    else 数据无变化
        TE->>Handler: onStatusUpdate(status, groupName, null)
        Handler->>Handler: pushToolExecutionStatus
    end
```

### 8.6 上层处理示例

```typescript
// AiHandlerService 中的处理逻辑
const toolDef = this.toolRegistry.getDefinition(toolCall.name);
const groupName = toolDef.function.group;  // 使用 group 作为上下文键

// 加载同组工具的上下文
const toolContextData = await this.loadToolContext(sessionId, contextPath, groupName);

const context: ToolContext = {
  sessionId,
  contextPath,
  seq: currentSeq,
  data: toolContextData || {},
};

const { result } = await this.toolExecutor.executeSingle(
  toolCall,
  toolDef,  // 传入工具定义
  context,  // 包含预加载的 data
  (status, data) => {
    // data 为 null/undefined 表示无变化
    if (data !== null && data !== undefined) {
      this.saveToolContextToDB(sessionId, contextPath, groupName, data);
    }
    // 推送前端（始终不包含 data）
    this.pushToolExecutionStatus(handler, status, toolSubSeq);
  },
);
```

### 8.7 设计要点

| 要点 | 说明 |
|------|------|
| **Group 必填** | 所有工具必须指定 `group`，注册时验证 |
| **组内共享** | 同组工具读写同一个 `context.data`，实现状态共享 |
| 内存态操作 | 工具执行期间直接读写 `context.data`，避免频繁查库 |
| 变化检测 | 执行前后对比 `context.data` 快照 |
| 立即持久化 | 数据变化后立即写入数据库，确保服务重启不丢失 |
| 前端透明 | `data` 不推送给前端，仅内部持久化使用 |

### 8.8 目录结构规范

```
builtins/
├── index.ts                    # 统一导出和注册
├── get-current-time.tool.ts    # group: 'default'
└── ssh/                        # SSH 工具组目录
    ├── index.ts                # 组入口：导出工具定义和处理器
    ├── ssh-state.ts            # 组内共享状态和类型定义
    ├── ssh-current.tool.ts     # group: 'ssh_state'
    ├── ssh-switch.tool.ts      # group: 'ssh_state'
    ├── ssh-cd.tool.ts          # group: 'ssh_state'
    └── ssh-execute.tool.ts     # group: 'ssh_state'
```

**命名规范**:
- 工具文件: `{group}-{tool}.tool.ts` 或 `{tool}.tool.ts`
- Group 名称: 使用小写下划线命名，如 `ssh_state`, `file_system`

## 9. 数据存储 Section 类型

```mermaid
erDiagram
    SECTION {
        string type
        number seq
        string role
        string reasoning
        string content
        string toolname
        object toolargs
        object toolrsp
        boolean streaming
    }

    SECTION ||--|| USER : role=user
    SECTION ||--|| ASSISTANT : role=assistant, content
    SECTION ||--|| TOOL_CALL : toolname, toolargs
    SECTION ||--|| TOOL_RSP : toolname, toolrsp
```
