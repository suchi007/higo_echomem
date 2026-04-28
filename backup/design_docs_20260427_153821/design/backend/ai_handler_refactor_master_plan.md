# AI Handler 重构总计划（含关键关联链路）

## 1. 背景与目标

当前会话链路以 `AiHandlerService` 为中心，承担了编排、流式状态机、工具执行桥接、上下文构建、持久化协同等多类职责，已出现明显的体量和维护复杂度问题。

本计划目标：

1. 在不改变外部 API 和用户可见行为的前提下，分阶段降低复杂度。
2. 保障 message SSE、tool SSE、DB section 状态、工具交互输入四条链路时序不回归。
3. 通过可回滚策略，避免“为重构而重构”破坏线上稳定性。

不在本计划内：

1. 不引入新的业务能力。
2. 不调整前端协议字段语义（除非已有字段明显错误）。
3. 不更换 AI/工具底层供应商。

## 2. 现状范围（重构影响面）

核心入口与编排：

1. `dev/service/backend/src/modules/session/ai-handler.service.ts`
2. `dev/service/backend/src/modules/session/message.controller.ts`
3. `dev/service/backend/src/modules/session/session.controller.ts`
4. `dev/service/backend/src/modules/session/session.module.ts`

会话与 section 持久化：

1. `dev/service/backend/src/modules/session/message.service.ts`
2. `dev/service/backend/src/modules/session/entities/message.entity.ts`
3. `dev/service/backend/src/modules/session/entities/section.entity.ts`
4. `dev/service/backend/src/modules/session/entities/tool-context.entity.ts`

工具执行与流：

1. `dev/service/backend/src/modules/session/tools/tool-executor.service.ts`
2. `dev/service/backend/src/modules/session/tools/tool-registry.service.ts`
3. `dev/service/backend/src/modules/session/tool-stream-hub.service.ts`
4. `dev/service/backend/src/modules/session/tools/section-stream-collector.ts`
5. `dev/service/backend/src/modules/session/tools/builtins/index.ts`
6. `dev/service/backend/src/modules/session/tools/builtins/sub-agent.tool.ts`
7. `dev/service/backend/src/modules/session/tools/builtins/ssh-execute.tool.ts`
8. `dev/service/backend/src/modules/session/tools/builtins/memory-query-section.tool.ts`
9. `dev/service/backend/src/modules/session/tools/builtins/memory-summarize-to-section.tool.ts`

上下文预算与系统提示：

1. `dev/service/backend/src/modules/session/context-budget.service.ts`
2. `dev/service/backend/src/modules/session/global-system-prompt.service.ts`

测试基线：

1. `dev/service/backend/src/modules/session/ai-handler.context-build.spec.ts`
2. `dev/service/backend/src/modules/session/tools/builtins/memory-tools.spec.ts`

## 3. 不可破坏的行为约束（硬约束）

### 3.1 SSE 语义约束

1. message SSE 事件顺序保持：`create/append/update/title/done/error`。
2. `done` 事件只能由单一出口发出，不允许重复 done。
3. tool SSE 中 `state=completed` 必须晚于最终结果写入（避免前端先完成后结果）。
4. `last-event-id` 断点续连回放语义保持不变。

### 3.2 Section 状态约束

1. 任一时刻同一消息中未闭合 section 不应出现并发错乱。
2. tool section 的 `tool_execution_state` 与 `completed` 组合保持兼容现有前端。
3. 对于中断工具，必须落盘错误状态并可回放到 SSE。

### 3.3 上下文构造约束

1. 历史压缩、记忆锚点、预算提示格式保持兼容。
2. 必需补偿（latest unresolved tool compensation）逻辑必须保留。
3. client context 注入行为和现有字段语义一致。

### 3.4 交互式工具约束

1. `tool-input` 路由仍支持 `ssh_execute` 与 `ssh_upload_request`。
2. resize 控制事件与缓存 resize 行为不变。
3. `stop-streaming` 应优雅中止模型和当前交互工具。

## 4. 核心问题分解

### 4.1 结构问题

1. `AiHandlerService` 职责过多，违反单一职责与高内聚。
2. section 生命周期逻辑散落在多个方法中，存在重复路径。
3. 工具创建/执行存在“主路径 + 兜底路径”双路径复杂度。

### 4.2 冗余与历史残留

1. 未调用方法：`injectClientContextMessage`。
2. 未被外部引用方法：`addToolResponse`。
3. 未使用参数：`pushToolExecutionStatus` 的 `toolKey`。
4. 参数仅日志用途：`writeSection(splitPoint)`。

### 4.3 扩展性问题

1. 工具特例判断分散于编排层（例如 snapshot 特例）。
2. 新增工具行为经常需要修改主编排类。

## 5. 重构原则

1. 行为等价优先：先抽取再替换，避免一次性改写。
2. 薄编排层：`AiHandlerService` 只做流程驱动与错误边界。
3. 可观测优先：保留并增强关键日志，支持灰度比较。
4. 每阶段可独立回滚：通过 feature flag 或模块替换回退。

## 6. 分阶段计划

## 阶段 A：基线固化与清理（低风险）

目标：先降低噪音，建立可验证基线。

改动：

1. 移除/弃用未用接口与参数。
2. 为关键时序增加回归测试（done 唯一出口、tool result 顺序、stop 行为）。
3. 加一份“协议行为快照”测试（message/tool SSE 事件序列）。

涉及文件：

1. `dev/service/backend/src/modules/session/ai-handler.service.ts`
2. `dev/service/backend/src/modules/session/ai-handler.context-build.spec.ts`
3. 新增 `dev/service/backend/src/modules/session/ai-handler.stream-order.spec.ts`（建议）

验收：

1. 现有功能无变更。
2. SSE 事件序列测试全绿。

回滚：

1. 仅涉及局部清理，直接回滚提交即可。

## 阶段 B：Section 生命周期抽离（中风险）

目标：消除 create/append/update/close 的重复与分散。

新增服务（建议）：

1. `SessionSectionLifecycleService`

职责：

1. 统一创建/切换/闭合 section。
2. 统一 message SSE 的 section 事件发射。
3. 提供单点“结束收口”逻辑，替代当前多处分支。

替换范围：

1. `handleReasoning`
2. `handleContent`
3. `handleToolCall` 中 section 管理片段
4. `closeCurrentSection`
5. `writeSection`

验收：

1. 事件序列与 DB 记录比对一致。
2. pending tool 中断场景一致。

回滚：

1. `AiHandlerService` 中保留旧实现 behind flag：`SESSION_SECTION_LIFECYCLE_V2=0/1`。

## 阶段 C：工具执行编排抽离（中高风险）

目标：将工具执行、状态推送、结果整形与 snapshot 策略下沉。

新增服务（建议）：

1. `SessionToolOrchestratorService`

职责：

1. 接管 `executeTools` / `executeToolAndUpdateSection` 主体逻辑。
2. 统一工具状态映射与 tool stream 事件。
3. 输出标准化 `ToolOrchestratorResult`，由编排层落入消息历史。

策略：

1. 先透传老行为，后移除 ai-handler 中对应方法。
2. `ToolExecutorService` 继续做执行器适配，不承载会话业务状态。

验收：

1. `ssh_execute`、`sub_agent`、`memory_*` 三类工具回归通过。
2. `tool-input` 动态输入链路稳定。

回滚：

1. `SESSION_TOOL_ORCHESTRATOR_V2=0/1` 双轨。

## 阶段 D：上下文构造器抽离（中风险）

目标：将 buildMessages 巨型函数拆分为可测试组件。

新增服务（建议）：

1. `ContextAssemblyService`
2. `HistoryRoundBuilder`
3. `ContextHintComposer`

职责：

1. 历史轮次组装、summary 覆盖关系、预算计算、hint 拼接解耦。
2. `AiHandlerService` 只调用 `contextAssemblyService.build()`。

验收：

1. `ai-handler.context-build.spec.ts` 行为快照保持一致。
2. 预算提示字段与范围表达保持兼容。

回滚：

1. `SESSION_CONTEXT_ASSEMBLY_V2=0/1`。

## 阶段 E：控制器与模块收口（低风险）

目标：统一入口语义，减少重复 API。

改动：

1. 评估合并 `interactive/input` 与 `tool-input`（保留兼容层）。
2. 在 `session.module.ts` 按新服务划分 provider。
3. 补齐模块级文档与依赖图。

验收：

1. 前端现有调用不受影响。
2. API 文档清晰标注主入口与兼容入口。

## 7. 测试与验证矩阵

### 7.1 单元测试

1. Context assembly：summary 覆盖、budget hint、tool compensation。
2. Section lifecycle：状态迁移、close 收口、error 标记。
3. Tool orchestrator：状态推送时序、final result 构造、snapshot 特例。

### 7.2 集成测试

1. 纯文本对话（无工具）。
2. 单工具调用（ssh_execute）。
3. 多轮工具调用（含 memory 工具）。
4. 交互输入（text + resize）。
5. stop-streaming 中断中途工具。
6. SSE 断线重连（message/tool 双流）。

### 7.3 回归观测指标

1. done 事件重复率应为 0。
2. tool state=completed 先于 toolrsp 的比例应为 0。
3. section 未闭合残留率。
4. stop-streaming 后泄漏 handler 数量。

## 8. 风险清单与防护

高风险点：

1. 事件顺序变化导致前端渲染抖动或卡住。
2. tool section 双路径改造后出现重复 section 或丢结果。
3. 历史压缩边界变化导致模型回答质量回退。

防护手段：

1. 双轨开关 + 灰度。
2. 关键路径日志对齐（旧/新实现都打可比对字段）。
3. 每阶段只做一类抽离，不跨层大改。

## 9. 里程碑与交付物

M1（阶段 A 完成）：

1. 冗余清理完成。
2. 协议序列测试上线。

M2（阶段 B + C 完成）：

1. Section lifecycle 与 tool orchestrator 分离。
2. AiHandlerService 减重到“流程编排 + 错误边界”。

M3（阶段 D + E 完成）：

1. Context assembly 完全独立。
2. 模块结构稳定，进入维护期。

## 10. 验收标准（最终）

1. 功能等价：接口入参与前端可见行为不变。
2. 稳定性提升：关键故障指标不劣于现状。
3. 结构改善：`AiHandlerService` 明显降体量，核心职责单一。
4. 新增功能可在不修改主编排类的前提下扩展（至少在工具与上下文提示方向可验证）。

## 11. 当前实施进展

已完成（阶段 A，第一批清理）：

1. 清理未使用参数：`pushToolExecutionStatus` 的 `toolKey` 已移除。
2. 清理仅日志用途参数：`writeSection(splitPoint)` 已收敛为 `writeSection(handler)`。
3. 移除未使用方法：`injectClientContextMessage`。
4. 移除未被外部引用方法：`addToolResponse`。
6. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过。
	2. `memory-tools.spec.ts` 通过。
	3. backend `nest build` 通过。

已完成（阶段 A，第二批测试固化）：

1. 新增 `ai-handler.stream-order.spec.ts`，覆盖以下关键时序：
	1. completed handler 的 chunk replay fromChunkIndex 语义。
	2. `pushToolExecutionStatus` 在 completed 状态不重复发 message update。
	3. `stopHandler` 仅执行 stop/abort，不直接发送 done。
	4. `writeSection` 收口时 pending tool 的 error+completed 标记。
2. 回归验证：
	1. `ai-handler.stream-order.spec.ts` 通过。
	2. `ai-handler.context-build.spec.ts` 通过。
	3. `memory-tools.spec.ts` 通过。
	4. backend `nest build` 通过。

已完成（阶段 B，准备性抽离）：

1. 新增 `session-section-lifecycle.service.ts`，先抽离 `writeSection` 收口逻辑（闭合 section + pending tool 异常收口）。
2. `AiHandlerService.writeSection` 已收敛为委托调用，外部行为保持不变。
3. 抽离 `reasoning/content` 的通用 section 生命周期逻辑：
	1. 文本 section 切换时的当前 section 闭合。
	2. 文本 section 的 create / append 持久化更新。
	3. pending tool 时的统一等待短路。
4. 已将 `SessionSectionLifecycleService` 接入 `SessionModule` provider，并改为构造注入到 `AiHandlerService`。
5. `handleToolCall` 中 tool section 的创建/更新、pending key 迁移已抽离到 lifecycle service。
6. 工具执行完成后的结果收口逻辑已抽离：
	1. 新增 `tool-result-settlement.service.ts`，统一处理 tool update 事件、stream complete、view snapshot、DB section 落库。
	2. `AiHandlerService.executeToolAndUpdateSection` 改为调用 settlement service，仅保留流程编排。
7. `executeTools` 中“缺失 tool section 时创建并初始化”的内联逻辑已抽离到 `SessionSectionLifecycleService.ensureToolSectionForExecution`。
8. 工具结果解析与消息拼装已抽离：新增 `tool-message-assembler.service.ts`，承接 `executeTools` 的结果解析和 `appendToolResultsToMessages` 逻辑。
9. `executeTools` 主循环已抽离到 `tool-execution-coordinator.service.ts`，`AiHandlerService.executeTools` 收敛为委托调用。
10. `executeToolAndUpdateSection` 的会话状态机片段已抽离到 `tool-execution-session-state.service.ts`（执行前校验、controller 绑定、结束清理）。
11. `handleToolInput` 中 controller/subSeq/section 校验片段已抽离到 `tool-input-session.service.ts`；输入派发与 resize 副作用已在 `tool-input-dispatch.service.ts`。
12. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 2549 行降到 1979 行。
5. 回归验证：
	1. `ai-handler.stream-order.spec.ts` 通过。
	2. `ai-handler.context-build.spec.ts` 通过。
	3. `memory-tools.spec.ts` 通过。
	4. backend `nest build` 通过。

已完成（阶段 D，第一批上下文组装抽离）：

1. 新增 `session-message-context.service.ts`，承接历史消息轮次构造与上下文提示拼装相关能力：
	1. `buildHistoricalRound` / `buildHistoricalToolContent`。
	2. `buildLatestToolCompensation` / `historyContainsToolCall`。
	3. `buildClientContextPrompt` / `appendContextEstimateHint`。
	4. 用户消息结构转换（`parseUsermsg` / `toUserMessage`）。
2. `AiHandlerService.buildMessages` 已改为调用 `SessionMessageContextService`，删除对应私有实现。
3. `AiHandlerService` 中剩余的锚点/范围格式化辅助函数继续下沉到 `SessionMessageContextService`（`latestPointString`/`headToPointString`/`toRangeStringFromPoints`）。
4. `SessionModule` 已注册 `SessionMessageContextService` provider，相关单测构造器完成同步注入。
5. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1979 行降到 1500 行。
6. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 D，第二批上下文组装抽离）：

1. 新增 `context-assembly.service.ts`，整体承接 `AiHandlerService.buildMessages` 主流程：
	1. 历史消息获取与 latest target 读取。
	2. budget 裁剪循环与 memory summary 命中截断。
	3. required tool compensation 拼接判定。
	4. context budget breakdown 与 hint 注入。
2. `AiHandlerService.buildMessages` 已收敛为单一委托调用，移除对 `GlobalSystemPromptService`、`ContextBudgetService`、`SessionMessageContextService` 的直接依赖。
3. 单测构造参数已同步收敛，stream/order 测试改为注入最小 `ContextAssemblyService` stub。
4. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1500 行降到 1384 行。
5. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 E，标题生命周期收敛）：

1. 新增 `session-title.service.ts`，承接标题相关职责：
	1. 首轮主上下文标题异步生成。
	2. title 事件发射与 chunkHistory 回放写入。
	3. session title 持久化。
	4. 已生成标题的内存/数据库读取。
2. `AiHandlerService.startHandler` 中内联标题生成逻辑已替换为 `SessionTitleService` 委托。
3. `AiHandlerService` 已删除 `generateTitle` 与 `saveTitleToSession` 私有方法，`getGeneratedTitle` 改为委托调用。
4. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1384 行降到 1332 行。
5. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 E，流结束收口收敛）：

1. 新增 `session-stream-finalizer.service.ts`，承接 `processAiStream` 的结束路径：
	1. 正常完成后的 section 收口与 stopReason 更新。
	2. 用户主动中止后的 stop 收口。
	3. 错误路径下的错误消息归一化、错误事件发射与错误 stopReason 落库。
	4. `done` 事件统一发送、titlePromise 等待与延迟清理。
2. `AiHandlerService.processAiStream` 已删除大段 finally/catch 收口内联逻辑，改为委托 `SessionStreamFinalizerService`。
3. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1332 行降到 1292 行。
4. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 C/D 交界，单轮 tool-call 后处理抽离）：

1. 新增 `session-turn-tool-call.service.ts`，承接 `processSingleTurn` 中两类职责：
	1. 流式 chunk 内 tool_call 片段累积合并。
	2. 单轮结束后的 tool_call 完整性判定、不完整参数 error section 落库与待执行 toolCalls 生成。
2. `AiHandlerService.processSingleTurn` 已删除内联的大段 tool-call 后处理逻辑，改为委托 `SessionTurnToolCallService`。
3. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1292 行降到 1198 行。
4. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 C/D 交界，单轮 chunk 分发降级抽离）：

1. 新增 `session-turn-chunk-dispatcher.service.ts`，承接 `processSingleTurn` 中 reasoning/tool/content 三段 chunk 分发与局部错误降级日志。
2. `AiHandlerService.processSingleTurn` 已删除内联的分发 try/catch 片段，改为委托 `SessionTurnChunkDispatcherService.dispatchChunk`。
3. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1198 行降到 1179 行。
4. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

已完成（阶段 C/D 交界，单轮 tool-call 结果整形收敛）：

1. `SessionTurnToolCallService` 新增 `finalizeToolCallTurnResult`，承接 `processSingleTurn` 末尾职责：
	1. tool-call 统计日志输出。
	2. completeToolCalls 过滤与跳过计数。
	3. 空可执行结果时的 `tool_calls: []` 返回策略。
2. `AiHandlerService.processSingleTurn` 已移除上述内联尾部处理代码，改为单点委托。
3. 文件体量变化（本阶段累计）：`ai-handler.service.ts` 从 1179 行降到 1158 行。
4. 回归验证：
	1. `ai-handler.context-build.spec.ts` 通过（4/4）。
	2. `ai-handler.stream-order.spec.ts` 通过（4/4）。
	3. `memory-tools.spec.ts` 通过（8/8）。
	4. backend `nest build` 通过。

下一步建议（阶段 B，正式推进）：

1. 继续审视 `handleToolCall` 内剩余的 argsReady/section 切换残留，决定是否继续下沉到 lifecycle 或 tool runtime 层。
2. 评估将 `processSingleTurn` 的 stream 读取循环（finishReason/日志骨架）抽为独立 runner，进一步让 ai-handler 只保留“回合编排 + 服务委托”。
3. 直接替换到新实现，不引入双轨开关；以测试与构建结果作为上线前验收基线。
