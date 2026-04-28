# 流式 API 重构 - 后端改造计划

## 一、API 变更总结

### 1.1 事件模型变化

**旧模型（基于 message 事件）：**
```typescript
event: message
data: {"role": "assistant", "content": "增量内容"}
data: {"role": "assistant", "tool_calls": [...]}
data: {"role": "tool", "tool_call_id": "xxx", "content": "..."}
```

**新模型（基于 section 的 create/append/update）：**
```typescript
// 非消息事件（保持不变）
event: title  → {"title": "会话标题"}
event: done   → {}
event: error  → {"error": "错误信息"}

// 消息相关事件（重构）
event: create → {"subSeq": 1, "type": "reasoning", "completed": false, "reasoning": ""}
event: append → {"subSeq": 1, "reasoning": "增量内容"}
event: update → {"subSeq": 1, "completed": true}
```

### 1.2 Tool 类型字段变化

| 字段 | 旧类型 | 新类型 | 说明 |
|------|--------|--------|------|
| `toolargs` | `object` | `string` | 工具参数字符串（JSON 格式） |
| `toolrsp` | `object` | `string` | 工具响应字符串（JSON 格式） |
| `tool_execution_state` | 无 | `string` | 枚举：`wait`/`running`/`error`/`completed` |

### 1.3 Tool 生命周期事件

```typescript
// 1. 创建 tool section（等待参数累积）
event: create
data: {
  subSeq: 2,
  type: "tool",
  completed: false,
  toolname: "get_weather",
  toolargs: "",
  tool_execution_state: "wait"
}

// 2. 追加参数（流式累积）
event: append
data: {
  subSeq: 2,
  toolargs: "{\"city\": \"北京\"}"
}

// 3. 开始执行
event: update
data: {
  subSeq: 2,
  tool_execution_state: "running"
}

// 4. 执行完成
event: update
data: {
  subSeq: 2,
  completed: true,
  toolrsp: "{\"temperature\": \"25°C\"}",
  tool_execution_state: "completed"
}
```

---

## 二、数据结构改造

### 2.1 Section Entity 改造

**文件：** `dev/service/backend/src/modules/session/entities/section.entity.ts`

**变更：**
```typescript
// 新增字段
@Column({ name: 'tool_execution_state', type: 'varchar', length: 20, nullable: true })
toolExecutionState: 'wait' | 'running' | 'error' | 'completed';
```

**数据库迁移：**
```sql
ALTER TABLE sections ADD COLUMN tool_execution_state VARCHAR(20) NULL AFTER toolrsp;
```

### 2.2 StreamChunk 接口重构

**文件：** `dev/service/backend/src/modules/session/ai-handler.service.ts`

**旧定义：**
```typescript
interface StreamChunk {
  chunkIndex: number;
  role: string;
  content?: string;
  reasoning?: string;
  tool_calls?: any[];
  tool_execution?: ToolExecutionStatus;
  done?: boolean;
  error?: string;
  title?: string;
}
```

**新定义：**
```typescript
interface StreamChunk {
  chunkIndex: number;
  eventType: 'create' | 'append' | 'update' | 'title' | 'done' | 'error';
  data: {
    subSeq?: number;
    type?: 'reasoning' | 'content' | 'tool';
    completed?: boolean;
    reasoning?: string;
    content?: string;
    toolname?: string;
    toolargs?: string;
    toolrsp?: string;
    tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
    title?: string;
    error?: string;
  };
}
```

---

## 三、核心逻辑改造

### 3.1 StreamingBuffer 结构增强

**文件：** `dev/service/backend/src/modules/session/ai-handler.service.ts`

**新增字段：**
```typescript
interface StreamingBuffer {
  // ... 现有字段 ...
  
  // 新增：工具执行状态追踪
  toolExecutionStates: Map<number, 'wait' | 'running' | 'error' | 'completed'>;  // subSeq → state
}
```

### 3.2 事件发送方法重构

**新增方法：**
```typescript
/**
 * 发送 create 事件
 */
private sendCreateEvent(
  handler: HandlerInstance,
  subSeq: number,
  type: 'reasoning' | 'content' | 'tool',
  initialData: {
    reasoning?: string;
    content?: string;
    toolname?: string;
    toolargs?: string;
    tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
  }
): void {
  const chunk: StreamChunk = {
    chunkIndex: handler.buffer.chunkIndex + 1,
    eventType: 'create',
    data: {
      subSeq,
      type,
      completed: false,
      ...initialData,
    },
  };
  
  handler.subscribers.forEach(cb => cb(chunk));
  handler.chunkHistory.push(chunk);
  handler.buffer.chunkIndex++;
}

/**
 * 发送 append 事件
 */
private sendAppendEvent(
  handler: HandlerInstance,
  subSeq: number,
  data: {
    reasoning?: string;
    content?: string;
    toolargs?: string;
  }
): void {
  const chunk: StreamChunk = {
    chunkIndex: handler.buffer.chunkIndex + 1,
    eventType: 'append',
    data: {
      subSeq,
      ...data,
    },
  };
  
  handler.subscribers.forEach(cb => cb(chunk));
  handler.chunkHistory.push(chunk);
  handler.buffer.chunkIndex++;
}

/**
 * 发送 update 事件
 */
private sendUpdateEvent(
  handler: HandlerInstance,
  subSeq: number,
  data: {
    completed?: boolean;
    toolrsp?: string;
    tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
  }
): void {
  const chunk: StreamChunk = {
    chunkIndex: handler.buffer.chunkIndex + 1,
    eventType: 'update',
    data: {
      subSeq,
      ...data,
    },
  };
  
  handler.subscribers.forEach(cb => cb(chunk));
  handler.chunkHistory.push(chunk);
  handler.buffer.chunkIndex++;
}
```

### 3.3 handleReasoning 方法改造

**旧实现：**
```typescript
private async handleReasoning(handler: HandlerInstance, reasoningContent: string): Promise<void> {
  // 创建/更新 reasoning section
  // 发送旧格式 chunk：{role: 'assistant', reasoning: reasoningContent}
}
```

**新实现：**
```typescript
private async handleReasoning(handler: HandlerInstance, reasoningContent: string): Promise<void> {
  const { buffer, sessionId, seq, contextPath } = handler;

  if (buffer.currentSectionType !== 'reasoning') {
    // 闭合当前 section
    if (buffer.currentSectionType) {
      await this.closeCurrentSection(handler);
    }
    
    // 创建新的 reasoning section
    const section = await this.messageService.createSection(sessionId, seq, contextPath, {
      type: 'reasoning',
      reasoning: reasoningContent,
      completed: false,
      lastChunkIndex: buffer.chunkIndex,
    });
    
    buffer.currentSectionType = 'reasoning';
    buffer.currentSubSeq = section.subSeq;
    buffer.reasoning = reasoningContent;
    
    // 发送 create 事件
    this.sendCreateEvent(handler, section.subSeq, 'reasoning', {
      reasoning: reasoningContent,
    });
  } else {
    // 更新现有 reasoning
    buffer.reasoning += reasoningContent;
    
    // 更新数据库
    if (buffer.currentSubSeq !== null) {
      await this.messageService.updateSectionContent(sessionId, seq, buffer.currentSubSeq, {
        reasoning: buffer.reasoning,
        lastChunkIndex: buffer.chunkIndex,
      });
    }
    
    // 发送 append 事件
    this.sendAppendEvent(handler, buffer.currentSubSeq, {
      reasoning: reasoningContent,
    });
  }
}
```

### 3.4 handleContent 方法改造

类似 `handleReasoning`，发送 `create`/`append` 事件。

### 3.5 handleToolCall 方法重构（重点）

**旧实现问题：**
- 直接发送 `tool_calls` 数组
- 参数累积和工具执行混在一起
- 没有 `tool_execution_state` 概念

**新实现：**
```typescript
private async handleToolCall(
  handler: HandlerInstance,
  tc: any,
  currentToolCalls: Map<string, ToolCall>
): Promise<void> {
  const { buffer, sessionId, seq, contextPath } = handler;
  const toolKey = `index_${tc.index}`;
  const toolCall = currentToolCalls.get(toolKey);
  if (!toolCall) return;

  const argsStr = toolCall.function.arguments;
  const isArgsComplete = argsStr.trim().endsWith('}') && this.isValidJson(argsStr);
  const pendingTool = buffer.pendingTools.get(toolKey);

  if (buffer.executedTools.has(toolKey)) {
    return;
  }

  if (!pendingTool) {
    // 新的 tool，闭合当前 section
    if (buffer.currentSectionType) {
      await this.closeCurrentSection(handler);
    }

    // 创建 tool section（completed=false, tool_execution_state=wait）
    const section = await this.messageService.createSection(sessionId, seq, contextPath, {
      type: 'tool',
      toolname: toolCall.function.name,
      toolargs: '',  // 初始为空字符串
      toolExecutionState: 'wait',
      completed: false,
      lastChunkIndex: buffer.chunkIndex,
    });

    buffer.currentSectionType = 'tool';
    buffer.currentSubSeq = section.subSeq;
    buffer.pendingTools.set(toolKey, {
      subSeq: section.subSeq,
      toolCallId: toolCall.id || toolKey
    });
    buffer.toolExecutionStates.set(section.subSeq, 'wait');

    // 发送 create 事件
    this.sendCreateEvent(handler, section.subSeq, 'tool', {
      toolname: toolCall.function.name,
      toolargs: '',
      tool_execution_state: 'wait',
    });

    // 发送 append 事件（追加参数）
    if (argsStr) {
      this.sendAppendEvent(handler, section.subSeq, {
        toolargs: argsStr,
      });
    }

    // 如果参数完整，执行工具
    if (isArgsComplete) {
      await this.executeToolAndUpdateSection(handler, toolCall, toolKey);
    }
  } else {
    // 已存在的 tool，更新参数
    buffer.currentSubSeq = pendingTool.subSeq;
    buffer.currentSectionType = 'tool';

    // 更新数据库
    await this.messageService.updateSectionContent(sessionId, seq, pendingTool.subSeq, {
      toolargs: argsStr,
      lastChunkIndex: buffer.chunkIndex,
    });

    // 发送 append 事件
    this.sendAppendEvent(handler, pendingTool.subSeq, {
      toolargs: argsStr,
    });

    // 如果参数完整，执行工具
    if (isArgsComplete) {
      await this.executeToolAndUpdateSection(handler, toolCall, toolKey);
    }
  }
}
```

### 3.6 executeToolAndUpdateSection 方法重构

**关键变更：**
```typescript
private async executeToolAndUpdateSection(
  handler: HandlerInstance,
  toolCall: ToolCall,
  toolKey: string
): Promise<void> {
  const { buffer, sessionId, seq, contextPath } = handler;

  if (buffer.executedTools.has(toolKey)) {
    return;
  }

  buffer.executedTools.add(toolKey);

  const pendingTool = buffer.pendingTools.get(toolKey);
  const toolSubSeq = pendingTool?.subSeq || buffer.currentSubSeq;

  // 从 pendingTools 移除
  buffer.pendingTools.delete(toolKey);

  // 发送 update 事件：tool_execution_state = running
  this.sendUpdateEvent(handler, toolSubSeq, {
    tool_execution_state: 'running',
  });

  // 更新数据库
  await this.messageService.updateSectionContent(sessionId, seq, toolSubSeq, {
    toolExecutionState: 'running',
    lastChunkIndex: buffer.chunkIndex,
  });
  buffer.toolExecutionStates.set(toolSubSeq, 'running');

  // 执行工具
  const context = { sessionId, contextPath, seq };
  const { result } = await this.toolExecutor.executeSingle(
    toolCall,
    context,
    (status) => this.pushToolExecutionStatus(handler, status, toolSubSeq),
  );

  // 发送 update 事件：completed + toolrsp + tool_execution_state
  const newState = result.success ? 'completed' : 'error';
  this.sendUpdateEvent(handler, toolSubSeq, {
    completed: true,
    toolrsp: JSON.stringify(result.success ? result.data : { error: result.error }),
    tool_execution_state: newState,
  });

  // 更新数据库
  await this.messageService.updateSectionContent(sessionId, seq, toolSubSeq, {
    toolrsp: JSON.stringify(result.success ? result.data : { error: result.error }),
    toolExecutionState: newState,
    completed: true,
    lastChunkIndex: buffer.chunkIndex,
  });
  buffer.toolExecutionStates.set(toolSubSeq, newState);

  // 回到启动状态
  buffer.currentSectionType = null;
  buffer.currentSubSeq = null;
}
```

### 3.7 pushToolExecutionStatus 方法改造

**旧实现：**
```typescript
private pushToolExecutionStatus(handler: HandlerInstance, status: ToolExecutionStatus): void {
  const toolExecutionChunk: StreamChunk = {
    chunkIndex: handler.buffer.chunkIndex + 1,
    role: 'assistant',
    tool_execution: status,
  };
  // ...
}
```

**新实现：**
```typescript
private pushToolExecutionStatus(
  handler: HandlerInstance, 
  status: ToolExecutionStatus,
  toolSubSeq: number
): void {
  const { buffer } = handler;

  // 映射 ToolExecutionStatus → tool_execution_state
  const stateMap: Record<string, 'wait' | 'running' | 'error' | 'completed'> = {
    'pending': 'wait',
    'running': 'running',
    'completed': 'completed',
    'error': 'error',
  };

  const newState = stateMap[status.status] || 'wait';

  // 发送 update 事件
  this.sendUpdateEvent(handler, toolSubSeq, {
    tool_execution_state: newState,
  });

  // 更新数据库（可选，因为 executeToolAndUpdateSection 已经更新）
  // ...

  buffer.chunkIndex++;
}
```

---

## 四、SSE 响应格式改造

### 4.1 streaming.controller.ts 改造

**文件：** `dev/service/backend/src/modules/session/streaming.controller.ts`

**旧实现：**
```typescript
@Get('/streaming')
streaming(
  @Param('sessionId') sessionId: string,
  @Query('context_path') contextPath: string,
  @Query('seq') seq: number,
  @Query('chunk_index') chunkIndex: number,
  @Res() res: Response,
) {
  res.setHeader('Content-Type', 'text/event-stream');
  
  const handler = this.aiHandlerService.getHandler(sessionId, contextPath, seq);
  if (!handler) {
    res.write(`data: ${JSON.stringify({ error: 'Handler not found' })}\n\n`);
    res.end();
    return;
  }

  const subscription = (chunk: StreamChunk) => {
    if (chunk.chunkIndex > chunkIndex) {
      res.write(`event: message\n`);
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
  };

  handler.subscribers.add(subscription);
  // ...
}
```

**新实现：**
```typescript
@Get('/streaming')
streaming(
  @Param('sessionId') sessionId: string,
  @Query('context_path') contextPath: string,
  @Query('seq') seq: number,
  @Query('chunk_index') chunkIndex: number,
  @Res() res: Response,
) {
  res.setHeader('Content-Type', 'text/event-stream');
  
  const handler = this.aiHandlerService.getHandler(sessionId, contextPath, seq);
  if (!handler) {
    res.write(`data: ${JSON.stringify({ error: 'Handler not found' })}\n\n`);
    res.end();
    return;
  }

  const subscription = (chunk: StreamChunk) => {
    if (chunk.chunkIndex > chunkIndex) {
      // 根据 eventType 设置 SSE event 类型
      res.write(`event: ${chunk.eventType}\n`);
      res.write(`data: ${JSON.stringify(chunk.data)}\n\n`);
    }
  };

  handler.subscribers.add(subscription);
  // ...
}
```

---

## 五、实施步骤

### 阶段一：数据结构准备（1-2 小时）
1. ✅ 更新 Section Entity，添加 `toolExecutionState` 字段
2. ✅ 执行数据库迁移
3. ✅ 更新 TypeORM Repository 接口

### 阶段二：StreamChunk 接口重构（1 小时）
1. ✅ 定义新的 StreamChunk 接口
2. ✅ 定义事件发送辅助方法（sendCreateEvent/sendAppendEvent/sendUpdateEvent）

### 阶段三：核心处理方法改造（3-4 小时）
1. ✅ 重构 `handleReasoning` 方法
2. ✅ 重构 `handleContent` 方法
3. ✅ 重构 `handleToolCall` 方法（重点）
4. ✅ 重构 `executeToolAndUpdateSection` 方法
5. ✅ 重构 `pushToolExecutionStatus` 方法

### 阶段四：SSE 响应格式改造（1 小时）
1. ✅ 更新 `streaming.controller.ts`
2. ✅ 测试 SSE 事件格式

### 阶段五：测试与验证（2-3 小时）
1. ✅ 单元测试：验证事件发送逻辑
2. ✅ 集成测试：验证完整流程
3. ✅ 前端联调：验证事件解析

---

## 六、兼容性考虑

### 6.1 向后兼容（可选）
如果需要在过渡期支持旧前端，可以：
1. 在 SSE 响应中同时发送新旧格式
2. 通过 Query 参数 `?api_version=v2` 控制

### 6.2 数据迁移
现有数据库中的 `toolargs` 和 `toolrsp` 字段已经是字符串类型（JSON 字符串），无需迁移。

---

## 七、测试用例

### 7.1 Reasoning Section 测试
```typescript
// 期望输出
event: create
data: {"subSeq": 1, "type": "reasoning", "completed": false, "reasoning": ""}

event: append
data: {"subSeq": 1, "reasoning": "让我思考"}

event: append
data: {"subSeq": 1, "reasoning": "一下..."}

event: update
data: {"subSeq": 1, "completed": true}
```

### 7.2 Tool Section 测试
```typescript
// 期望输出
event: create
data: {"subSeq": 2, "type": "tool", "completed": false, "toolname": "get_weather", "toolargs": "", "tool_execution_state": "wait"}

event: append
data: {"subSeq": 2, "toolargs": "{\"city\": \"北京\"}"}

event: update
data: {"subSeq": 2, "tool_execution_state": "running"}

event: update
data: {"subSeq": 2, "completed": true, "toolrsp": "{\"temp\": \"25°C\"}", "tool_execution_state": "completed"}
```

---

## 八、风险评估

| 风险点 | 影响 | 缓解措施 |
|--------|------|----------|
| 前端未同步更新 | 高 | 保持 API 版本控制，新旧格式并存 |
| 数据库迁移失败 | 中 | 提前备份，准备回滚脚本 |
| 工具执行状态不一致 | 中 | 增加日志和监控，快速定位问题 |
| 性能下降（事件数量增加） | 低 | 压测验证，优化批量发送 |

---

## 九、验收标准

1. ✅ SSE 事件格式符合 API 文档
2. ✅ 前端能正确解析 create/append/update 事件
3. ✅ Tool 执行状态正确推送（wait → running → completed/error）
4. ✅ 数据库 section 记录完整
5. ✅ 无内存泄漏，Handler 正常清理
6. ✅ 性能指标：P99 延迟 < 200ms

---

## 十、时间估算

- **开发时间：** 8-12 小时
- **测试时间：** 3-4 小时
- **联调时间：** 2-3 小时
- **总计：** 13-19 小时（约 1.5-2 个工作日）
