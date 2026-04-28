# 流式响应事件发送修复

## 📋 问题描述

流式响应不工作，直接返回 `title` 和 `done` 事件，缺少中间的 `create`/`append`/`update` 事件。

## 🔍 根本原因

### 问题 1：`closeCurrentSection` 未发送 `update` 事件

**位置**：`ai-handler.service.ts` 第 842-851 行

**问题代码**：
```typescript
private async closeCurrentSection(handler: HandlerInstance): Promise<void> {
  const { sessionId, seq, buffer } = handler;
  
  if (!buffer.currentSectionType) return;

  // 关闭所有未闭合的 section
  await this.messageService.closeAllUncompletedSections(sessionId, seq, buffer.chunkIndex);
  
  buffer.currentSectionType = null;
}
```

**问题**：闭合 section 时只更新了数据库，**没有发送 `update: {completed: true}` 事件**。

**影响**：
- 前端无法知道 section 已完成
- 状态转换不符合 `message_state.md` 的设计
- 缺少 `completed=true` 标记，前端无法正确渲染

---

### 问题 2：`processSingleTurn` 中冗余的 chunk 发送

**位置**：`ai-handler.service.ts` 第 481-503 行（已删除）

**问题代码**：
```typescript
// 注意：这里仍然发送旧格式的 chunk，用于兼容性
// TODO: 需要重构为新的事件格式
const streamChunk: any = {
  chunkIndex: buffer.chunkIndex,
  eventType: 'append',
  data: {
    content: delta.content || undefined,
    reasoning: deltaAny.reasoning_content,
  },
};

// 如果有 tool_calls，单独处理
if (delta.tool_calls) {
  // TODO: 需要在 handleToolCall 中处理
}
handler.subscribers.forEach(cb => cb(streamChunk));
handler.chunkHistory.push(streamChunk);
```

**问题**：
1. **旧格式**：缺少 `subSeq` 字段，前端无法追踪
2. **重复发送**：`handleReasoning`/`handleContent`/`handleToolCall` 已经发送了正确的事件
3. **格式不一致**：与新的 `create`/`append`/`update` 事件格式不兼容

**影响**：
- 前端收到重复的 chunk
- 事件格式混乱，新旧格式混用
- 缺少 `subSeq`，无法对应到具体的 section

---

## ✅ 修复方案

### 修复 1：在 `closeCurrentSection` 中添加 `update` 事件

**修改后的代码**：
```typescript
private async closeCurrentSection(handler: HandlerInstance): Promise<void> {
  const { sessionId, seq, buffer } = handler;
  
  if (!buffer.currentSectionType) return;
  if (buffer.currentSubSeq === null) return;
  
  // 发送 update 事件：completed=true
  this.sendUpdateEvent(handler, buffer.currentSubSeq, {
    completed: true,
  });
  
  // 关闭所有未闭合的 section
  await this.messageService.closeAllUncompletedSections(sessionId, seq, buffer.chunkIndex);
  
  buffer.currentSectionType = null;
  buffer.currentSubSeq = null;
}
```

**修改点**：
- ✅ 添加 `sendUpdateEvent` 调用，发送 `completed: true`
- ✅ 添加 `buffer.currentSubSeq === null` 检查
- ✅ 闭合后清空 `buffer.currentSubSeq`

---

### 修复 2：删除 `processSingleTurn` 中的冗余 chunk 发送

**修改后的代码**：
```typescript
// 3. 处理 content
if (hasContent) {
  try {
    await this.handleContent(handler, delta.content);
  } catch (error) {
    this.logger.error(`[AI Stream] Error handling content: ${error.message}`);
  }
}

// 注意：不再在此处发送 chunk，由 handleReasoning/handleContent/handleToolCall 负责发送
```

**修改点**：
- ✅ 删除了 20+ 行冗余的 chunk 发送代码
- ✅ 保留注释说明职责分离

---

## 📊 修复后的完整流程

### 场景：思考 → 调用工具 → 给出结论

```
1. 收到 reasoning "让我查一下..."
   → sendCreateEvent(subSeq=1, type='reasoning', reasoning="让我查一下...")

2. 收到 reasoning "需要调用天气 API"
   → sendAppendEvent(subSeq=1, reasoning="需要调用天气 API")

3. 收到 tool_call (get_weather)
   → sendUpdateEvent(subSeq=1, completed:true)  ← 闭合 reasoning ✅ 新增
   → sendCreateEvent(subSeq=2, type='tool', toolname='get_weather', toolargs='', tool_execution_state='wait')

4. 收到 tool_call 参数 {"city": "北京"}
   → sendAppendEvent(subSeq=2, toolargs='{"city": "北京"}')

5. 参数完整，开始执行
   → sendUpdateEvent(subSeq=2, tool_execution_state='running')

6. 工具执行完成
   → sendUpdateEvent(subSeq=2, completed:true, toolrsp='{...}', tool_execution_state='completed')

7. 收到 content "北京今天 25°C"
   → sendCreateEvent(subSeq=3, type='content', content="北京今天 25°C")

8. 收到 content "天气晴朗"
   → sendAppendEvent(subSeq=3, content="天气晴朗")

9. AI 流结束 (done)
   → sendUpdateEvent(subSeq=3, completed:true)  ← 闭合 content ✅ 新增
   → sendTitleEvent(title="天气查询")  ← 仅 seq=1 时
   → sendDoneEvent()
```

---

## 🎯 对照 `message_state.md` 和 `api.md`

### 状态转换事件发送情况

| 状态转换 | message_state.md | api.md 事件要求 | 修复前 | 修复后 |
|---------|-----------------|----------------|--------|--------|
| **启动 → reasoning** | 创建 reasoning(F) | `create: {subSeq, type:'reasoning', completed:false, reasoning}` | ✅ | ✅ |
| **reasoning → reasoning** | 追加内容 | `append: {subSeq, reasoning}` | ✅ | ✅ |
| **reasoning → content** | 闭合 reasoning → 创建 content | ① `update: {subSeq, completed:true}`<br>② `create: {subSeq, type:'content', ...}` | ❌ 缺失 ① | ✅ 已修复 |
| **reasoning → tool** | 闭合 reasoning → 创建 tool(F) | ① `update: {subSeq, completed:true}`<br>② `create: {subSeq, type:'tool', ...}` | ❌ 缺失 ① | ✅ 已修复 |
| **tool 参数累积** | 更新 toolargs | `append: {subSeq, toolargs}` | ✅ | ✅ |
| **tool 开始执行** | wait → running | `update: {subSeq, tool_execution_state:'running'}` | ✅ | ✅ |
| **tool 执行完成** | running → completed | `update: {subSeq, completed:true, toolrsp, tool_execution_state:'completed'}` | ✅ | ✅ |
| **tool → reasoning/content** | 闭合 tool → 创建新 section | 无需额外事件（tool 已完成） | ✅ | ✅ |
| **content → content** | 追加内容 | `append: {subSeq, content}` | ✅ | ✅ |
| **任意 → done** | 闭合当前 section | `update: {subSeq, completed:true}` + `done: {}` | ❌ 缺失 update | ✅ 已修复 |

---

## 🧪 测试建议

### 1. 基础对话测试
```bash
# 发送一条简单消息
curl -X POST http://localhost:31020/api/sessions/{sessionId}/messages \
  -H "Authorization: Bearer {token}" \
  -H "Content-Type: application/json" \
  -d '{
    "context_path": "/",
    "content": "你好，请介绍一下自己"
  }'

# 监听流式响应
curl "http://localhost:31010/api/sessions/{sessionId}/streaming?context_path=%2F&seq=1&chunk_index=1" \
  -H "Authorization: Bearer {token}"
```

**预期事件**：
```
event: create
data: {"subSeq":1,"type":"reasoning","completed":false,"reasoning":"让我想想如何介绍..."}

event: append
data: {"subSeq":1,"reasoning":"我应该简洁地介绍..."}

event: update
data: {"subSeq":1,"completed":true}  ← 新增

event: create
data: {"subSeq":2,"type":"content","completed":false,"content":"你好！我是..."}

event: append
data: {"subSeq":2,"content":"我可以帮助你..."}

event: update
data: {"subSeq":2,"completed":true}  ← 新增

event: title
data: {"title":"自我介绍"}

event: done
data: {}
```

### 2. 工具调用测试
```bash
# 发送需要调用工具的消息
curl -X POST http://localhost:31020/api/sessions/{sessionId}/messages \
  -H "Authorization: Bearer {token}" \
  -H "Content-Type: application/json" \
  -d '{
    "context_path": "/",
    "content": "北京今天天气怎么样？"
  }'
```

**预期事件**：
```
event: create
data: {"subSeq":1,"type":"reasoning","completed":false,"reasoning":"需要查询天气..."}

event: update
data: {"subSeq":1,"completed":true}  ← 新增

event: create
data: {"subSeq":2,"type":"tool","completed":false,"toolname":"get_weather","toolargs":"","tool_execution_state":"wait"}

event: append
data: {"subSeq":2,"toolargs":"{\"city\":\"北京\"}"}

event: update
data: {"subSeq":2,"tool_execution_state":"running"}

event: update
data: {"subSeq":2,"completed":true,"toolrsp":"{...}","tool_execution_state":"completed"}

event: create
data: {"subSeq":3,"type":"content","completed":false,"content":"北京今天 25°C..."}

event: update
data: {"subSeq":3,"completed":true}  ← 新增

event: done
data: {}
```

---

## 📝 相关文件

- `dev/service/backend/src/modules/session/ai-handler.service.ts` - 主要修复文件
- `design/backend/message_state.md` - 状态设计文档
- `design/backend/api.md` - 流式 API 接口定义

---

## ⚠️ 注意事项

1. **已完成消息的 streaming**：controller 中仍然有 `if (targetMessage.status === 'completed')` 的检查，可能导致已完成消息无法回放历史 chunk。这个问题**暂未修复**。

2. **Handler 生命周期**：handler 完成后会在 5 秒后删除。如果用户在此之后请求 streaming，仍然无法获取历史 chunk。建议后续将 chunkHistory 持久化到数据库。

3. **前端兼容性**：前端需要适配新的 `update` 事件，正确处理 `completed=true` 的状态转换。

---

## 📅 修复日期

2026-03-12
