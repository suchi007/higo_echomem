# Section 级记忆设计（精简版）

## 1. 上下文结构描述

### 1.1 构造目标

1. 按 token 预算构造上下文，目标上限为模型窗口的 85%。
2. 保证语义完整：跨 seq 时必须先带该轮 user message，再带该轮 sections。
3. 命中记忆块时立即截断更早历史，降低成本并保持稳定。

### 1.2 预算规则

1. `modelWindow = AI_MODEL_CONTEXT_WINDOW`
2. `targetBudget = floor(modelWindow * 0.85)`
3. 预留项：本轮 `context message + user message + latest tool result/error`
4. 构造结果必须不超过 `targetBudget`

文本与 token 换算预估规则（工程近似，按保守估计）：

1. 不区分内容类型，仅按 UTF-8 字符类别估算。
2. 设 `singleByteChars` 为单字节字符数（常见 ASCII），`multiByteChars` 为多字节字符数。
3. `contentTokens ~= ceil(singleByteChars / 3.2) + ceil(multiByteChars / 1.15)`。
4. 单条消息估算：`固定开销(role+header) + contentTokens`。
5. 总量估算后再加安全裕量 15%~22%，避免估算误差导致超窗。

### 1.3 上下文拼装顺序

拼装流程（先必选、再回溯）：

1. 先放必选内容：`system -> context_message -> 本轮新 user`。
2. 若上轮最后为未闭环 tool（如 `length` 截断导致未拿到完整结果），本轮需优先补齐该 tool 的可用响应；若无可用响应，则注入该 tool 的结构化错误补偿（来源于 section 状态）。
3. 再进行常规历史回溯装箱。
4. 计算剩余预算：`remaining = targetBudget - requiredCost`。
5. 若 `remaining < 0`：
	- 优先保留 `system + 本轮新 user`；
	- `context_message` 进行限长裁剪（仍超限则降级为最小提示）。
6. 若 `remaining >= 0`：
	- 从新到旧回溯历史；
	- 以 message 轮次为单位装入（每轮 `usermsg -> sections`）；
	- 命中 `memory_summary` 即停止继续向更早历史回溯。

1. system prompt
2. 本轮 context message（仅请求期注入，不持久化）
3. 本轮 user message
4. 历史（new -> old）
5. 命中 memory summary 后终止

历史回溯粒度：

1. 单位是 message 轮次（`usermsg + sections`）
2. 同一轮内顺序：`usermsg -> sections`，并严格保持 section 的历史顺序（按 `sub_seq` 升序），不重排。

说明：

1. `context_message` 每次拼装仅 1 条，位置固定在“本轮新 user message”之前。
2. `[new]` 标记本次请求新增内容，`[history]` 标记历史回放内容。

给模型的 `messages` 结构（建议，已融合拼装示意）：

```json
[
	{ "role": "system", "content": "..." },
	{ "role": "user", "content": "[SRC seq=120 subSeq=0 kind=user] 用户问：先定位超时原因" },
	{ "role": "assistant", "content": "[SRC seq=120 subSeq=1 kind=reasoning] ..." },
	{ "role": "assistant", "content": "[SRC seq=120 subSeq=2 kind=tool] tool=run_query state=completed ..." },
	{ "role": "user", "content": "[SRC seq=121 subSeq=0 kind=user] 用户问：继续给修复方案" },
	{ "role": "assistant", "content": "[SRC seq=121 subSeq=1 kind=memory_summary] range_from=100/1 range_to=118/4 prev_summary_at=96/2 summary=..." },
	{ "role": "user", "content": "[CTX] target=修复支付回调超时; timezone=Asia/Shanghai; local_time=2026-04-12T10:30:00+08:00" },
	{ "role": "user", "content": "<本轮新用户输入>" }
]
```

补充：现有实现中，`context_message` 的插入点是“最后一条 user 消息之前”（即本轮新 user 之前）。

### 1.4 tool 约束

1. 非最新且未完成的 tool section 不带入。
2. 若最新 section 是 tool，则必须带该结果。
3. 若无可用结果，必须注入结构化错误结果：`tool_name/state/error_code/error_message/seq/sub_seq`。

### 1.5 来源标记

模型可见内容统一带来源头：

`[SRC seq=<n> subSeq=<m> kind=<k>]`

`kind` 取值：`user/reasoning/content/tool/memory_summary`。

说明：

1. tool 错误结果不单独建 `kind`，统一使用 `kind=tool`，并在内容中带 `state=error`、`error_code`、`error_message`。
2. `kind=memory_summary` 必须固定附带：`range_from(seq/subSeq)`、`range_to(seq/subSeq)`、`prev_summary_at(seq/subSeq, 可空)`。
3. 区间语义采用闭区间 `[from, to]`，表示摘要覆盖 `from` 到 `to` 的全部历史内容（含两端）。
4. `prev_summary_at` 表示本摘要复用的上一个摘要落点；若为空，表示未复用旧摘要。
---

## 2. message 表与 section 表描述

## 2.1 message 表（核心）

用途：保存每轮用户输入与会话主目标快照。

关键字段：

1. `session_id`
2. `seq`
3. `context_path`
4. `usermsg`
5. `target`（可选，`VARCHAR(1024)`，表示当前 `session + context_path` 的主要目标）
6. `created_at`

约束与语义：

1. `target` 最大 1K 字符。
2. `target` 可空。
3. message 表是按轮次追加的；同一 `session_id + context_path` 必然对应多条不同 `seq` 记录，因此可存在多个 `target` 快照。
4. 读取“当前目标”时，取 `seq` 最大且 `target` 非空的那条。
5. 构造本轮 context message 时，需要注入该 `target`（若存在）。

建议索引：

1. `(session_id, context_path, seq)`
2. `(session_id, context_path, target)`（可选）

## 2.2 section 表（核心）

用途：保存 assistant 输出分段与记忆摘要落点。

关键字段：

1. `session_id`
2. `parent_seq`
3. `sub_seq`
4. `context_path`
5. `type`（`reasoning/content/tool`）
6. `completed`
7. `last_chunk_index`
8. `reasoning/content/toolname/toolargs/toolrsp/tool_execution_state/error`

记忆字段：

1. `memory_summary_text`
2. `memory_range_from_seq`
3. `memory_range_from_sub_seq`
4. `memory_range_to_seq`
5. `memory_range_to_sub_seq`
6. `memory_prev_summary_seq`
7. `memory_prev_summary_sub_seq`
8. `memory_updated_at`

约束：

1. `memory_summary_text` 非空时，`memory_range_from_seq` 与 `memory_range_to_seq` 必填。
2. `memory_range_from_seq <= memory_range_to_seq`。
3. `memory_range_to` 不能晚于当前 `(parent_seq, sub_seq)`。

建议索引：

1. `(session_id, context_path, parent_seq, sub_seq)`
2. `(session_id, context_path, memory_range_from_seq, memory_range_from_sub_seq)`

---

## 3. 工具作用与参数描述

## 3.1 `memory_summarize_to_section`

作用：

1. 以目标 `seq/subSeq` 为终点生成前向记忆摘要（包含目标 section 本身）。
2. 写入目标 section 的 memory 字段。
3. 同步更新当前 `session + context_path` 的 `target`（写入 message 表最新快照）。 
4. TOOLRSP 仅返回摘要元数据；摘要正文写入 view snapshot，避免干扰后续上下文拼装。

入参：

1. `targetSeq: number`（必填）
2. `targetSubSeq: number`（必填）
3. `maxTokensOverride?: number`
4. `reason?: string`

出参：

1. `success: boolean`
2. `written: boolean`
3. `range: { fromSeq, fromSubSeq, toSeq, toSubSeq }`
4. `reusedPreviousSummaryAt?: { seq, subSeq }`
5. `targetUpdated?: boolean`
6. `estimatedTokens: { input, output, budget }`（含义：摘要输入估算 token、摘要输出估算 token、本次可用预算 token）
7. `stoppedBy: budget_limit | memory_hit | history_start`
8. `error?: { code, message }`

## 3.2 `memory_query_before_section`

作用：

1. 查询某个 section 及其之前范围内的记忆块。
2. 命中更早记忆块即终止回溯。
3. 查询预算上限为模型窗口 30%。

入参：

1. `startSeq: number`（必填）
2. `startSubSeq?: number`
3. `maxItems?: number`（默认 `20`）

出参：

1. `success: boolean`
2. `startAt: { seq, subSeq }`
3. `budget: { maxTokens, usedTokens, ratio }`
4. `items: Array<{ summary, range, source, prevSummaryAt?, updatedAt? }>`
5. `stoppedBy: budget_limit | memory_hit | history_start | item_limit`
6. `error?: { code, message }`

## 3.3 通用错误码

1. `MEMORY_TARGET_NOT_FOUND`
2. `MEMORY_INVALID_RANGE`
3. `MEMORY_BUDGET_EXCEEDED`
4. `MEMORY_WRITE_FAILED`
5. `MEMORY_QUERY_FAILED`
6. `MEMORY_CONTEXT_MISMATCH`
