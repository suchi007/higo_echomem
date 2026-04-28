# Sub-Agent View Snapshot 输出格式说明

本文档描述 `sub_agent` 工具相关的 view snapshot 输出类型、字段结构与触发时机，供联调与评审使用。

## 1. 协议总览

在工具流（tool stream）中，view snapshot 统一挂在事件负载中：

- `eventType = update` 或 `eventType = state`
- 负载字段：`view_snapshot`

统一结构：

```json
{
  "version": 1,
  "mime": "text/plain | text/x-ansi | application/json",
  "content": "...",
  "meta": {
    "...": "optional"
  }
}
```

说明：

- `version` 当前固定为 `1`
- `mime` 决定前端渲染策略
- `content` 为主体内容（字符串）
- `meta` 可选，携带阶段/来源等语义信息

## 2. 类型 A：Section 级内容快照（sub-agent 逐段完成）

### 触发时机

- sub-agent 内部 section 流中，某个 `reasoning` 或 `content` section 收到 `completed=true`。
- 每个 section 最多发一次此类快照。

### 原始上报（工具侧）

`sub_agent` 工具通过 `onViewSnapshot` 上报：

```json
{
  "feature": "content_snapshot",
  "mime": "text/plain",
  "content": "<该 section 的完整文本>",
  "meta": {
    "sub_seq": 12,
    "section_type": "reasoning",
    "snapshot_scope": "section"
  }
}
```

### 落到 tool stream 后

被转换为标准 `view_snapshot`：

```json
{
  "version": 1,
  "mime": "text/plain",
  "content": "<该 section 的完整文本>",
  "meta": {
    "sub_seq": 12,
    "section_type": "reasoning",
    "snapshot_scope": "section"
  }
}
```

## 3. 类型 B：Sub-agent 最终结论快照（汇总）

### 触发时机

- sub-agent 流完成后，拼出 `normalizedConclusion`（或 fallback 的 combined text）。

### 原始上报（工具侧）

```json
{
  "feature": "content_snapshot",
  "mime": "text/plain",
  "content": "<最终结论文本>"
}
```

### 落到 tool stream 后

```json
{
  "version": 1,
  "mime": "text/plain",
  "content": "<最终结论文本>"
}
```

## 4. 类型 C：工具参数完整快照（args_ready）

> 这是最近新增的可观测快照，用于在工具参数 JSON 完整后立即可视化。

### 触发时机

- tool section 中 `argsReady` 首次从 `false -> true`。

### 输出（tool stream view_snapshot）

```json
{
  "version": 1,
  "mime": "text/plain",
  "content": "tool: ssh_execute\nstage: args_ready\n\n{\"command\":\"...\"}",
  "meta": {
    "stage": "args_ready",
    "tool_call_id": "call_xxx"
  }
}
```

说明：

- `content` 是可读文本，尾部包含完整参数 JSON。

## 5. 类型 D：工具结果快照（tool_result）

> 这是最近新增的可观测快照，用于工具执行结束后展示结构化结果。

### 触发时机

- 工具执行结束，已得到最终 `finalRsp`。

### 输出（tool stream view_snapshot）

```json
{
  "version": 1,
  "mime": "application/json",
  "content": "{\n  \"tool\": \"ssh_execute\",\n  \"stage\": \"tool_result\",\n  \"success\": true,\n  \"result\": { ... }\n}",
  "meta": {
    "stage": "tool_result",
    "tool_call_id": "call_xxx",
    "success": true
  }
}
```

说明：

- `content` 是 JSON 字符串（已格式化），便于前端直接展示/复制。

## 6. 类型 E：终端屏幕快照（screen_snapshot）

### 触发时机

- 工具侧上报 `feature = screen_snapshot`（例如 SSH 执行流）。
- 或工具流状态切换到 `running/completed` 时，机制层补关键帧。

### 输出（tool stream view_snapshot）

```json
{
  "version": 1,
  "mime": "text/x-ansi",
  "content": "<终端屏幕内容尾部，最多 8KB>"
}
```

说明：

- 内容由 tool-stream-hub 统一裁剪与限频。
- 该类型主要用于终端态回放，不保证逐 section 语义。

## 7. 限频与可见性说明（评审重点）

- view snapshot 由 tool-stream-hub 统一限频（当前最小间隔 5s）。
- 在限频窗口内，多次 snapshot 会以“后到覆盖前到”方式排队，最终发送最近一次。
- 因此“每个 section 都独立可见”不由协议保证，需结合前端聚合展示策略评估。

## 8. 推荐前端渲染分支

- `mime = text/plain`
  - 直接文本渲染。
  - 若 `meta.stage = args_ready`，可标记为“参数已就绪”。
- `mime = application/json`
  - JSON viewer 渲染。
  - 若 `meta.stage = tool_result`，可标记为“工具结果”。
- `mime = text/x-ansi`
  - 终端屏幕渲染组件处理。

---

如需，我可以继续补一份“事件时间线示例”（从 create/append/update/state 到 done 的完整序列），用于你做端到端 review。