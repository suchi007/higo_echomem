# Sub-Agent 工具优化设计（精简版）

## 1. 背景与目标

当前 sub-agent 工具存在三个问题：

1. 仅支持单个 sub-agent 启动，无法并发。
2. 未传 context path 时，缺少“临时 sub-agent”语义约束。
3. sub-agent 返回内容不受约束，容易把长文本回传到上级 agent。
4. 缺少“查询当前子 agent 列表”的能力，父 agent 无法感知已存在的持久子 agent。
5. 与 sub-agent 相关的启动、查询、结果回传若拆成多个工具，容易导致工具数量膨胀。

本设计目标：

1. 支持多个 sub-agent 并发启动。
2. 支持临时 sub-agent（一次性工具启动约束）。
3. 将 sub-agent 返回给上级 agent 的内容约束为短描述和产物路径。
4. 支持查询当前持久 sub-agent 列表，且不返回临时 sub-agent。
5. 将启动、查询、结果回传、帮助查询统一收敛到一个 sub-agent 工具内。

---

## 2. 范围与非目标

范围：

1. sub-agent 工具入参与执行流程。
2. context path 分配与一次性启动约束。
3. sub-agent 输出协议与校验。
4. 当前持久 sub-agent 列表查询能力。
5. 工具内 action 组织方式（launch/list/report/help）。

非目标：

1. 不改用户手动切换 context path 行为。
2. 首版不引入复杂任务队列和优先级调度。
3. 不改模型层协议，仅在工具层做约束和裁剪。
4. 不新增独立“sub-agent 结果回传工具”或独立“帮助工具”。

---

## 3. 术语

1. Primary Agent：当前会话的上级 agent。
2. Sub-Agent Run：一次 sub-agent 执行实例。
3. Ephemeral Context：临时 context path，自动生成，受一次性工具启动约束。
4. Action：同一 sub-agent 工具内部的操作分支。

---

## 4. 总体方案

### 4.0 单工具多 Action 收敛

本设计不再为 sub-agent 相关能力拆分多个工具，而是在同一个 sub-agent 工具下定义多个 action。

建议 action 集合：

1. `launch`：启动一个或多个 sub-agent。
2. `list`：查询当前持久 sub-agent 列表。
3. `report`：sub-agent 向上级 agent 回传短结论与结构化产物。
4. `help`：查询某个 action 的详细用法。

设计原则：

1. 工具 description 保持简短，只描述“用于启动、查询和回传 sub-agent 信息”。
2. 详细参数说明不塞进 description，而由 `help` action 提供。
3. 避免因能力扩展而继续增加工具数量。

### 4.1 并发启动（批量任务）

`launch` action 支持 `tasks[]` 批量提交。每个 task 独立创建 run，调度层并发执行。

控制策略：

1. 全局并发上限：`global_max_parallel_subagents`。
2. 单父会话并发上限：`per_parent_max_parallel_subagents`。
3. 超限任务直接拒绝（首版不排队）。

返回结构拆分为：

1. `accepted[]`：已受理任务（run_id、agent、context_path）。
2. `rejected[]`：拒绝任务（task_id、error_code、message）。

### 4.2 临时 sub-agent（一次性启动）

触发规则：task 未传 `context_path`。

处理规则：

1. 自动生成 context path：`{current_context_path}/@ephemeral/{purpose}-{short_id}`。
2. 为该 context 写入元数据：
   - `launch_mode = ephemeral`
   - `tool_launch_budget = 1`
   - `tool_launch_count = 0`
3. 工具启动前原子校验：`tool_launch_count < tool_launch_budget`。
4. 启动成功后原子递增 `tool_launch_count += 1`。
5. 再次通过 sub-agent 工具启动同 path，返回失败：
   - `SUBAGENT_EPHEMERAL_RELAUNCH_FORBIDDEN`

说明：

1. 一次性约束只针对“工具启动入口”。
2. 用户手动切换到该 context path 不受限制。

### 4.3 结果回传与输出约束（短描述 + 结构化产物）


#### 【等价替代 sub-agent-submit-conclusion 规范】

`report` action 设计为 sub-agent 向上级 agent 回传结论与产物的唯一标准入口，完全等价替代原有 `sub-agent-submit-conclusion` 工具，具备如下能力：

1. **锚点与主流程映射**：
  - `report` action 必须由已存在的 sub-agent run 调用，run_id 为锚点，等价于 sub-agent-submit-conclusion 的 context path 绑定。
  - AGENT_003/005 等主流程原本依赖 sub-agent-submit-conclusion 的结论锚点，全部切换为监听 report action。

2. **两轮保障机制**：
  - 保留“两轮保障”设计：sub-agent 产物必须通过 report action 回传，主流程监听两次（流收集+最终回传）确保结论不丢失。
  - 若 report 未回传，主流程可主动重试或提示补交。

3. **流收集兼容**：
  - section-stream-collector 等流收集器需同步切换为提取 report action 的结论产物，不再依赖 sub-agent-submit-conclusion。

4. **输出协议与校验**：
  - 仅允许短 summary（<=120字）与结构化 artifacts，禁止长文本。
  - 必须包含 environment_id，缺失则判定为无效。
  - schema 校验与 prompt 约束双重保障。

5. **迁移/下线状态（已完成）**：
  - 主流程（AGENT_003/005）与流收集器已切换为 report action 结论锚点。
  - `sub_agent_submit_conclusion` 工具已从后端注册表移除并下线。
  - 文档与帮助信息已同步更新，report 为唯一结论回传入口。

6. **兼容性约束**：
  - 新流程不再提供 `sub_agent_submit_conclusion` 入口；旧调用应统一改为 `sub_agent(action=report)`。
  - 回归测试需覆盖 report 回传、锚点识别、流收集、两轮保障路径。

【注意】report action 的所有行为、产物、校验、流收集、锚点、两轮保障，均需与 sub-agent-submit-conclusion 完全等价，确保主流程无缝切换。


统一子任务输出协议（多环境结构，JSON）：

```json
{
  "status": "success|partial|failed",
  "summary": "<=120字短结论",
  "artifacts": [
    {
      "environment_id": "env-uuid-1",
      "artifacts": [
        { "path": "/workspace/design/root-cause.md" },
        { "path": "/workspace/design/extra.md" }
      ]
    },
    {
      "environment_id": "env-uuid-2",
      "artifacts": [
        { "path": "/workspace/other/result.txt" }
      ]
    }
  ]
}
```

约束说明：

1. `artifacts` 为数组，每个元素为一个 environment 对象，包含 `environment_id` 和该环境下的 `artifacts`（artifact 对象数组）。
2. 每个 artifact 对象必须包含 `path` 字段，后续可扩展 `kind`、元数据等。
3. `environment_id` 必填，且仅在对应环境作用域内解释 path，禁止跨环境消费。
4. 若 artifacts 为空数组或缺少 environment_id，视为非法输出。

三层保障：
1. Prompt 约束：sub-agent 系统提示明确禁止长篇解释。
2. Schema 校验：输出不符合协议视为无效。
3. 长文本结果直接判定为协议不合规并拒绝透传。

上级 agent 仅消费 `summary` 与 `artifacts`，并按 environment 维度隔离产物。

多环境约束：
1. 支持多个沙箱环境，每个 environment_id 下可有多个 artifact。
2. `environment_id + path` 共同构成产物定位键。
3. 若缺少 `environment_id`，该结果视为非法输出，不向上级 agent 透传。

### 4.4 帮助查询（help action）

sub-agent 工具增加 `help` action，用于返回某个 action 的详细使用方法，替代在工具 description 中堆积长说明。

建议行为：

1. `help` 不执行任何副作用操作。
2. 支持查询单个 action，例如 `launch|list|report|help`。
3. 返回内容包括：用途、必填参数、可选参数、示例输入、示例输出、常见错误码。
4. 在工具定义参数中显式声明 `action` 枚举，让模型先知道可用 action；当 action 不明确时应先调用 `help`。

建议工具 description 简化为：

`用于启动、查询、回传 sub-agent 结果；详细参数请用 help action 查询。`

### 4.5 查询当前子 agent 列表（不含临时 agent）

`list` action 提供当前会话下“可复用持久 sub-agent”的查询能力，供上级 agent 决定复用已有上下文还是新建子 agent。

过滤规则：

1. 仅返回 `launch_mode = persistent` 的 sub-agent。
2. 不返回 `launch_mode = ephemeral` 的临时 sub-agent。
3. 仅返回当前父会话可见范围内的 sub-agent。

返回字段建议最小化：

1. `context_path`
2. `agent`
3. `status`：`idle|running|error`
4. `created_at`
5. `last_active_at`
6. `created_by`

用途：

1. 避免重复创建同类持久 sub-agent。
2. 让上级 agent 在批量启动前先感知已存在子上下文。
3. 支持直接复用已存在 sub-agent：提交相同 `context_path` 即继续在该子上下文执行。

---

## 5. 接口草案

### 5.1 输入

```json
{
  "action": "launch",
  "tasks": [
    {
      "task_id": "t1",
      "agent": "Explore",
      "prompt": "...",
      "context_path": "/a/b"
    },
    {
      "task_id": "t2",
      "agent": "Explore",
      "prompt": "..."
    }
  ],
  "wait_mode": "all",
  "timeout_ms": 120000
}
```

当前实现状态（2026-04-30）：

1. `launch`：已实现（支持 `tasks[]`、结构化 view snapshot）。
2. `report`：已实现（支持多 environment 下多 artifact 结构）。
3. `help`：已实现（返回结构化 action 用法）。
4. `list`：已实现（返回当前 planner_state 中登记的 persistent sub-agent；不包含 ephemeral）。

### 5.2 输出
### 5.2.1 launch 动作的 View Snapshot 结构

为支持批量 sub-agent 任务的进展观测与特殊解析，launch 动作的快照（view snapshot）应输出结构化 JSON，聚合每个子任务的核心信息，便于前端或上级 agent 解析。

结构示例：

```json
{
  "batch_id": "launch-20260430-001",
  "created_at": "2026-04-30T10:00:00.000Z",
  "accepted": [
    {
      "task_id": "t1",
      "run_id": "r1",
      "name": "API根因排查",
      "agent": "Explore",
      "context_path": "/a/b",
      "status": "running"
    },
    {
      "task_id": "t2",
      "run_id": "r2",
      "name": "接口用例补全",
      "agent": "Explore",
      "context_path": "/a/b/@ephemeral/research-ab12",
      "status": "success"
    }
  ],
  "rejected": [
    {
      "task_id": "t3",
      "error_code": "SUBAGENT_CAPACITY_EXCEEDED",
      "message": "并发上限不足"
    }
  ]
}
```

字段说明：

- `batch_id`：本次 launch 批次唯一标识。
- `created_at`：批次创建时间。
- `accepted[]`：已受理的子任务列表。
  - `task_id`：任务标识。
  - `run_id`：子 agent 执行实例标识。
  - `name`：任务名称（可由前端/调用方传入或自动生成）。
  - `agent`：子代理名称（默认 `Explore`）。
  - `context_path`：子 agent 上下文路径。
  - `status`：当前状态（idle|running|success|failed|partial）。
- `rejected[]`：被拒绝的任务及原因。
  - `task_id`：任务标识。
  - `error_code`：错误码。
  - `message`：错误信息。

该结构便于前端批量渲染、状态聚合、特殊解析与后续扩展。

```json
{
  "action": "launch",
  "accepted": [
    { "task_id": "t1", "run_id": "r1", "agent": "Explore", "context_path": "/a/b" },
    { "task_id": "t2", "run_id": "r2", "agent": "Explore", "context_path": "/a/b/@ephemeral/research-ab12" }
  ],
  "rejected": [],
  "results": [
    {
      "task_id": "t1",
      "run_id": "r1",
      "status": "success",
      "summary": "已定位根因，见 artifacts。",
      "artifacts": [
        {
          "environment_id": "6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0e",
          "artifacts": [
            { "path": "/workspace/design/backend/root-cause.md" },
            { "path": "/workspace/design/backend/extra.md" }
          ]
        },
        {
          "environment_id": "6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0f",
          "artifacts": [
            { "path": "/workspace/other/result.txt" }
          ]
        }
      ]
    }
  ]
}
```

### 5.3 列表查询接口

建议为同一工具增加 `action` 分支，支持 `launch`、`list`、`report`、`help` 四类操作。

查询输入：

```json
{
  "action": "list"
}
```

查询输出：

```json
{
  "items": [
    {
      "context_path": "/@sub/research/api",
      "agent": "Explore",
      "status": "idle",
      "created_at": "2026-04-30T10:00:00.000Z",
      "last_active_at": "2026-04-30T10:02:10.000Z",
      "created_by": "tool"
    }
  ]
}
```

说明：

1. `list` 结果不包含 ephemeral context。
2. `list` 仅是查询，不触发启动预算检查。

### 5.4 结果回传接口

sub-agent 完成任务后，调用 `report` action 将短结论与结构化产物回传给上级 agent。


回传输入：

```json
{
  "action": "report",
  "run_id": "r1",
  "status": "success",
  "summary": "已完成接口排查，根因明确。",
  "artifacts": [
    {
      "environment_id": "6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0e",
      "artifacts": [
        { "path": "/workspace/design/backend/root-cause.md" },
        { "path": "/workspace/design/backend/extra.md" }
      ]
    },
    {
      "environment_id": "6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0f",
      "artifacts": [
        { "path": "/workspace/other/result.txt" }
      ]
    }
  ]
}
```

回传输出：

```json
{
  "accepted": true
}
```

约束：

1. `report` 只能由已存在的 sub-agent run 调用。
2. `report` 只接受短结果协议，不接受长篇正文。
3. `report` 是 sub-agent 到上级 agent 的唯一标准回传入口。

### 5.5 帮助查询接口

帮助输入：

```json
{
  "action": "help",
  "target_action": "launch"
}
```

帮助输出：

```json
{
  "action": "launch",
  "summary": "批量启动一个或多个 sub-agent。",
  "required": ["tasks"],
  "optional": ["wait_mode", "timeout_ms"],
  "examples": [
    {
      "input": {
        "action": "launch",
        "tasks": [{ "task_id": "t1", "agent": "Explore", "prompt": "..." }]
      }
    }
  ]
}
```

实现约束补充：

1. `target_action` 允许值：`launch|report|help|list`。
2. 若 `target_action` 非法，返回 `SUBAGENT_HELP_TARGET_INVALID`。
3. `list` 返回的数据源为当前 context 的 planner_state 注册表（工具上下文持久化数据）。

---

## 6. 数据与状态设计

建议在 sub-agent run 或上下文元数据中增加：

1. `launch_mode`：`persistent|ephemeral`
2. `tool_launch_budget`：整数，ephemeral 固定 1
3. `tool_launch_count`：整数
4. `parent_session_id`
5. `parent_context_path`
6. `created_by`：`tool|user`
7. `agent`
8. `last_active_at`
9. `status`：`idle|running|error`
10. `environment_id`：sub-agent 当前绑定的环境 ID（可空；无环境时为空）
11. `run_id`

并为 `(session_id, context_path)` 提供原子更新能力，避免并发重复启动穿透预算。

---

## 7. 错误码

1. `SUBAGENT_CAPACITY_EXCEEDED`：并发上限不足。
2. `SUBAGENT_EPHEMERAL_RELAUNCH_FORBIDDEN`：临时 context 二次工具启动被拒绝。
3. `SUBAGENT_OUTPUT_SCHEMA_INVALID`：输出不符合协议。
4. `SUBAGENT_TIMEOUT`：执行超时。
5. `SUBAGENT_TASK_INVALID`：task 参数非法。
6. `SUBAGENT_ARTIFACT_ENVIRONMENT_MISSING`：结果缺少根级 `environment_id`。
7. `SUBAGENT_REPORT_RUN_NOT_FOUND`：回传结果对应的 run 不存在。
8. `SUBAGENT_HELP_TARGET_INVALID`：help 查询的 action 不存在。

---

## 8. 落地顺序（建议）

### Phase 1

1. 支持 `tasks[]` 并发受理。
2. 增加并发上限控制与拒绝返回。

### Phase 2

1. 增加 ephemeral context 自动生成。
2. 增加一次性启动预算与原子校验。

### Phase 3

1. 上线输出 schema 校验与裁剪。
2. 增加 `report` action，统一结果回传入口。
3. 上级消费层只透出 `summary/artifacts`。
4. 强制根级 `environment_id` 必填。

### Phase 4

1. 增加 `list` 查询动作。
2. 仅暴露 persistent sub-agent，隐藏 ephemeral sub-agent。

### Phase 5

1. 增加 `help` action。
2. 收缩工具 description，仅保留简短职责说明。

---

## 9. 验收标准

1. 一次调用可并发启动 N 个 sub-agent，返回 `accepted/rejected` 明细。
2. 不传 context path 自动生成 ephemeral path。
3. 同一个 ephemeral path 二次工具启动必然失败（用户切换不受限）。
4. 上级 agent 看到的 sub-agent 输出只有短结论和产物路径。
5. 压测下无重复穿透一次性预算（原子校验生效）。
6. `list` 操作只能返回 persistent sub-agent，不返回 ephemeral sub-agent。
7. 结果若缺少根级 `environment_id`，输出校验失败并拒绝透传。
8. sub-agent 结果回传统一经过 `report` action，不依赖额外工具。
9. `help` action 可返回任一 action 的详细使用方式，工具 description 可保持简短。

---

## 10. 风险与缓解

1. 并发过高导致资源抖动。
   - 缓解：双层并发上限 + 直接拒绝。
2. 输出约束被模型偏离。
   - 缓解：schema 校验 + 后处理裁剪。
3. 一次性预算并发竞争。
   - 缓解：数据库原子更新或行级锁语义。
