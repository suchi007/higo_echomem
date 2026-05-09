# SubAgent Message/Section Query 接口设计

## 1. 背景与问题

当前 `sub_agent.launch / sub_agent.status / sub_agent.await` 已覆盖“发起、查状态、等待结果”，但缺少一个**内容查询接口**，用于在异步执行后拉取子代理上下文中的最终 message/section 内容。

实际问题：

1. 调用方在超时或断线后，无法方便地按 `context_path` 回捞最终内容。
2. 某些场景只需要“摘要边界以内”的最近内容，不希望完整导出全量 section。
3. 当查询范围内存在 section summary 时，应在 summary 处截断，避免无意义的大量历史输出。

---

## 2. 目标与非目标

### 2.1 目标

1. 新增 capability 查询方法：`sub_agent.query`。
2. 按 `context_path` 拉取对应上下文的 message/section 内容。
3. 支持“summary 截断导出”策略：
   - 倒序回溯时一旦命中 summary section，停止更早内容导出。
4. 支持运行中查询（返回当前可见内容）与完成后查询（返回最终内容）。
5. 支持按 section 类型过滤，默认仅返回 `content` 类型 section。

### 2.2 非目标

1. 不改变现有 `sub_agent.launch/status/await` 协议语义。
2. 不做全文检索（关键词搜索）能力。
3. 不在本次引入跨 session 或跨 context_path 查询。

---

## 3. 接口概览

新增 RPC 方法：

- `POST /v1/capabilities/rpc/sub_agent.query`

请求体继续沿用统一 envelope：

```json
{
  "request_id": "req-query-001",
  "params": {
    "context_path": "/sub-agent/capability-task-1",
    "section_types": ["content"],
    "message_limit": 10,
    "section_limit": 50,
    "summary_stop": true,
    "include_running": true
  }
}
```

---

## 4. 参数定义

### 4.1 必填

- `context_path: string`
  - 需要是当前会话下可访问的上下文路径

### 4.2 可选

- `message_limit: number`
  - 默认：`10`
  - 范围：`1 ~ 100`
- `section_limit: number`
  - 默认：`50`
  - 范围：`1 ~ 1000`
  - 含义：查询结果中 section 总数上限（全局，不按单条 message 切分）
- `section_types: string[]`
  - 默认：`["content"]`
  - 允许值：`content | reasoning | tool`
  - 行为：仅返回类型命中的 section
- `summary_stop: boolean`
  - 默认：`true`
  - `true`：命中 summary 即停止更早内容导出
  - `false`：不启用 summary 截断
- `include_running: boolean`
  - 默认：`true`
  - `true`：运行中也返回当前可见内容
  - `false`：若仍 running 则返回 `SUB_AGENT_NOT_READY`

---

## 5. 响应定义

```json
{
  "ok": true,
  "request_id": "req-query-001",
  "result": {
    "query_context_path": "/sub-agent/capability-task-1",
    "applied_section_types": ["content"],
    "truncated_by_summary": true,
    "summary_stop_anchor": {
      "seq": 119,
      "sub_seq": 3,
      "summary_source": "memory_summary_text",
      "summary_preview": "..."
    },
    "has_more_before": true,
    "messages": [
      {
        "seq": 123,
        "created_at": "2026-05-09T12:00:00.000Z",
        "status": "completed",
        "usermsg": "...",
        "sections": [
          {
            "sub_seq": 1,
            "type": "reasoning",
            "completed": true,
            "reasoning": "...",
            "content": null,
            "toolname": null,
            "tool_execution_state": null,
            "has_summary": false,
            "summary": null
          }
        ]
      }
    ]
  }
}
```

返回体排布约定：

1. 先返回 summary 相关字段（`truncated_by_summary`、`summary_stop_anchor`、`has_more_before`）。
2. 再返回 `messages`。
3. `messages` 按时间从旧到新排列，便于调用方直接顺序渲染。

---

## 6. summary 判定与截断规则

倒序遍历 message/section 时，按以下优先级判定“当前 section 携带 summary”：

1. `sections.memory_summary_text` 非空。
2. `sections.view_state` JSON 中存在 `summary` 且非空字符串。
3. `sections.toolrsp` JSON 中存在 `summary` 且非空字符串。

命中后行为（`summary_stop=true`）：

1. 当前命中的 section 仍包含在返回中。
2. 立即停止更早 message/section 的导出。
3. 标记：
   - `truncated_by_summary=true`
   - `summary_stop_anchor` 填充命中点信息。

未命中 summary：

- 在达到 `message_limit` 后停止，`truncated_by_summary=false`。

类型过滤与 summary 截断的顺序：

1. 先按 `section_types` 过滤候选 section（默认仅 `content`）。
2. 以 `message_limit + section_limit` 双重限制控制返回规模。
3. 再在过滤后的 section 集合上执行 summary 判定。
4. 命中 summary 时按既有规则截断。

双重限制规则：

1. `message_limit`：最多返回多少条 message。
2. `section_limit`：所有返回 message 的 section 总数上限。
3. 不在单条 message 内做 section 截断，避免信息断裂。
4. 若继续加入更旧 message 会导致超出 `section_limit`，则停止更早导出。

---

## 7. 查询流程

### 7.1 授权与归属校验

1. 通过 capability auth 得到当前 `sessionId + contextPath`。
2. 校验 `params.context_path` 为合法路径且属于当前会话可访问范围。
3. 若 `params.context_path` 与当前会话不匹配或不存在，返回 `404`。

### 7.2 数据读取

1. 使用 `params.context_path` 作为目标上下文路径。
2. 查询 `messages`（该 `sessionId + context_path`），按 `seq DESC`，取 `message_limit` 范围（内部可多取用于 summary 截断判断）。
3. 批量查询这些 message 的 `sections`，按 `(parent_seq DESC, sub_seq ASC)`。
4. 根据 `section_types` 过滤 section（默认 `content`）。
5. 按 `message_limit + section_limit` 双重阈值控制输出规模（不拆分单条 message 的 section）。
6. 在过滤结果上执行 summary 判定与截断。
7. 输出阶段将 message 列表重排为 `seq ASC`（从旧到新），并将 summary 字段放在 `messages` 之前。

### 7.3 运行中行为

- 若目标 `context_path` 正在持续写入且 `include_running=true`：返回当前已落库内容。
- 若目标 `context_path` 正在持续写入且 `include_running=false`：返回 `SUB_AGENT_NOT_READY`。

---

## 8. 错误码

- `SUB_AGENT_CONTEXT_PATH_REQUIRED`：缺少 `context_path`
- `SUB_AGENT_CONTEXT_NOT_FOUND`：context_path 不存在或非当前会话可访问
- `SUB_AGENT_NOT_READY`：运行中且禁止返回中间内容
- `SUB_AGENT_QUERY_INVALID`：参数非法（limit 越界、section_types 非法值等）
- `CAP_METHOD_NOT_ALLOWED`：方法未授权

---

## 9. 与现有接口关系

调用链建议：

1. `sub_agent.launch` -> 返回 `target_context_path`
2. `sub_agent.status` -> 快速轮询状态
3. `sub_agent.await` -> 阻塞等待完成（可超时）
4. `sub_agent.query` -> 以 `context_path` 拉取 message/section 内容（支持 summary 截断）

说明：

- `status` 解决“知道是否完成”。
- `await` 解决“等待完成”。
- `query` 解决“按上下文路径获取最终或当前内容”。

---

## 10. help 文档改造

需同步在 capability help 中增加：

1. 路由：`rpc.sub_agent.query`
2. 能力详情：`sub_agent.query`
3. quick_start 文案升级为四步：
   - launch -> status/await -> query
4. 在 `sub_agent.launch` 响应示例中增加：
   - `query_method: sub_agent.query`
  - `query_path: /v1/capabilities/rpc/sub_agent.query`
  - `query_context_path: <launch 返回的 target_context_path>`
5. 在 `sub_agent.query` 参数示例中明确：
  - `section_types` 默认值为 `["content"]`
  - `section_limit` 为全局 section 上限（与 `message_limit` 叠加生效）
  - 如需诊断/调试可显式扩展为多类型。

---

## 11. 兼容性与实现建议

1. 向后兼容：新增方法，不影响既有调用。
2. 存储复用：直接复用现有 `messages/sections` 表，不增加新表。
3. 性能：
   - 使用现有索引 `(session_id, context_path, seq)` 和 sections 复合索引。
   - 控制默认/最大 limit，避免超大响应。
4. 输出控制：
   - 对 `reasoning/content/toolrsp/view_state` 可增加字符截断上限（后续可选）。

---

## 12. 验收标准

1. running 状态可查询到当前已落库内容。
2. completed 状态可查询到最终内容。
3. 在查询范围内命中 summary 时，返回 `truncated_by_summary=true` 并停止更早导出。
4. 未命中 summary 时，按 `message_limit` 生效。
5. help 能完整引导 `launch/status/await/query` 全流程。
6. 不传 `section_types` 时，仅返回 `content` 类型 section。
7. 传入多个 `section_types` 时，仅返回命中类型，且 summary 截断逻辑仍正确。
8. 返回体中 summary 字段位于 `messages` 之前，且 `messages` 顺序为从旧到新。
9. `message_limit + section_limit` 双阈值生效，且单条 message 不发生 section 截断。
