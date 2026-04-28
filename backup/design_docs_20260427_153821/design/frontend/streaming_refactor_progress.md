# 前端流式响应重构进度

## ✅ 已完成

### 1. 后端 API 重构 (100%)
- ✅ Controller 转发 create/append/update 事件
- ✅ writeSection/closeCurrentSection 发送 update 事件
- ✅ 工具执行 subSeq 正确性
- ✅ 工具不重复执行
- ✅ 触发第二轮 AI 调用
- ✅ 工具状态事件顺序修复 (wait→running→completed)

**提交**: `00e138d` - "fix: 流式响应事件发送和工具调用完整修复"

### 2. 前端类型定义重构 (80%)

#### ✅ messageService.ts
- ✅ 新增 `CreateEvent`/`AppendEvent`/`UpdateEvent` 类型
- ✅ 新增 `StreamingOptions` 接口支持 onCreate/onAppend/onUpdate
- ✅ 重构 `streamMessages` 函数解析新 SSE 事件格式
- ✅ 移除旧的 onContent/onReasoning/onToolCall/onToolExecution 回调

**提交**: `6f1b4fd` - "refactor(frontend): 对齐 api.md 的消息接口类型定义"

#### ✅ message.ts
- ✅ 新增 `ToolExecutionState` 类型对应后端 tool_execution_state
- ✅ 新增 `sectionToToolExecution` 转换函数
- ✅ 新增 `sectionsToFragments` 辅助函数
- ✅ 重构 `apiMessageToDisplay` 支持 Section 模型

**提交**: `6f1b4fd`

#### ⏳ SessionPage.tsx (进行中)
- ⏳ 使用 sectionsMap 追踪每个 section 的 subSeq
- ⏳ 实现 onCreate/onAppend/onUpdate 回调
- ⏳ 更新工具调用展示逻辑

## 📋 SSE 事件格式对照

### 旧格式 (已废弃)
```typescript
{
  type: 'message',
  role: 'assistant',
  content: string,
  reasoning?: string,
  tool_calls?: ToolCall[]
}
```

### 新格式 (对齐 api.md)
```typescript
// 1. 创建 section
event: create
data: {
  subSeq: 1,
  type: 'reasoning',
  completed: false,
  reasoning: ''
}

// 2. 追加内容
event: append
data: {
  subSeq: 1,
  reasoning: '让我思考一下...'
}

// 3. 更新状态
event: update
data: {
  subSeq: 1,
  completed: true
}

// 4. 工具调用
event: create
data: {
  subSeq: 2,
  type: 'tool',
  completed: false,
  toolname: 'get_weather',
  toolargs: '',
  tool_execution_state: 'wait'
}

event: append
data: {
  subSeq: 2,
  toolargs: '{"city": "北京"}'
}

event: update
data: {
  subSeq: 2,
  tool_execution_state: 'running'
}

event: update
data: {
  subSeq: 2,
  completed: true,
  toolrsp: '{...}',
  tool_execution_state: 'completed'
}
```

## 🔧 SessionPage.tsx 重构方案

### 核心思路
使用 `sectionsMap` 追踪每个 section 的 subSeq 和 fragmentIndex 映射：

```typescript
const sectionsMap = new Map<number, {
  type: 'reasoning' | 'content' | 'tool',
  fragmentIndex: number
}>()
```

### onCreate 处理
```typescript
onCreate: (event) => {
  if (event.type === 'reasoning') {
    const fragmentIndex = lastMsg.fragments.length
    lastMsg.fragments.push({ 
      type: 'reasoning', 
      content: event.reasoning || '',
      completed: event.completed,
    })
    sectionsMap.set(event.subSeq, { type: 'reasoning', fragmentIndex })
    
    // 自动展开 reasoning
    setExpandedReasoning(prev => new Set([...prev, lastMsg.id]))
  }
  // ... tool 和 content 类似
}
```

### onAppend 处理
```typescript
onAppend: (event) => {
  const sectionInfo = sectionsMap.get(event.subSeq)
  if (!sectionInfo) return
  
  const fragment = lastMsg.fragments[sectionInfo.fragmentIndex]
  if (fragment.type === 'reasoning' && event.reasoning) {
    fragment.content += event.reasoning
  }
  // ...
}
```

### onUpdate 处理
```typescript
onUpdate: (event) => {
  const sectionInfo = sectionsMap.get(event.subSeq)
  if (!sectionInfo) return
  
  const fragment = lastMsg.fragments[sectionInfo.fragmentIndex]
  if (event.completed !== undefined) {
    fragment.completed = event.completed
    
    // content completed 时收起 reasoning
    if (fragment.type === 'content' && event.completed) {
      setExpandedReasoning(prev => {
        const next = new Set(prev)
        next.delete(lastMsg.id)
        return next
      })
    }
  }
  // ...
}
```

## 📝 后续工作

### 1. 完成 SessionPage.tsx 重构
- [ ] 替换旧的 onContent/onReasoning 回调
- [ ] 实现 sectionsMap 追踪机制
- [ ] 测试 create/append/update 事件流

### 2. 测试验证
- [ ] 简单对话（reasoning → content）
- [ ] 工具调用（reasoning → tool → content）
- [ ] 工具状态变化（wait → running → completed）
- [ ] reasoning 展开/收起逻辑

### 3. 清理旧代码
- [ ] 移除 accumulatedContentRef/accumulatedReasoningRef
- [ ] 移除 accumulatedToolsRef
- [ ] 简化流式处理逻辑

## 🎯 目标

实现完全对齐 `design/backend/api.md` 的流式响应处理，支持：
- ✅ Section 级别的细粒度更新
- ✅ 工具执行状态实时展示
- ✅ reasoning 自动展开/收起
- ✅ 多轮工具调用支持
