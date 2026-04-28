# 聚焦能力临时设计文档（评审稿）

## 1. 目标

新增一套“聚焦”能力，让模型可以显式表达当前应关注的资源，并在 UI 中形成统一入口。

覆盖目标：

1. 新增聚焦工具，模型调用后可写入当前对话消息的聚焦信息。
2. 右边栏新增“聚焦”Tab，展示当前聚焦资源。
3. 流式过程中首次完整解析聚焦地址时，自动切换到“聚焦”Tab。
4. 历史加载时，若最后一条消息有聚焦信息，自动切换并展示。
5. 每条消息尾部增加操作栏：复制、聚焦（有聚焦信息时显示）。
6. 聚焦 Tab 预览能力复用现有超链接预览渲染逻辑。

---

## 2. 非目标

1. 不重构现有工具流协议（create/append/update）。
2. 不替换现有外链安全弹窗策略。
3. 不在首期支持多资源聚焦（单消息仅维护一个 focus）。

---

## 3. 术语与数据模型

### 3.1 Focus 结构

```ts
type FocusResourceType = 'ssh_file' | 'mapped_app' | 'url'

interface MessageFocus {
  version: 1
  type: FocusResourceType
  uri: string
  title?: string
  note?: string
  createdAt: string
}
```

约束：

1. `uri` 必填，最大 2048。
2. `type='mapped_app'` 时，`uri` 必须是 `http/https`。
3. `type='ssh_file'` 时，`uri` 必须可被现有 `parseSSHFileTarget` 识别。

### 3.2 Message 字段扩展

在 `messages` 表新增字段（与 `target` 同层）：

1. `focus`：`TEXT NULL`，保存 `MessageFocus` 的 JSON 字符串。

对应实体与接口：

1. 后端 `Message` 实体增加 `focus?: string`。
2. 后端 `MessageResponse` 增加 `focus?: string`。
3. 前端 `api/types.ts` 的 `Message` 增加 `focus?: string`。
4. 前端 `DisplayMessage` 增加 `focus?: MessageFocus`。

说明：

1. `focus` 归属消息级别，不挂在 `sections`，满足“当前 context_path 中当前对话 message 聚焦字段”。
2. `focus` 与现有 `target` 并存，不复用 `target` 字段。

---

## 4. 新增工具设计

### 4.1 工具定义

工具名建议：`focus_update`

```ts
{
   name: 'focus_update',
  group: 'memory_state',
  parameters: {
    purpose: string,
    type: 'ssh_file' | 'mapped_app' | 'url',
    uri: string,
    title?: string,
    note?: string,
      effectiveAtSeq?: number
  }
}
```

### 4.2 执行语义

1. 默认更新当前 `sessionId + contextPath` 的最新消息（`effectiveAtSeq` 未传时）。
2. 生效范围固定为当前 `contextPath`，不再通过参数暴露 `scope`。
3. 将 `MessageFocus` 序列化后写入 `messages.focus`。
4. 工具结果返回：`success/contextPath/effectiveAtSeq/focus`。

说明：

1. `focus_update` 只作用于当前 `contextPath`。
2. 首期不支持跨 context_path 修改 focus。

---

## 5. 前端状态与事件流

## 5.1 右侧 Tab 扩展

扩展 `RightPanelTab`：

1. 从 `'user' | 'files' | 'terminal' | 'mapping'`
2. 扩展为 `'user' | 'files' | 'terminal' | 'mapping' | 'focus'`

在右边栏新增 `FocusPanel`。

### 5.2 Focus 会话态

在 `SessionPage` 维护：

1. `currentFocusRef`：当前会话当前 context 的“已选聚焦资源”。
2. `lastAppliedFocusKeyRef`：记录最近一次已应用到右栏的 focus 版本键，用于去重重复事件。

在 `HomePage` 监听并处理事件：

1. `session:focusDetected`：来自流式解析，触发右栏切到 `focus`。
2. `session:focusLoaded`：来自历史加载，若最后消息有 focus 则切换。
3. `session:focusSelect`：来自消息尾部按钮点击，切换并展示对应 focus。

建议复用现有 window event 模式，避免跨层 prop drilling。

---

## 6. 自动切换触发规则

### 6.1 流式“聚焦变更”判定

触发点放在 `useSessionStreamSections` 的 tool 处理流程：

1. tool 名为 `focus_update`。
2. 当前时刻可以解析出有效 focus（优先 tool args，兜底 tool result）。
3. 解析结果中存在有效 `uri`。
4. 与该消息当前已持有的 `focus` 不同。

满足后：

1. 组装 `MessageFocus`（优先取 tool args；兜底 tool result）。
2. 更新当前消息的 `focus`。
3. 发出 `session:focusDetected` 事件，右栏切 `focus` Tab。

说明：

1. 不要求“首次完整解析”才触发。
2. 只要模型再次调用 `focus_update` 并把聚焦地址改成新值，UI 就应再次响应并切到新的 focus。
3. 若 tool 流中重复发送同一 focus 值，前端应基于 `type + uri + title + note` 的稳定键去重，避免同一值重复切换。

### 6.2 历史加载自动切换

在 `useSessionHistory.loadHistory` 完成后：

1. 读取最后一条消息（当前 context）。
2. 若 `focus` 存在，发出 `session:focusLoaded`。
3. `HomePage` 收到后将右栏切换到 `focus`，并更新 `FocusPanel` 数据。

---

## 7. 消息尾部工具栏

### 7.1 展示规则

每条消息底部新增左对齐工具栏：

1. `复制`：始终显示。
2. `聚焦`：仅当该消息存在 `focus` 时显示。

### 7.2 交互规则

1. `复制`：复制“当前消息正文 Markdown”。
2. `聚焦`：发出 `session:focusSelect`，右栏切到 `focus` Tab 并展示该消息 focus。

正文提取规则：

1. user 消息：取唯一 content fragment。
2. assistant 消息：按 fragment 顺序拼接所有 `content` 片段，保留原始换行。
3. 不复制 reasoning/tool 内容。

---

## 8. 聚焦 Tab 展示与预览复用

### 8.1 面板布局

`FocusPanel` 内容：

1. 顶部主信息：资源标题（若无则显示类型）。
2. 次要信息：地址文本（低强调样式，支持复制/点击）。
3. 主体区域：资源预览。

### 8.2 预览复用方案

要求“预览方式对齐点击超链接预览框内容，代码复用”。

实现建议：

1. 从 `FilePreviewDialog` 抽取纯渲染组件：`LinkPreviewBody`。
2. 输入统一为 `PreviewRenderModel`（mode/engine/text/objectUrl/iframeUrl/reason）。
3. `FilePreviewDialog` 与 `FocusPanel` 共用 `LinkPreviewBody`。
4. 链接解析与资源加载复用 link-handler 的分类和预览决策逻辑。

V1 行为：

1. `mapped_app/url`：走 `web iframe` 预览。
2. `ssh_file`：沿用现有文件预览策略（文本/markdown/html/image/pdf/download-only）。

---

## 9. 后端改动点

1. 新增工具：`focus_update`（builtin tool）。
2. `MessageService` 新增：
   - `updateMessageFocus(sessionId, contextPath, seq, focusJson)`
   - `getLatestFocusSnapshot(sessionId, contextPath, upToSeq?)`（可选）
3. `messages` 表迁移新增 `focus` 字段。
4. `MessageResponse` 补充 `focus` 字段透传。

### 9.1 工具统一环境信息机制

除本次 `focus_update` 外，建议补一个统一的“工具运行环境信息”机制，让工具总能明确知道自己所处的执行位置。

现状：

1. `ToolContext` 已提供 `sessionId`、`contextPath`、`seq`、`data`。
2. 当前多数工具已经依赖 `sessionId/contextPath/seq`。
3. `messageId` 还没有进入统一工具上下文，需要服务层二次查询。

设计建议：

1. 将 `(sessionId, contextPath, seq)` 定义为工具的最小统一执行定位键。
2. 若工具需要 `messageId`，由运行时在调用前统一注入，避免每个工具自己查库。
3. 后续可在 `ToolContext` 上增加只读运行环境对象，例如：

```ts
interface ToolRuntimeEnvironment {
   sessionId: string
   contextPath: string
   seq: number
   messageId?: string
   userId?: string
}
```

4. 该环境对象由 tool executor/runtime 统一构造，所有 builtin tool 共享。
5. 本次 `focus_update` 首期不依赖 `messageId`，仅依赖现有 `sessionId/contextPath/seq` 即可落地。

---

## 10. 前端改动点

1. 类型层：
   - `api/types.ts` `Message.focus`
   - `types/message.ts` `DisplayMessage.focus`
   - `types/index.ts` `RightPanelTab` 增加 `focus`
2. 右栏：
   - `RightSidebar` 新增 focus tab 与 `FocusPanel`
3. 会话页：
   - 流式 tool 每次 focus 变更触发自动切换
   - 历史加载最后消息 focus 自动切换
4. 消息列表：
   - 每条消息底部工具栏（复制/聚焦）
5. 预览复用：
   - 抽离共享预览 body 组件

---

## 11. 兼容与回退

1. 旧消息无 `focus` 时，不影响现有展示。
2. 工具未调用 `focus_update` 时，不触发新行为。
3. 聚焦预览失败时，展示地址与“新页面打开”兜底。

---

## 12. 测试要点

1. 工具侧：
   - 参数校验、默认 `effectiveAtSeq`、写入 `messages.focus`。
   - 仅作用于当前 `contextPath`。
2. 流式侧：
   - 同一 focus 值不会重复触发切换。
   - 同一 tool 多次更新为不同 focus 值时，每次都触发切换。
   - args 未完整但已能稳定解析出新 focus 时即可触发。
3. 历史侧：
   - 加载后最后消息有 focus 自动切 tab。
4. UI 侧：
   - 消息尾部复制内容正确。
   - 有/无 focus 时按钮显隐正确。
   - FocusPanel 与超链接预览渲染一致。

---

## 13. 分阶段实施建议

Phase 1（后端与数据）：

1. DB 字段与接口透传。
2. `focus_update` 工具可用。
3. 复用现有 `ToolContext.sessionId/contextPath/seq` 完成消息定位。

Phase 2（前端状态与 tab）：

1. focus tab 与自动切换事件打通。
2. 历史恢复打通。

Phase 3（交互完善）：

1. 消息尾部工具栏。
2. 预览组件抽取与复用。