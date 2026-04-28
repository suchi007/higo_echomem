# Sub-Agent 专用结论工具与防循环约束设计

## 1. 背景与问题

当前 `sub_agent` 的 `conclusion` 主要来自子上下文流式文本拼接（增量 `content/reasoning` + fallback 组合），存在以下问题：

1. 结论边界不稳定：模型可能输出大量中间过程，最终结论难以结构化提取。
2. 语义不确定：没有明确“结论提交动作”，外层只能推测哪一段是最终结论。
3. 循环风险：子代理可继续调用 `sub_agent`，如果目标 `context_path` 指向同级或上级，容易形成递归回路。
4. 根上下文误用：用于“提交子代理结论”的工具在根上下文（`/`）没有实际意义，容易被错误调用。

## 2. 目标

1. 为子代理执行链路提供一个“显式提交最终结论”的工具。
2. 在提示词和执行层同时约束：根上下文不应调用该工具。
3. 对 `sub_agent` 增加层级防护：禁止调用同级或上级 `context_path`。
4. 保持现有 API 兼容：不破坏 `sub_agent` 现有入参/出参。

## 3. 非目标

1. 本阶段不改动消息表结构。
2. 本阶段不引入新的前端交互面板。
3. 本阶段不移除流式结论 fallback（仅降低其优先级）。

## 4. 总体方案

### 4.1 新增工具：`sub_agent_submit_conclusion`

定义一个仅用于子代理上下文的内置工具，职责是“提交最终结论并结束归档语义”。

- 工具名：`sub_agent_submit_conclusion`
- 分组：建议沿用 `planner_state`（可减少上下文迁移成本）
- 意图：显式声明“下面这份内容就是子代理最终结论”

建议参数：

```json
{
  "type": "object",
  "properties": {
    "conclusion": {
      "type": "string",
      "description": "子代理最终结论，要求可直接被父代理复用。"
    },
    "summary": {
      "type": "string",
      "description": "可选，结论的简短摘要。"
    },
    "confidence": {
      "type": "number",
      "description": "可选，结论置信度，范围 0~1。"
    }
  },
  "required": ["conclusion"]
}
```

建议返回：

```json
{
  "success": true,
  "accepted": true,
  "context_path": "/sub-agent/planner",
  "conclusion_length": 248
}
```

### 4.2 结论采集优先级

子代理结果汇总改为以下优先级：

1. 首选：`sub_agent_submit_conclusion.conclusion`
2. 次选：流式拼接文本（当前逻辑）
3. 兜底：`SectionStreamCollector.buildCombinedText()`

即：显式工具提交一旦出现，覆盖当前“猜测式拼接”结果。

### 4.3 根上下文禁用策略

`sub_agent_submit_conclusion` 在根上下文（`context_path = "/"`）没有业务意义。

采用“双层保护”：

1. 提示词层：明确声明根上下文禁止调用。
2. 执行层：若在根上下文调用，直接报错并返回 `AGENT_003`。

建议错误文案：
- `AGENT_003: sub_agent_submit_conclusion is only valid in sub-agent context, not root context`。

### 4.4 结束时结论检查与提醒消息

在子代理对话结束（收到 `done`）时，增加一次“结论提交完整性检查”。

规则：

1. 若已检测到 `sub_agent_submit_conclusion` 且 `conclusion` 非空：
  - 正常结束，不追加提醒消息。
2. 若未检测到结论提交（或 `conclusion` 为空）：
  - 在该子 `context_path` 下自动追加一条 assistant message，明确提醒调用 `sub_agent_submit_conclusion`。

提醒消息建议文案：

```text
检测到当前子任务已结束，但尚未提交最终结论。
请调用工具 sub_agent_submit_conclusion，并提供 conclusion 字段后再结束。
```

说明：

- 该提醒消息属于“流程约束提示”，不替代最终结论。
- 提醒消息应保证幂等（同一轮只追加一次），避免重复刷屏。

### 4.5 sub_agent 内存字段定义（运行时）

本设计中的 `conclusion` 不是新增数据库列，而是 `sub_agent` 执行过程中的运行时内存字段。

建议在 `sub_agent` 执行上下文维护以下内存态：

1. `conclusion_submitted: boolean`
  - 是否已检测到 `sub_agent_submit_conclusion` 且提交了有效结论。
2. `conclusion_text: string | null`
  - 最终结论正文，优先取 `sub_agent_submit_conclusion.conclusion`。
3. `conclusion_summary: string | null`
  - 可选摘要，对应工具参数 `summary`。
4. `conclusion_confidence: number | null`
  - 可选置信度，对应工具参数 `confidence`。
5. `conclusion_submit_sub_seq: number | null`
  - 记录结论提交所在 section 的 `sub_seq`，用于追踪。
6. `conclusion_reminder_sent: boolean`
  - done 阶段是否已发送“请调用 `sub_agent_submit_conclusion`”提醒（幂等开关）。
7. `subagent_caller_path: string`
  - 当前调用方 `context_path`（策略校验输入）。
8. `subagent_target_path: string`
  - 本次目标 `context_path`（策略校验输入）。
9. `policy_block_reason: string | null`
  - 若被策略拦截，记录原因（如 `SELF_CALL_FORBIDDEN`、`SIBLING_FORBIDDEN`、`ANCESTOR_FORBIDDEN`）。

生命周期说明：

- 作用域：单次 `sub_agent` 工具调用。
- 持久化：不新增 message/section 表字段，不作为结构化列落库。
- 可观测性：可通过现有 tool section 的 `toolargs/toolrsp/view_snapshot` 间接回放与诊断。

## 5. sub_agent 防循环约束（核心）

## 5.1 术语

- 当前上下文：`caller_path`（当前正在执行工具调用的上下文）
- 目标上下文：`target_path`（本次 `sub_agent` 想启动的 `context_path`）

## 5.2 约束规则

### 规则 A：禁止自调用

- `target_path == caller_path` 时拒绝。

### 规则 B：禁止上级调用

- `target_path` 是 `caller_path` 的祖先路径时拒绝。
- 例如：
  - caller=`/a/b`，target=`/a` -> 拒绝
  - caller=`/a/b`，target=`/` -> 拒绝

### 规则 C：禁止同级调用

- `target_path` 与 `caller_path` 同父级但不同名时拒绝。
- 例如：
  - caller=`/a/b`，target=`/a/c` -> 拒绝

### 规则 D：仅允许“向下”调用（严格子级）

- 当 `caller_path != "/"` 时，仅允许：
  - `target_path` 以 `caller_path + "/"` 为前缀。
- 例如：
  - caller=`/a/b`，target=`/a/b/c` -> 允许
  - caller=`/a/b`，target=`/a/b/c/d` -> 允许

### 规则 E：根上下文特例

- 当 `caller_path == "/"` 时，可调用任意非根绝对路径（如 `/sub-agent/x`），但不允许 `target_path == "/"`。

## 5.3 校验顺序

1. 路径规范化与合法性（绝对路径、无 `..`、无空段、长度上限）
2. 规则 A/E（快速挡板）
3. 规则 B/C/D（层级关系校验）
4. 并发锁校验（已有 `CONTEXT_BUSY`）

## 6. 提示词改造

## 6.1 根上下文提示词（新增）

在根上下文系统提示词增加：

1. `sub_agent_submit_conclusion` 仅供子代理上下文使用，根上下文不得调用。
2. 根上下文若需要子任务结论，应通过 `sub_agent` 工具触发子上下文并读取其返回 `conclusion`。

建议文案（示例）：

```text
Do not call sub_agent_submit_conclusion in root context (/).
This tool is only for sub-agent contexts to explicitly submit their final conclusion.
In root context, use sub_agent to delegate and read returned conclusion.
```

## 6.2 子上下文提示词（新增）

在子上下文系统提示词增加：

1. 在任务完成前，调用一次 `sub_agent_submit_conclusion` 提交最终结论。
2. 提交后不再重复提交。
3. 若仍需调用 `sub_agent`，仅允许调用当前上下文的严格子路径。

建议文案（示例）：

```text
Before finishing, call sub_agent_submit_conclusion exactly once with the final conclusion.
Never call sub_agent with a sibling or ancestor context_path.
Only call deeper child paths under current context_path.
```

## 7. 代码落点（建议）

1. 新工具实现：
   - `dev/service/backend/src/modules/session/tools/builtins/sub-agent-submit-conclusion.tool.ts`
2. 工具注册：
   - `dev/service/backend/src/modules/session/tools/builtins/index.ts`
3. 子代理执行器改造（采集优先级 + 层级校验）：
   - `dev/service/backend/src/modules/session/tools/builtins/sub-agent.tool.ts`
4. 工具定义文档：
   - `design/backend/tool-define.md`

## 8. 错误码与可观测性

新增错误码建议：

1. `AGENT_003`：结论提交工具在根上下文调用（无效上下文）
2. `AGENT_004`：`sub_agent` 目标上下文非法（同级/上级/自调用）

建议在 `tool_result` 快照中加入：

```json
{
  "policy_check": {
    "caller_path": "/a/b",
    "target_path": "/a/c",
    "allowed": false,
    "reason": "SIBLING_OR_ANCESTOR_NOT_ALLOWED"
  }
}
```

用于前端与日志快速定位策略拦截原因。

## 9. 兼容性与迁移

1. 对外 `sub_agent` 出参保持不变：`{ success, context_path, conclusion }`。
2. 若子代理未调用结论工具，保持旧 fallback 行为，避免一次性破坏历史能力。
3. 灰度策略：
   - Phase 1：仅打日志 + 提示词引导
   - Phase 2：执行层软拦截（告警 + 可配置放行）
   - Phase 3：执行层硬拦截（默认拒绝）

## 10. 验收标准

1. 根上下文调用 `sub_agent_submit_conclusion` 必失败，返回 `AGENT_003`。
2. 子上下文调用 `sub_agent_submit_conclusion` 成功，父级 `sub_agent` 返回结论优先使用该值。
3. 在子上下文中，`sub_agent` 调用同级或上级路径必失败，返回 `AGENT_004`。
4. 在子上下文中，`sub_agent` 调用严格子路径成功。
5. 未调用结论工具时，`conclusion` 仍能由旧逻辑回退生成。
6. 子代理流结束时，如未提交 `sub_agent_submit_conclusion`，会自动追加一条提醒 message。

## 11. 测试用例（最小集）

1. `caller=/`，调用 `sub_agent_submit_conclusion` -> `AGENT_003`
2. `caller=/planner`，提交结论 -> success
3. `caller=/planner/a`，`target=/planner` -> `AGENT_004`
4. `caller=/planner/a`，`target=/planner/b` -> `AGENT_004`
5. `caller=/planner/a`，`target=/planner/a/b` -> success
6. `caller=/`，`target=/sub-agent/research` -> success
7. 子上下文流 `done` 时未出现 `sub_agent_submit_conclusion` -> 自动产生 1 条提醒 message
8. 子上下文已提交非空 conclusion 后 `done` -> 不产生提醒 message

## 12. 风险与缓解

1. 风险：模型忘记调用结论工具。
   - 缓解：子上下文提示词强约束 + fallback 保底。
2. 风险：历史流程依赖“跨层级调用”。
   - 缓解：灰度开关，先观察日志再硬拦截。
3. 风险：路径语义与前端约定不一致。
   - 缓解：在 API 文档与工具定义文档同步示例路径与校验规则。

## 13. 后续实施顺序

1. 文档先行（本文件 + `tool-define.md` 补充）
2. 实现 `sub_agent_submit_conclusion` 工具
3. 改造 `sub_agent` 采集优先级与层级校验
4. 增加单元测试与集成测试
5. 灰度发布并观察 `AGENT_003/004` 命中率
