# SessionPage 内聚性合并重构设计（临时）

## 1. 背景与问题

当前 `SessionPage.tsx` 同时承担以下职责：

1. 页面编排（会话切换、空态、整体布局）
2. 消息主流状态机（历史加载、发送、SSE create/append/update/done）
3. 工具独立流状态机（tool-streaming 订阅、状态更新）
4. 交互式终端协议（输入批处理、resize、停止）
5. 上传交互协议（检测 upload 工具、文件选择、上传提交）
6. 滚动磁吸与按钮显示策略
7. 细粒度展示控制（折叠信号、最后消息状态、继续提示）

结果：

1. 文件过大，改动风险高。
2. 状态跨域耦合严重，副作用顺序难以推理。
3. 与周边组件边界不清晰，维护成本高。

---

## 2. 目标

### 2.1 核心目标

1. 以“内聚域”为单位重组代码，而不是纯粹按行数拆文件。
2. 让 `SessionPage` 回归为页面编排器。
3. 将消息流、终端交互、上传交互分别下沉到高内聚单元。
4. 保持现有用户行为不变（功能等价）。

### 2.2 非目标

1. 不改动后端接口协议。
2. 不改动现有数据模型字段。
3. 不在本次重构中引入新状态管理库。

---

## 3. 设计原则

1. 状态就近：状态与主要消费者处于同一模块。
2. 协议集中：SSE/tool-streaming/input-resize 处理逻辑单点收口。
3. 页面瘦身：页面只负责组合子能力，不负责协议细节。
4. 分阶段可回滚：每个阶段可单独构建、验证、回退。

---

## 4. 目标架构（与周边组件合并）

### 4.1 消息域（chat）

新增：

1. `dev/service/frontend/src/components/chat/hooks/useSessionMessageStream.ts`
2. `dev/service/frontend/src/components/chat/SessionMessageList.tsx`

职责：

1. `useSessionMessageStream` 统一承载：
   1. `loadHistory`
   2. `loadOlderMessages`
   3. `sendMessage`
   4. `startStreaming`
   5. `handleStop`
2. `SessionMessageList` 承载消息列表展示与继续提示、加载更多入口、底部锚点逻辑。

与周边组件合并点：

1. 继续复用 `MessageFragments` 与 `AssistantMessageBlock`。
2. 将 `foldSignals` 下沉为消息域内部状态，页面不再直接管理。

### 4.2 终端交互域（common + chat）

新增：

1. `dev/service/frontend/src/components/common/hooks/useTerminalInputQueue.ts`
2. `dev/service/frontend/src/components/common/TerminalInteractionPanel.tsx`

职责：

1. `useTerminalInputQueue` 统一处理输入批处理、flush、resize 节流。
2. `TerminalInteractionPanel` 合并终端标题栏、停止按钮、`XTermTerminal`、输入与 resize 回调。

与周边组件合并点：

1. 保留 `XTermTerminal` 作为纯终端渲染组件。
2. 将页面中的 terminal 相关 ref 与 timer 下沉。

### 4.3 上传交互域（chat）

新增：

1. `dev/service/frontend/src/components/chat/hooks/useUploadToolInteraction.ts`
2. `dev/service/frontend/src/components/chat/UploadToolInteractionPanel.tsx`

职责：

1. upload 工具识别、交互状态维护。
2. 文件选择、上传进度、确认/取消、结果回传 `sendToolInput`。

与周边组件合并点：

1. 页面仅接收 `uploadPanelProps`，不管理上传协议细节。

### 4.4 API 上下文域（api/services）

新增：

1. `dev/service/frontend/src/api/services/clientContext.ts`

职责：

1. 提供 `collectClientContext`（时区/语言/时间/可选位置）
2. 页面不直接依赖浏览器权限 API 细节。

---

## 5. 阶段实施计划

### Phase 1：消息流内聚化（最优先）

改动：

1. 提取 `useSessionMessageStream`。
2. 保留原 UI 渲染位置不变，仅替换消息/流式逻辑来源。

验收：

1. 首次加载、向旧翻页、发送消息行为一致。
2. SSE create/append/update/done 全流程一致。
3. 停止响应行为一致。

### Phase 2：终端交互内聚化

改动：

1. 引入 `TerminalInteractionPanel` + `useTerminalInputQueue`。
2. 页面移除 terminal input queue / resize timer / send chain 相关 ref。

验收：

1. `ssh_execute` 交互输入无重复发送。
2. resize 与输出流行为一致。
3. 停止按钮行为一致。

### Phase 3：上传交互内聚化

改动：

1. 引入 `useUploadToolInteraction` + `UploadToolInteractionPanel`。
2. 页面移除 upload 检测/选择/上传提交细节。

验收：

1. 上传请求识别正确。
2. 上传进度展示与取消行为一致。
3. 上传结果回传工具输入行为一致。

### Phase 4：滚动与页面编排收敛

改动：

1. 将滚动磁吸逻辑集中到 `SessionMessageList`。
2. 页面仅保留：
   1. 顶层错误提示
   2. 左右区域组合
   3. 输入栏

验收：

1. 悬浮“回到底部”按钮行为一致。
2. 首次加载自动贴底、prepend 保持阅读位行为一致。

---

## 6. 接口草案（前端内部）

### 6.1 useSessionMessageStream

建议返回：

1. `messages`
2. `paginationState`
3. `streamingSeq`
4. `loading`
5. `error`
6. `loadHistory`
7. `loadOlderMessages`
8. `sendMessage`
9. `stopCurrentStreaming`
10. `messageDomainSignals`（如 fold/lastAssistantId 等）

### 6.2 TerminalInteractionPanel

建议 props：

1. `visible`
2. `toolName`
3. `snapshotOutput`
4. `streamEvent`
5. `onInput`
6. `onResize`
7. `onStop`
8. `stopping`

### 6.3 UploadToolInteractionPanel

建议 props：

1. `visible`
2. `args`
3. `sshEnvName`
4. `selectedFiles`
5. `uploading`
6. `uploadProgress`
7. `onSelectFiles`
8. `onConfirm`
9. `onCancel`

---

## 7. 兼容与风险

### 7.1 主要风险

1. SSE 回调闭包引用旧状态造成错乱。
2. 会话切换时清理时序不一致导致脏状态残留。
3. 终端输入队列下沉后节流参数变化引发输入延迟差异。

### 7.2 风险控制

1. 每 phase 后执行一次前端 build 与手工回归。
2. 每 phase 单独提交，便于定位回归。
3. 对关键行为增加最小集日志（开发态）。

---

## 8. 验证清单

1. 新会话发送普通消息，SSE 正常闭合。
2. 工具调用后 purpose/状态显示正常。
3. `ssh_execute` 可交互输入、可 resize、可停止。
4. upload 工具请求可完成上传与取消。
5. 会话切换时无旧会话流残留。
6. 向上翻页后阅读位置稳定。

---

## 9. 提交策略

1. `refactor(frontend): extract session message stream hook`
2. `refactor(frontend): add terminal interaction panel`
3. `refactor(frontend): extract upload interaction domain`
4. `refactor(frontend): slim session page composition`

要求：

1. 每次提交都可构建通过。
2. 每次提交都保持功能等价。
