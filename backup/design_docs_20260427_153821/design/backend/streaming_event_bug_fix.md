# 流式响应事件 BUG 修复报告

## 🐛 问题描述

流式响应不工作，客户端只收到 `title` 和 `done` 事件，缺少中间的 `create`/`append`/`update` 事件。

## 🔍 问题定位

通过后端日志发现：
```
[sendUpdateEvent] Sent: subSeq=2, completed=true, chunkIndex=276
[SSE] Received chunk #139: eventType=update, data={"subSeq":2,"completed":true}
[SSE] Sending title event (from done)
[SSE] Sending done event
```

**关键发现**：
- ✅ 后端成功发送了 `update` 事件
- ✅ Controller 收到了 `update` 事件
- ❌ **但没有转发给客户端**

## 📋 根本原因

**三个 BUG 共同导致**：

### BUG 1: `writeSection` 未发送 `update` 事件
**位置**：`ai-handler.service.ts` 第 1064-1099 行

**问题**：只更新数据库，**没有发送 SSE 事件**。

**修复**：添加 `sendUpdateEvent` 调用。

---

### BUG 2: `closeCurrentSection` 未发送 `update` 事件
**位置**：`ai-handler.service.ts` 第 842-851 行

**问题**：只更新数据库，**没有发送 SSE 事件**。

**修复**：添加 `sendUpdateEvent` 调用。

---

### BUG 3: Controller 未转发 `create`/`append`/`update` 事件
**位置**：`message.controller.ts` 第 201-237 行

**问题**：Controller 收到了所有 chunk，但**只转发了 `done` 事件**，其他事件都被丢弃了！

**修复**：添加事件转发逻辑：
```typescript
if (chunk.eventType === 'create' || chunk.eventType === 'append' || chunk.eventType === 'update') {
  subscriber.next({
    type: chunk.eventType,
    data: chunk.data,
  } as MessageEvent);
  continue;
}
```

---

## ✅ 修复验证

### 测试结果

```
✓ 检测到 create 事件
✓ 检测到 append 事件
✓ 检测到 update 事件（修复成功！）
✓ update 事件包含 completed: true
✓ 检测到 done 事件
✓ 没有 error 事件
```

---

## 📝 修改的文件

1. ✅ `dev/service/backend/src/modules/session/ai-handler.service.ts`
   - 修复 `writeSection` 方法（添加 update 事件发送）
   - 修复 `closeCurrentSection` 方法（添加 update 事件发送）
   - 修复 `executeToolAndUpdateSection` 方法（修复 subSeq 获取逻辑）

2. ✅ `dev/service/backend/src/modules/session/message.controller.ts`
   - 添加 `create`/`append`/`update` 事件的转发逻辑

---

## 🐛 额外修复：工具执行 subSeq 错误

### 问题

日志显示工具执行状态的 subSeq 搞错了：
```
update: {"subSeq":2,"tool_execution_state":"running"}
update: {"subSeq":0,"tool_execution_state":"wait"}  ← 应该是 2，却是 0
update: {"subSeq":0,"tool_execution_state":"running"}
update: {"subSeq":0,"tool_execution_state":"completed"}
```

### 原因

`executeToolAndUpdateSection` 方法中，代码顺序错误：
```typescript
// 错误：先删除了 pendingTool
buffer.pendingTools.delete(toolKey);  // 第 758 行

// 然后还要从 pendingTools 获取 subSeq
const pendingTool = buffer.pendingTools.get(toolKey);  // 第 754 行
const toolSubSeq = pendingTool?.subSeq || buffer.currentSubSeq;  // 得到 0 或其他错误值
```

### 修复

调整顺序，先获取 subSeq，再删除：
```typescript
// 正确：先获取 subSeq
const pendingTool = buffer.pendingTools.get(toolKey);
const toolSubSeq = pendingTool?.subSeq;

if (toolSubSeq === null || toolSubSeq === undefined) {
  this.logger.error(`Cannot find tool section for ${toolKey}`);
  return;
}

// 再删除
buffer.pendingTools.delete(toolKey);
```

同时修复了重复的 `if (toolSubSeq !== null)` 判断。

---

## 🎯 符合的设计规范

修复后的实现完全符合 `design/backend/message_state.md` 和 `design/backend/api.md` 的设计。

---

## 📅 修复日期

2026-03-12
