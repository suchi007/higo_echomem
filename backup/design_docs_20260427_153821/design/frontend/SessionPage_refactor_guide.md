# SessionPage.tsx 重构指南

## 🎯 目标

将 `SessionPage.tsx` 中的流式处理逻辑从旧的 `onContent`/`onReasoning`/`onToolCall` 格式迁移到新的 `onCreate`/`onAppend`/`onUpdate` 格式。

## 📝 当前状态

- ✅ 已导入新的类型：`CreateEvent`, `AppendEvent`, `UpdateEvent`
- ✅ `messageService.ts` 已支持新的 SSE 事件格式
- ✅ `message.ts` 已支持 Section 数据模型
- ⏳ `SessionPage.tsx` 的 `startStreaming` 函数待重构

## 🔧 重构步骤

### 步骤 1: 删除不再需要的变量和 ref

在 `startStreaming` 函数中（约 205-220 行），删除：

```typescript
// ❌ 删除这些旧变量
let accumulatedContent = ''
let accumulatedReasoning = ''
let hasReceivedContent = false

// ❌ 删除这些 ref 的重置
accumulatedContentRef.current = ''
accumulatedReasoningRef.current = ''
```

### 步骤 2: 添加 sectionsMap

在 `startStreaming` 函数开始处添加：

```typescript
// ✅ 使用 Map 追踪每个 section 的 subSeq
const sectionsMap = new Map<number, {
  type: 'reasoning' | 'content' | 'tool',
  fragmentIndex: number
}>()
```

### 步骤 3: 替换回调函数

将 `streamMessages` 的回调从旧格式替换为新格式：

#### 旧格式（删除）
```typescript
{
  onContent: (content) => { ... },
  onReasoning: (reasoning) => { ... },
  onToolCall: (toolCall) => { ... },
  onToolExecution: (execution) => { ... },
  onTitle: (title) => { ... },
  onDone: () => { ... },
  onError: (err) => { ... },
}
```

#### 新格式（添加）
```typescript
{
  onCreate: (event: CreateEvent) => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    
    console.log('[SSE] create:', event)
    
    setMessages((prev) => {
      const newMessages = [...prev]
      const lastMsg = newMessages.find(m => m.role === 'assistant' && m.isStreaming)
      if (!lastMsg) return prev
      
      if (event.type === 'reasoning') {
        const fragmentIndex = lastMsg.fragments.length
        lastMsg.fragments.push({ 
          type: 'reasoning', 
          content: event.reasoning || '',
          completed: event.completed,
        })
        sectionsMap.set(event.subSeq, { type: 'reasoning', fragmentIndex })
        lastMsg.isStreaming = true
        
        // 自动展开 reasoning
        setExpandedReasoning((prev) => {
          if (!prev.has(lastMsg.id)) {
            return new Set([...prev, lastMsg.id])
          }
          return prev
        })
        
      } else if (event.type === 'tool') {
        const tool: ToolExecution = {
          subSeq: event.subSeq,
          name: event.toolname || '',
          status: event.tool_execution_state === 'completed' ? 'success' :
                  event.tool_execution_state === 'error' ? 'error' :
                  event.tool_execution_state === 'running' ? 'running' : 'wait',
          parameters: event.toolargs ? JSON.parse(event.toolargs) : undefined,
          timestamp: Date.now(),
        }
        
        const fragmentIndex = lastMsg.fragments.length
        lastMsg.fragments.push({ type: 'tool', tool })
        sectionsMap.set(event.subSeq, { type: 'tool', fragmentIndex })
        lastMsg.isStreaming = true
        
      } else if (event.type === 'content') {
        const fragmentIndex = lastMsg.fragments.length
        lastMsg.fragments.push({ 
          type: 'content', 
          content: event.content || '',
          completed: event.completed,
        })
        sectionsMap.set(event.subSeq, { type: 'content', fragmentIndex })
        lastMsg.isStreaming = true
      }
      
      return newMessages
    })
  },
  
  onAppend: (event: AppendEvent) => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    
    console.log('[SSE] append:', event)
    
    setMessages((prev) => {
      const newMessages = [...prev]
      const lastMsg = newMessages.find(m => m.role === 'assistant' && m.isStreaming)
      if (!lastMsg) return prev
      
      const sectionInfo = sectionsMap.get(event.subSeq)
      if (!sectionInfo) return prev
      
      const fragment = lastMsg.fragments[sectionInfo.fragmentIndex]
      if (!fragment) return prev
      
      if (fragment.type === 'reasoning' && event.reasoning !== undefined) {
        lastMsg.fragments[sectionInfo.fragmentIndex] = { 
          ...fragment, 
          content: fragment.content + event.reasoning 
        }
      } else if (fragment.type === 'content' && event.content !== undefined) {
        lastMsg.fragments[sectionInfo.fragmentIndex] = { 
          ...fragment, 
          content: fragment.content + event.content 
        }
      } else if (fragment.type === 'tool' && event.toolargs !== undefined) {
        const updatedTool = { 
          ...fragment.tool, 
          parameters: JSON.parse(event.toolargs) 
        }
        lastMsg.fragments[sectionInfo.fragmentIndex] = { type: 'tool', tool: updatedTool }
      }
      
      return newMessages
    })
  },
  
  onUpdate: (event: UpdateEvent) => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    
    console.log('[SSE] update:', event)
    
    setMessages((prev) => {
      const newMessages = [...prev]
      const lastMsg = newMessages.find(m => m.role === 'assistant' && m.isStreaming)
      if (!lastMsg) return prev
      
      const sectionInfo = sectionsMap.get(event.subSeq)
      if (!sectionInfo) return prev
      
      const fragment = lastMsg.fragments[sectionInfo.fragmentIndex]
      if (!fragment) return prev
      
      if ((fragment.type === 'reasoning' || fragment.type === 'content') && event.completed !== undefined) {
        lastMsg.fragments[sectionInfo.fragmentIndex] = { ...fragment, completed: event.completed }
        
        // content completed 时收起 reasoning
        if (fragment.type === 'content' && event.completed) {
          setExpandedReasoning((prev) => {
            const next = new Set(prev)
            next.delete(lastMsg.id)
            return next
          })
        }
        
      } else if (fragment.type === 'tool') {
        const updatedTool = { ...fragment.tool }
        
        if (event.tool_execution_state) {
          updatedTool.status = event.tool_execution_state === 'completed' ? 'success' :
                               event.tool_execution_state === 'error' ? 'error' :
                               event.tool_execution_state === 'running' ? 'running' : 'wait'
        }
        
        if (event.toolrsp) {
          updatedTool.result = JSON.parse(event.toolrsp)
          updatedTool.status = 'success'
        }
        
        lastMsg.fragments[sectionInfo.fragmentIndex] = { type: 'tool', tool: updatedTool }
      }
      
      return newMessages
    })
  },
  
  onTitle: (title) => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    console.log('会话标题已更新:', title)
    window.dispatchEvent(new CustomEvent('session:titleUpdated', {
      detail: { sessionId: streamingSessionId, title }
    }))
  },
  
  onDone: () => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    
    setMessages((prev) => {
      const newMessages = [...prev]
      const lastMsg = newMessages.find(m => m.role === 'assistant' && m.isStreaming)
      if (lastMsg) {
        lastMsg.isStreaming = false
      }
      return newMessages
    })
    
    streamingMessageIdRef.current = null
    setStreamingSeq(null)
    setLoading(false)
  },
  
  onError: (err) => {
    if (streamingSessionId !== currentSessionIdRef.current) return
    console.error('流式响应错误:', err)
    
    streamingMessageIdRef.current = null
    setStreamingSeq(null)
    setError({ message: '接收消息失败', detail: err.message || String(err) })
    setLoading(false)
  },
}
```

### 步骤 4: 清理不再使用的 ref

在组件顶部，删除以下 ref（如果不再其他地方使用）：

```typescript
// ❌ 可以删除
const accumulatedContentRef = useRef<string>('')
const accumulatedReasoningRef = useRef<string>('')
const accumulatedToolsRef = useRef<Map<string, ToolExecution>>(new Map())
```

**注意**: 先检查这些 ref 是否在其他地方使用（如 `onError` 回调中的恢复逻辑）。

### 步骤 5: 简化 onError 处理

由于不再需要累积内容，`onError` 可以简化：

```typescript
onError: (err) => {
  if (streamingSessionId !== currentSessionIdRef.current) return
  console.error('流式响应错误:', err)
  
  streamingMessageIdRef.current = null
  setStreamingSeq(null)
  setError({ message: '接收消息失败', detail: err.message || String(err) })
  setLoading(false)
}
```

## ✅ 验证清单

重构完成后，验证以下功能：

- [ ] 简单对话：reasoning → content
- [ ] 工具调用：reasoning → tool → content
- [ ] 工具状态变化：wait → running → completed
- [ ] reasoning 自动展开
- [ ] content 出现时 reasoning 自动收起
- [ ] 工具参数累积显示
- [ ] 工具执行结果展示
- [ ] 错误处理正常

## 📊 事件流示例

### 简单对话
```
create(subSeq:1, type:'reasoning')
append(subSeq:1, reasoning:'让我')
append(subSeq:1, reasoning:'思考')
update(subSeq:1, completed:true)
create(subSeq:2, type:'content')
append(subSeq:2, content:'这是')
append(subSeq:2, content:'答案')
update(subSeq:2, completed:true)
done
```

### 工具调用
```
create(subSeq:1, type:'reasoning')
append(subSeq:1, reasoning:'需要调用工具')
update(subSeq:1, completed:true)
create(subSeq:2, type:'tool', toolname:'get_weather', tool_execution_state:'wait')
append(subSeq:2, toolargs:'{"city":"北京"}')
update(subSeq:2, tool_execution_state:'running')
update(subSeq:2, tool_execution_state:'completed', toolrsp:'{...}')
create(subSeq:3, type:'content')
append(subSeq:3, content:'北京今天...')
update(subSeq:3, completed:true)
done
```

## 🎉 完成

重构完成后，SessionPage.tsx 将完全对齐 `design/backend/api.md` 的 SSE 事件格式，支持更细粒度的 section 级别更新和工具状态展示。
