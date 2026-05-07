# 全工具并发执行临时设计（含前端多交互面板）

## 1. 背景与目标

当前并发是特例：仅 `sub_agent` 可并发，其他工具仍串行。随着并发范围扩展到所有工具，需要同时解决：

1. 原子性：避免同一资源被并发启动/更新导致竞态。
2. 一致性：DB section 状态、tool-stream 状态、tool result 三者必须一致。
3. 冲突控制：不同工具类型冲突策略不同，不能“一刀切并发”。
4. 前端表现：并发交互工具应支持多个面板共存，而不是单面板覆盖。

本设计是临时可落地版本，优先确保正确性，再逐步优化吞吐。

---

## 2. 现状调研结论

### 2.1 后端现状

1. 并发开关是白名单，当前仅 `sub_agent`：
   - `tool-execution-coordinator.service.ts` 中 `parallelToolNames = ['sub_agent']`。
2. 工具输入控制器是单槽位：
   - `AiHandlerService` 中 `currentToolController` 只能挂一个控制器。
3. 工具输入路由也按单槽位工作：
   - `tool-input-session.service.ts` 只读取 `handler.currentToolController`。
4. 工具上下文按 group 存储，但写入需要并发冲突策略：
   - `tool-context-store.service.ts` 当前已做进程内串行队列+浅合并，但尚非跨进程强一致。
5. 子代理 context 启动已加保留锁（本地进程内），但需要泛化到全工具资源锁模型。

### 2.2 前端现状

1. Terminal 面板是单实例：
   - `useInteractiveTerminalTool` 只维护一个 `interactiveTool`。
2. Upload 面板也是单实例：
   - `useUploadToolInteraction` 只维护一个 `uploadInteraction`。
3. 会话页同时渲染一个 Terminal + 一个 Upload 面板，无法表达“多个交互工具并行”。
4. `tool-streaming` 已有重试门禁（session/context/seq/subSeq 匹配校验），这是正确基础。

---

## 3. 并发设计原则

1. 不做“全局无限并发”，而是“可并发 + 可冲突控制 + 可限流”。
2. 并发单元是 `toolCall`，执行前必须先决策锁集合与并发组。
3. 状态机单调：`wait -> running -> completed|error`，禁止回退。
4. 交互通道按 `seq:subSeq` 隔离，不能共享单控制器。
5. 前端面板按 `seq:subSeq` 建模，支持多面板并存与独立关闭。

---

## 4. 后端设计

### 4.1 工具并发分类（核心）

为每个工具声明 `concurrencyProfile`（新增到 ToolPolicy 或 ToolDefinition 扩展字段）：

1. `stateless`：无共享状态、无交互、无外部独占资源。可自由并发。
2. `group_mutating`：会写 `tool_contexts`（按 `groupName` 共享）。并发需加 group 锁或 CAS。
3. `resource_exclusive`：操作外部独占资源（例如 SSH env、context start）。需资源锁。
4. `interactive`：需要输入/resize/abort 通道。并发允许，但必须多控制器映射。

建议初始映射：

1. `get_current_time` -> `stateless`
2. `context_target_update/focus_update/memory_*` -> `group_mutating`
3. `ssh_*` -> `resource_exclusive`（按 envId 或 ssh_state 资源粒度）
4. `sub_agent` -> `resource_exclusive + interactive(abort-only)`
5. `ssh_execute/ssh_upload_request` -> `resource_exclusive + interactive`

### 4.2 执行调度器升级

将 `ToolExecutionCoordinatorService` 从“全并发或全串行”改为“按冲突图分批并发”：

1. 预解析每个 toolCall 的 `LockKey[]`：
   - `ctx:<sessionId>:<contextPath>`（如 sub_agent 启动）
   - `group:<sessionId>:<contextPath>:<groupName>`
   - `ssh-env:<envId>`（从 tool context/args 推导）
2. 构建冲突图：有共同 lock key 的调用不可同批。
3. 拓扑/贪心分批：每批内部 `Promise.allSettled`，批间串行。
4. 每个 call 必须产生终态结果；拒绝“missing result fallback”作为主路径。

### 4.3 锁与原子性

新增 `ToolExecutionLockService`（进程内临时方案）：

1. 提供 `withLocks(keys[], fn)`；锁按字典序获取，防死锁。
2. 支持超时与可观测日志（等待时长、持锁时长）。
3. `sub_agent` 复用该服务，不再单点特化。

跨进程方案（后续）：

1. Redis 分布式锁（租约 + fencing token）。
2. DB 级 CAS（见 4.4）作为最后防线。

### 4.4 Tool Context 并发一致性

在 `tool_contexts` 增加 `version` 字段（int，默认 1）：

1. 读取时拿到 `(data, version)`。
2. 更新时 `WHERE version = oldVersion`，并 `version = version + 1`。
3. 失败则重读+合并+重试（有限重试，例如 3 次）。

临时阶段：保留当前进程内串行队列；正式阶段接入 CAS 做跨实例一致性。

### 4.5 工具控制器模型升级

`AiHandlerService`：

1. 将 `currentToolController` 改为 `activeToolControllers: Map<number, ControllerEntry>`（key=subSeq）。
2. `executeToolAndUpdateSection` 绑定控制器时写入 map。
3. 工具结束时删除对应 subSeq。
4. `stopHandler` 时遍历并 `abort()` 全部活跃控制器。

`ToolInputSessionService`：

1. 从 map 按 `subSeq` 精确定位控制器。
2. 校验 `callId/subSeq` 与 section 对齐，防串线。

### 4.6 状态写入一致性

要求每个工具都经过统一终态函数（success/error）：

1. DB section: `toolExecutionState + completed + toolrsp/error`。
2. SSE: `state` 与 `done/error` 顺序一致。
3. `toolResponses` 必须写入（避免 message assembler 空洞）。

并发 allSettled 完成后，按 callId 汇总时不得吞异常；异常必须已经被终态函数持久化。

---

## 5. 前端多交互面板设计

### 5.1 状态模型

新增统一交互面板状态：

1. `interactivePanels: Map<string, PanelState>`，key=`${seq}:${subSeq}`。
2. `PanelState` 基础字段：
   - `toolName`
   - `panelType` (`terminal` | `upload` | `custom`)
   - `status` (`wait|running|completed|error`)
   - `isPinned`/`isExpanded`/`isMinimized`
   - `lastEventId`
3. 现有 `interactiveTool` / `uploadInteraction` 合并为选择器视图（兼容过渡期）。

最小化相关补充字段建议：

1. `minimizedAt`: number | null（最近最小化时间，用于排序）
2. `unreadCount`: number（最小化期间新增事件计数）
3. `hasAttention`: boolean（error 或用户输入请求等需要提示）

### 5.2 面板行为规范

1. 并发工具可同时存在多个面板。
2. 默认聚焦策略：
   - 新进入 `running` 的交互工具若无焦点面板，则自动聚焦。
   - 若用户已手动聚焦其他面板，不抢焦点。
3. 面板关闭规则：
   - `completed/error` 后进入“可回看”状态（例如保留 60s），再自动折叠。
   - 用户可手动 pin 住长期查看。
4. 输入路由：
   - 每个面板输入严格发往自身 `seq/subSeq`。
   - 发送失败只影响本面板，不影响其他并行面板。
5. 最小化规则（新增）：
   - 用户可对任意交互面板执行最小化，最小化后不占用主对话视区高度。
   - 最小化不等于停止：流式事件继续消费，状态继续推进，输入通道保持可恢复。
   - 被最小化面板有新事件时增加 `unreadCount`，并显示状态徽标（running/error/wait）。
   - `error` 状态默认自动取消最小化并弹出一次（可配置），避免关键失败被隐藏。
   - 用户点击最小化条目后恢复，并将该面板设为当前焦点，`unreadCount` 清零。
6. 自动最小化策略（默认开启，减少干扰）：
   - 当面板首次进入 running 且用户正在输入消息时，不自动弹出大面板，仅在底部托盘提示。
   - 同时运行面板超过阈值（建议 2）时，新面板默认以最小化创建，用户按需展开。

### 5.3 UI 结构建议（临时）

1. 在 SessionPage 中新增 `InteractivePanelsDock`。
2. 采用“顶部标签 + 当前面板内容”模式，避免多 xterm 同时渲染造成性能压力。
3. 右上角显示并发计数与各面板状态点（running/wait/error/completed）。
4. 在底部增加 `MinimizedPanelsBar`（最小化托盘）：
   - 以紧凑 chip/按钮列展示最小化面板。
   - 每个条目显示工具名、状态点、未读数、恢复按钮、关闭按钮。
   - 托盘固定在输入框上方，最大高度受限并支持横向滚动，确保不遮挡主对话。
5. 布局优先级：
   - 主对话区 > 输入区 > 最小化托盘 > 展开面板区。
   - 小屏设备下默认全部进入最小化托盘，点击后以抽屉覆盖方式临时展开。

---

## 6. 分步实施计划

### Phase A（后端正确性优先）

1. 引入 `ToolExecutionLockService`。
2. 调度器改为“冲突分批并发”。
3. `currentToolController -> activeToolControllers`。
4. `ToolInputSessionService` 改为按 subSeq 路由。
5. 统一终态落库函数，清理兜底分支。

验收：

1. 同轮多工具并发执行，状态无错乱。
2. 多交互工具可同时收流并可分别输入。
3. 所有工具结果都能回放，reload 一致。

### Phase B（一致性增强）

1. `tool_contexts` 增加 `version` 与 CAS 更新。
2. 冲突重试策略与日志指标。

验收：

1. 并发写 context 无明显丢更新。
2. 冲突重试可观测且可控。

### Phase C（前端体验）

1. `interactivePanels` 状态仓库落地。
2. `InteractivePanelsDock` 替代单 Terminal/Upload 单例。
3. 面板聚焦/折叠/pin/最小化 策略落地。
4. `MinimizedPanelsBar` 与未读计数、错误提醒机制落地。

验收：

1. 并发 3+ 工具时面板稳定，无串线输入。
2. 切会话/删会话后旧面板与旧流被正确清理。
3. 用户可最小化任意交互面板，主对话内容可持续完整阅读。
4. 最小化面板在新事件到达时可见提示，恢复后状态连续且无丢流。

---

## 7. 风险与回滚

1. 风险：并发提升后日志量与状态事件量上升。需要限流与采样。
2. 风险：锁粒度过粗会降低吞吐。先正确，再按指标细化。
3. 回滚策略：保留 feature flag：
   - `TOOL_PARALLEL_MODE=legacy|conflict-aware`
   - `TOOL_INTERACTIVE_MULTI_PANEL=0|1`

---

## 8. 本文档结论

“所有工具并发”不能简单把白名单放开，而应升级为“冲突感知并发调度 + 多控制器映射 + 前端多面板状态机”。

该方案可在不改 API 路径的前提下分阶段落地，先保正确性，再逐步提升并发吞吐与交互体验。
