# Section 级记忆改造实时计划

## 0. 文档元信息

- 目标文档：`design/backend/section_memory_design.md`
- 实时状态：`执行中（阶段A已完成，阶段B/C进行中）`
- 更新时间：`2026-04-12`
- 负责人：`backend`

---

## 1. 代码现状基线（已核对）

1. 历史拼装入口在 `AiHandlerService.buildMessages`，当前为“全量历史 + system + 本轮 user”，未实现预算裁剪与 `memory_summary` 截断。
2. `context_message` 目前来自 `clientContext`，通过 `injectClientContextMessage` 注入到最后一条 user 前，符合“请求期注入、不持久化”的部分要求。
3. `messages` 表当前实体仅有 `seq/session_id/context_path/usermsg/stop_reason/error`，缺少 `target` 字段。
4. `sections` 表当前实体包含 `view_state/view_state_event_id`，但缺少记忆字段：
   - `memory_summary_text`
   - `memory_range_from_*`
   - `memory_range_to_*`
   - `memory_prev_summary_*`
   - `memory_updated_at`
5. 工具体系（registry/executor/builtins）中暂无：
   - `memory.summarize_to_section`
   - `memory.query_before_section`
6. 当前 tool 完成后会将完整 `finalRsp` 写入 `toolrsp`，并把最新 `view snapshot` 写入 `viewState`；满足“有 snapshot 存储能力”，但尚未实现“记忆摘要正文仅在 snapshot、TOOLRSP 仅元数据”的专门协议。

---

## 2. 差距矩阵（需求 -> 现状 -> 动作）

1. 上下文预算（85% + 保守估算）
- 现状：无 token 预算器与回溯裁剪。
- 动作：新增 `ContextBudgetService`，在 `buildMessages` 中改为“必选先装箱，再历史回溯装箱”。

2. 回溯粒度（按 message 轮次，`usermsg -> sections`）
- 现状：已按轮次与 section 顺序重建，基础可复用。
- 动作：保留现有顺序逻辑，并强制“严格连续从新到旧装箱”（contiguous packing）。

补充规则（2026-04-17 生效）：
1. 历史回溯按“最新 -> 最旧”逐轮尝试装箱；一旦某轮超出剩余预算，立即停止回溯。
2. 禁止“跳过当前超大轮，再继续装入更老小轮”的非连续采样。
3. 若因预算耗尽导致未触达 summary 锚点，必须在 context environment 块输出明确告警。
4. 告警内容需包含缺失起点 `missing_from=seq.subSeq`，用于标识未纳入窗口的起始轮次。

3. 命中 `memory_summary` 即停止更早历史
- 现状：无 memory 字段，也无命中策略。
- 动作：section 表补 memory 字段，回溯时检测 `kind=memory_summary` 或 `memory_summary_text` 并截断。

4. `target` 快照（message 级）
- 现状：无 `target` 列。
- 动作：迁移 + entity + service 查询；在构造 context message 时注入最新非空 target。

5. 记忆工具协议
- 现状：无 memory 工具。
- 动作：新增 2 个内置工具并注册；TOOLRSP 仅返回元数据；摘要正文写入 view snapshot + section memory 字段。

6. tool 未闭环补偿（上轮 length 截断优先补偿）
- 现状：存在 `stopReason=length`、tool 状态持久化，但无“下轮优先补偿”拼装逻辑。
- 动作：在 `buildMessages` 前增加“未闭环 tool 检测器”，补齐可用响应或结构化错误补偿。

---

## 3. 实时执行计划（按阶段推进）

## 阶段 A：数据层与实体对齐

状态：`已完成`

任务：
1. 新增 migration：给 `messages` 增加 `target VARCHAR(1024) NULL` 与索引 `(session_id, context_path, seq)`（若缺失则补齐）。
2. 新增 migration：给 `sections` 增加 memory 字段与索引 `(session_id, context_path, memory_range_from_seq, memory_range_from_sub_seq)`。
3. 更新 `Message`/`Section` entity 与 `MessageService` 的 DTO/序列化映射。

完成定义（DoD）：
1. 本地 migration 可 up/down。
2. `getMessages` 返回结构兼容旧字段，不破坏前端读取。

## 阶段 B：上下文拼装重构

状态：`进行中`

任务：
1. 新增 `ContextBudgetService`：
   - 实现 UTF-8 单字节/多字节保守估算。
   - 实现消息固定开销与 15%~22% 安全裕量。
2. 将 `AiHandlerService.buildMessages` 改为三步：
   - 先组必选：`system -> context_message -> current_user`。
   - 再补“上轮未闭环 tool 响应/错误补偿”。
   - 最后按轮次回溯，命中 memory summary 截断。
3. 增加 budget 诊断日志（debug 级）与开关，默认关闭。

完成定义（DoD）：
1. 超预算时可稳定降级，至少保留 `system + current_user`。
2. 命中 memory_summary 后不再继续向更早历史回溯。
3. 历史装箱满足严格连续性（从最新连续向旧回溯，无跳跃）。
4. 未触达 summary 且预算耗尽时，context environment 出现 `[CTX_MEMORY_WARNING]` 并携带 `missing_from`。

## 阶段 C：记忆工具落地

状态：`进行中`

任务：
1. 新建工具 `memory_summarize_to_section`：
   - 输入：`targetSeq/targetSubSeq/maxTokensOverride/reason`。
   - 输出：`success/written/range/reusedPreviousSummaryAt/targetUpdated/estimatedTokens/stoppedBy/error`。
2. 新建工具 `memory_query_before_section`：
   - 输入：`startSeq/startSubSeq/maxItems`。
   - 输出：`success/startAt/budget/items/stoppedBy/error`。
3. 将摘要正文写入：
   - `sections.memory_summary_text`（持久化摘要基线）；
   - `sections.view_state`（用于前端快照查看）；
   - TOOLRSP 仅保留元数据，不放摘要正文。
4. 在 `tools/builtins/index.ts` 注册两个工具并补测试桩。

完成定义（DoD）：
1. 工具可被模型发现并调用。
2. TOOLRSP 不含摘要正文，前端仍可通过 snapshot 查看摘要内容。

## 阶段 D：一致性与回归

状态：`进行中`

任务：
1. 回归流式场景：普通问答、tool 成功、tool 错误、length 截断、继续对话。
2. 回归上下文路径场景：`/`、子路径、`/*` 聚合查询。
3. 回归兼容：旧会话（无 target、无 memory 字段）可正常读写。

完成定义（DoD）：
1. 关键路径无回归，SSE 与 tool-streaming 不受影响。
2. 历史构造日志可解释每轮“为何截断/为何保留”。

---

## 4. 文件级改造清单（实施顺序）

1. `dev/service/backend/src/database/migrations/*AddMessageTarget*.ts`
2. `dev/service/backend/src/database/migrations/*AddSectionMemoryFields*.ts`
3. `dev/service/backend/src/modules/session/entities/message.entity.ts`
4. `dev/service/backend/src/modules/session/entities/section.entity.ts`
5. `dev/service/backend/src/modules/session/message.service.ts`
6. `dev/service/backend/src/modules/session/ai-handler.service.ts`
7. `dev/service/backend/src/modules/session/tools/builtins/memory-summarize-to-section.tool.ts`
8. `dev/service/backend/src/modules/session/tools/builtins/memory-query-before-section.tool.ts`
9. `dev/service/backend/src/modules/session/tools/builtins/index.ts`
10. `dev/service/backend/src/modules/session/session.module.ts`（如需新增 provider）

---

## 5. 风险与缓解

1. 风险：预算估算偏差导致偶发超窗。
- 缓解：先用保守系数 + 安全裕量；记录实际 token 与估算偏差，后续在线校准。

2. 风险：历史截断改变模型行为。
- 缓解：灰度开关（按 session/context_path）；保留旧构造逻辑可回退。

3. 风险：新增字段导致旧数据读取问题。
- 缓解：所有新增字段可空；读取逻辑使用空值分支。

4. 风险：摘要正文从 TOOLRSP 移除后前端展示退化。
- 缓解：前端统一从 `viewState` 读取摘要卡片，缺失时降级显示元数据。

---

## 6. 每日更新模板（实时维护）

- 日期：
- 今日完成：
- 阻塞项：
- 明日计划：
- 变更文件：
- 回归结果：

## 7. 今日进展（2026-04-12）

1. 已新增 migration：
- `AddMessageTarget`（messages.target + 复合索引）
- `AddSectionMemoryFields`（sections.memory_* + range 索引）
2. 已完成 entity/service 对齐：
- `Message.target`、`Section.memory_*` 字段
- `MessageService` 新增 target 读写与 memory summary 持久化/查询接口
3. 已完成上下文拼装第一版：
- `buildMessages` 支持预算控制、context target 注入、memory summary 命中截断
- 增加 UTF-8 单/多字节保守估算实现
- 新增“最新未闭环 tool 必选补偿”预留（优先注入 tool 结果或结构化错误）
4. 已接入 memory 工具第一版：
- `memory_summarize_to_section`
- `memory_query_before_section`
 - summarize 的 TOOLRSP 保持元数据输出，摘要正文进入 view snapshot
 - query 增加 30% 窗口预算口径（maxTokens/usedTokens/ratio）
5. 编译验证：`dev/service/backend` 已 `npm run build` 通过。
6. 阶段 B 收口：
- 已抽离 `ContextBudgetService`，预算估算与 context 裁剪逻辑服务化。
- 增加 `CONTEXT_BUDGET_DEBUG=1` 调试开关日志。
7. 阶段 D 首轮验证：
- 新增测试桩：`context-budget.service.spec.ts`、`memory-tools.spec.ts`。
- 结果：2 个 suite / 4 个 case 全通过。
8. 阶段 D 第二轮验证：
- 新增 `ai-handler.context-build.spec.ts`，覆盖：
   - 命中 memory summary 后历史截断；
   - 最新未闭环 tool 的结构化补偿注入。
- 结果：3 个 suite / 6 个 case 全通过。
9. 阶段 D 第三轮验证：
- 扩展 `ai-handler.context-build.spec.ts`：预算超限时 context message 降级裁剪保底。
- 扩展 `memory-tools.spec.ts`：旧数据 null 字段兼容（`prevSummaryAt/updatedAt` 处理）。
- 结果：3 个 suite / 8 个 case 全通过，且 `npm run build` 通过。
10. 阶段 D 第四轮验证（2026-04-17）：
- 新增“严格连续装箱”约束：中间轮放不下即停止，禁止非连续采样。
- 新增“记忆不完整显式告警”：预算先满且未到达 summary 时输出 `[CTX_MEMORY_WARNING]`。
- 告警新增缺失起点：`missing_from=seq.subSeq`。
- 扩展 `ai-handler.context-build.spec.ts` 新增 2 个 case 覆盖上述行为。
- 结果：`ai-handler.context-build.spec.ts` 11/11 通过。
