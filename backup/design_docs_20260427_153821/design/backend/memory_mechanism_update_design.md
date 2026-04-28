# 记忆机制更新设计（V2）

## 1. 背景与问题

当前实现存在三个结构性缺陷：

1. `memory_summarize_to_section` 只能基于历史自动生成摘要，且参数中缺少显式 `summary`，无法执行“定向刷新/重写摘要”。
2. `messages.seq` 在同一 `session` 下全局递增，不区分 `context_path`，导致不同上下文间形成人为串行，破坏“并行子上下文”语义。
3. 目标更新能力被嵌入 `memory_summarize_to_section.target`，职责耦合，违背单一职责与开闭原则。

本设计用于替换现有方案，形成“记忆摘要、目标管理、上下文序号”三条独立可演进能力。

## 2. 目标

1. 支持摘要刷新：同一锚点可重复写入新摘要，并保留修订信息。
2. 序号本地化：每个 `context_path` 独立偏序，跨上下文并行。
3. 目标工具解耦：目标更新通过独立工具完成，记忆工具不再携带目标字段。
4. 保持流式协议与前端交互可平滑迁移。

## 3. 非目标

1. 本次不改动模型厂商接口协议。
2. 本次不实现跨 session 的长期知识库。
3. 本次不引入向量检索引擎。

## 4. 总体方案

### 4.1 记忆工具拆分与职责重组

将当前能力拆成三个工具：

1. `memory_summarize_to_section`（重构）
2. `memory_query_before_section`（保留，兼容增强）
3. `context_target_update`（新增）

设计原则：

1. 记忆工具只处理记忆。
2. 目标工具只处理目标。
3. 工具返回中摘要正文与元数据解耦：正文走 snapshot 与持久字段，TOOLRSP 只保留索引与统计。

### 4.2 序号模型调整

将消息序号从“session 全局单序号”改为“session + context_path 局部单序号”：

1. 同一 `context_path` 内严格递增。
2. 不同 `context_path` 之间互不影响。
3. 跨上下文展示时不再依赖 `seq` 全局排序，改为 `created_at` 或显式复合游标。

## 5. 详细设计

### 5.1 工具设计

#### 5.1.1 `memory_summarize_to_section`（V2）

输入参数：

1. `targetSeq: integer`（必填，context 内 seq）
2. `targetSubSeq: integer`（必填）
3. `summary: string`（可选；提供时执行重写）
4. `reason: string`（可选）
5. `maxTokensOverride: integer`（可选）

行为规则：

1. 无 `summary` 时按历史自动生成摘要。
2. 提供 `summary` 时覆盖该锚点已有摘要正文（rewrite）。

输出（TOOLRSP）仅元数据：

1. `success`
2. `written`
3. `revision`（修订号）
4. `range`
5. `estimatedTokens`
6. `stoppedBy`

正文输出：

1. 写入 `sections.memory_summary_text`
2. 写入 `sections.view_state`（snapshot）
3. 可选保留修订历史（见 5.3）

变更点：移除 `target` 参数与 `targetUpdated` 输出。

#### 5.1.2 `context_target_update`（新）

输入参数：

1. `target: string`（必填，非空）
2. `effectiveAtSeq: integer`（可选，默认当前轮）
3. `scope: enum(current_context|subtree)`（可选，默认 `current_context`）

行为规则：

1. 仅更新目标快照，不写记忆摘要字段。
2. `current_context`：仅更新当前 `context_path`。
3. `subtree`：更新当前路径及子路径（可选灰度开启）。

输出（TOOLRSP）：

1. `success`
2. `contextPath`
3. `effectiveAtSeq`
4. `targetLength`

#### 5.1.3 `memory_query_before_section`（增强）

保持现有接口，新增字段：

1. `revision`（每条摘要修订号）
2. `summaryUpdatedAt`
3. `summarySource`（`auto` 或 `manual`）

### 5.2 序号与并发模型

#### 5.2.1 数据模型

当前主键：`messages(session_id, seq)`。

调整为：

1. 新增 `id BIGINT AUTO_INCREMENT` 作为消息行主键。
2. 唯一键改为 `UNIQUE(session_id, context_path, seq)`。
3. `sections` 关联从 `(session_id, parent_seq)` 改为 `(session_id, context_path, parent_seq)` 或直接 `(message_id)`。

建议优先方案：`sections.message_id` 外键直连 `messages.id`，避免复合外键复杂度。

#### 5.2.2 发号策略

`createMessage(sessionId, contextPath)` 发号逻辑：

1. 查询该 `(session_id, context_path)` 的 `MAX(seq)`。
2. `nextSeq = max + 1`。
3. 使用事务与行级锁保证并发下无重复。

#### 5.2.3 API 语义调整

1. `afterSeq` / `beforeSeq` 明确为“当前 `contextPath` 局部序号”。
2. `latestSeq` 改为 `latestContextSeq`。
3. `SEQ_OUTDATED` 改为 `CONTEXT_SEQ_OUTDATED`，返回 `latestContextSeq`。
4. `contextPath=/*` 查询不再返回单值 `latestSeq`，返回：
   - `latestSeqByContext: Record<contextPath, seq>`
   - 或 `cursor`（推荐）

#### 5.2.4 排序策略

跨上下文聚合展示时：

1. 主排序键：`created_at`
2. 次排序键：`id`

禁止再用全局 `seq` 假定时间顺序。

### 5.3 记忆修订模型

为支持“刷新总结”，新增修订字段：

1. `sections.memory_revision INT DEFAULT 1`
2. `sections.memory_source VARCHAR(16)`（`auto`/`manual`）

可选新增历史表：`section_memory_revisions`：

1. `id`
2. `session_id`
3. `context_path`
4. `parent_seq`
5. `sub_seq`
6. `revision`
7. `summary_text`
8. `reason`
9. `created_at`

若不建历史表，至少保留当前版本并覆盖写入。

## 6. 迁移方案

### 6.1 数据迁移（分阶段）

阶段 A（兼容阶段）：

1. `messages` 增加 `id`，回填。
2. `messages` 增加唯一索引 `(session_id, context_path, seq)`。
3. `sections` 增加 `message_id` 可空列并回填。
4. 读路径优先 `message_id`，写路径双写。

阶段 B（切换阶段）：

1. `createMessage` 改为 context 内发号。
2. API 返回 `latestContextSeq`。
3. 前端改为按 context 维护 seq 状态。

阶段 C（收敛阶段）：

1. 移除旧 `(session_id, seq)` 外键依赖。
2. 清理兼容代码与旧错误码。

### 6.2 工具迁移

1. 发布 `context_target_update`。
2. `memory_summarize_to_section` 仅保留 `summary`（提供即重写）与自动生成路径。

## 7. 兼容与回滚

1. 兼容窗口内同时接受 `SEQ_OUTDATED` 与 `CONTEXT_SEQ_OUTDATED`。
2. 工具层保留旧参数透传但不再生效，并返回 `deprecated_fields` 提示。
3. 如需回滚，可仅回滚发号逻辑到 session 全局，数据结构仍可保持前向兼容。

## 8. 测试与验收

### 8.1 单元测试

1. `memory_summarize_to_section`：自动生成 + 手工重写两类路径。
2. `context_target_update`：参数校验、作用域校验。
3. 发号器：并发 100 请求无重复、无跳号。

### 8.2 集成测试

1. 两个 context 并发发消息，序号分别从 1 独立递增。
2. `memory` 刷新后 query 能读到最新 revision。
3. 目标更新不再依赖 `memory` 工具。

### 8.3 回归测试

1. 流式 section/tool 行为不变。
2. 旧会话可继续读取。
3. 前端 `SEQ_OUTDATED` 自动重试逻辑兼容新字段。

## 9. 风险与缓解

1. 风险：主键/外键迁移影响大。
   - 缓解：双写 + 灰度 + 可回滚。
2. 风险：前端分页与 seq 同步逻辑复杂化。
   - 缓解：统一返回 `latestSeqByContext` 或标准 cursor。
3. 风险：摘要刷新被模型误用导致噪声。
   - 缓解：参数校验 + 调用频率限制。

## 10. 实施清单

1. 新增设计评审与 API 契约评审。
2. 完成 DB migration（message_id + context 局部 seq）。
3. 新增 `context_target_update` 工具并注册。
4. 重构 `memory_summarize_to_section` 参数与返回。
5. 改造 `MessageService` 发号与 `getMessages` 返回语义。
6. 前端改造 `latestSeq` 状态为 context 维度。
7. 全链路回归、灰度、全量。

## 11. 执行清单与状态

### 11.1 第一阶段（已实施）

- [x] `memory_summarize_to_section` 支持 `summary`（提供即重写）并移除显式 `mode`。
- [x] `memory_summarize_to_section` 移除目标更新职责。
- [x] 新增 `context_target_update` 独立工具（当前支持 `current_context`）。
- [x] 增加 `sections.memory_revision`、`sections.memory_source` 字段与 migration。
- [x] `memory_query_before_section` 返回 `revision/summarySource`。
- [x] 补充工具单测并通过构建验证。

### 11.2 第二阶段（进行中）

- [x] 上下文历史装箱改为“严格连续从新到旧”：任一轮超预算即停止回溯，不再跳过当前轮去选择更老轮。
- [x] 明确禁止“非连续采样”（大轮被跳过、小轮被保留）的构造行为。
- [x] 当存在 summary 锚点但预算耗尽导致未触达 summary 时，在 context environment 中追加 `[CTX_MEMORY_WARNING]`。
- [x] `[CTX_MEMORY_WARNING]` 必须包含缺失起点坐标：`missing_from=seq.subSeq`，用于指示未被纳入窗口的开始位置。
- [x] 单测覆盖新增：
   - 严格连续装箱约束。
   - 未触达 summary 的记忆不完整告警与缺失起点输出。

- [~] 已补 `messages.id` 与 `sections.message_id`，并新增 context_path 复合键迁移脚本（待数据库执行迁移确认）。
- [~] `messages.id` 与 `sections.message_id` 双写通道已落地（尚未切换为主关联）。
- [x] `createMessage` 已改为 context_path 内发号。
- [~] API 兼容层已返回 `latestContextSeq`，并新增 `CONTEXT_SEQ_OUTDATED`（保留 `latestSeq` 兼容）。
- [~] 前端发送链路已支持 `CONTEXT_SEQ_OUTDATED` 无感自动重试。

### 11.3 第三阶段（待执行）

- [ ] 双写/灰度回滚策略实装。
- [ ] 全链路回归与压测（并发上下文发号、历史分页、SSE）。
