# 工具独立交互流实施设计（临时稿）

## 1. 背景与目标

基于当前接口定义，工具交互从会话消息主流中拆分，形成独立通道：

1. 消息主流接口：GET /sessions/{sessionId}/streaming
2. 工具输出流接口：GET /sessions/{sessionId}/tool-streaming
3. 工具输入接口：POST /sessions/{sessionId}/tool-input

本设计用于指导后续实施，目标是：

1. tool 的中间输出不再通过 message SSE 推送。
2. tool 的实时输出只通过 tool-streaming 推送。
3. tool-input 按 subSeq 精确路由输入。
4. 支持 event_index 续传及回放降级（合并回补后继续 append）。
5. 保持 message section 的 toolrsp 语义为“最终结果快照”。
6. 工具输入/输出链路保持实时流式，xterm-headless 仅用于回放合并与最终结果整理。

---

## 2. 范围与非目标

### 2.1 范围

1. 后端工具流发布与订阅机制。
2. 工具输入路由机制（基于 subSeq）。
3. 回放索引与合并降级策略。
4. 与现有 AI Handler、ToolExecutor、Section 存储的衔接。

### 2.2 非目标

1. 不做跨进程共享的可靠消息总线。
2. 不做长期历史归档（只保留短期回放窗口）。
3. 不改变模型推理主流程。

---

## 3. 术语与语义约束

1. message SSE：会话主流 section 事件流，不包含工具中间输出。
2. tool SSE：单个工具调用的独立输出流。
3. subSeq：tool section 的唯一定位键（本方案不依赖 tool_call_id 进行 API 定位）。
4. event_index：tool SSE 事件序号，用于断线续传与去重。
5. merge update：当无法按 event_index 精确回放时，服务端先返回 update，告知合并区间。
6. append：merge update 之后及正常实时阶段，工具输出都使用 append 事件。
7. xterm-headless cache：以终端语义缓存工具输出屏幕态与滚动历史，替代固定字符环形缓冲。

### 3.1 核心实施原则（避免偏差）

1. 工具输出实时性不变：stdout/stderr 到达后应立即通过 tool-streaming 发送 append（或必要 state 事件），不等待缓存“攒批”再发送。
2. 工具输入实时性不变：tool-input 到达后直接写入对应控制器 stdin，不经异步批处理队列延迟。
3. xterm-headless 的职责是“终端语义缓存与回放支撑”，不是替代流式通道。
4. 最终 toolrsp 只保留结果摘要与可读尾部，不包含刷屏过程中的中间噪声输出。
5. 工具运行期间的输入原语与输出流事件不入数据库，工具结束后仅 toolrsp 入库。

---

## 4. 总体架构

建议新增一个工具流聚合组件，职责从 AiHandlerService 中分离。

### 4.1 组件建议

1. ToolStreamHubService（新增）
- 维护工具流上下文与订阅者。
- 分发 append/state/done/error 事件。
- 管理 event_index 递增。
- 管理回放窗口与合并快照。

2. AiHandlerService（改造）
- 工具执行时把中间输出写入 ToolStreamHubService。
- message SSE 仅更新 tool_execution_state 与最终 toolrsp。

3. SessionController（扩展）
- 新增 GET /sessions/:sessionId/tool-streaming。
- 新增 POST /sessions/:sessionId/tool-input（或复用现有路由并改名对齐）。

4. ToolExecutorService（小改）
- 继续提供 sendDynamicInput/abort。
- 输出回调从“写 message append toolrsp”调整为“写 ToolStreamHub append”。

5. ToolOutputCacheService（新增，基于 xterm-headless）
- 为每个运行中的工具实例维护独立 xterm-headless 实例。
- 将 stdout/stderr 增量写入终端缓冲，保留滚动历史。
- 提供按 event_index 的回放能力与“合并快照”生成能力。
- 工具结束后导出最终文本快照供 toolrsp 裁剪与过滤。

### 4.2 主链路

1. AI 产生 tool section（subSeq 已确定）。
2. 工具开始执行时，ToolStreamHubService 创建 tool stream 上下文。
3. 工具中间输出推送为 append 事件。
4. 断线重连时，按 event_index 回放；若不可精确回放，先发 update（含 merge_start_index/merge_end_index），后续继续 append。
5. 工具结束时：
- tool SSE 推送 state(completed/error) + done。
- message section 更新 tool_execution_state 与最终 toolrsp。

---

## 5. 数据结构设计（内存态）

建议 key 统一为：sessionId:contextPath:seq:subSeq

### 5.1 ToolStreamContext

1. sessionId
2. contextPath
3. seq
4. subSeq
5. toolName
6. state: wait | running | completed | error
7. nextEventIndex: number
8. retainedEvents: ToolStreamEvent[]（仅保留结构事件：start/state/done/error）
9. retainedStartIndex: number（结构事件窗口起始）
10. mergedSnapshot: 
- stream: stdout | stderr | mixed
- chunk: string
- mergeStartIndex: number
- mergeEndIndex: number
11. subscribers: Set
12. completedAt
13. terminalCacheRef: string（指向 ToolOutputCacheService 中的 xterm-headless 实例）

### 5.2 ToolStreamEvent

1. eventIndex
2. eventType: start | append | state | done | error
3. payload
4. createdAt

### 5.3 合并策略

1. 废除 10K 循环队列缓存，不再以固定字符窗口丢弃中间输出。
2. 工具输出主缓存由 xterm-headless 承担（滚动历史 + 屏幕态）。
3. append 回放优先从 xterm-headless 生成增量片段；无法逐事件重建时返回 merge update。
4. retainedEvents 仅保留结构事件，避免刷屏输出挤占关键状态事件。
5. state/done/error 事件尽量保留，不合并。

### 5.4 xterm-headless 缓存策略

建议参数（可配置）：

1. cols: 120
2. rows: 40
3. scrollback: 5000（按行）
4. unicodeVersion: 11

实现要点：

1. stdout/stderr 写入时统一转换为终端可呈现文本并写入 xterm-headless。
2. 保留原始 stream 标签，用于回放事件中的 stream 字段。
3. 通过终端缓冲快照计算“上次已发送位置 -> 当前位置”的增量，生成 append 事件。
4. 当请求的 event_index 早于可精确重建点时，生成 update（merge_start_index/merge_end_index + chunk）。
5. 工具完成后导出终端文本，用于最终 toolrsp 裁剪与 regex 过滤。
6. 实时推送优先，缓存回放其次：append 发送不依赖导出步骤，导出仅用于重连回放与最终 toolrsp 生成。

---

## 6. 接口实现要点

### 6.1 GET /sessions/{sessionId}/tool-streaming

入参：context_path, seq, sub_seq, event_index

处理流程：

1. 参数校验
- context_path 必填
- seq 必填
- sub_seq 必填
- event_index 为空则按 0

2. 定位 ToolStreamContext
- 不存在返回 TOOL_STREAM_NOT_FOUND

3. 回放策略
- 若 event_index >= retainedStartIndex：
  - 回放结构事件（start/state/done/error）
  - 输出事件通过 xterm-headless 增量重建为 append
- 若 event_index < retainedStartIndex：
  - 先发送 update 事件，包含 merge_start_index 和 merge_end_index 以及基于 xterm-headless 的合并 chunk
  - 然后从 retainedEvents 起点开始发送后续 append/state/done/error

4. 建立订阅
- 实时事件继续推送
- 支持 heartbeat
 - 运行期事件仅保留内存态回放窗口，不写入数据库

5. 结束
- 工具完成后发送 done

### 6.2 POST /sessions/{sessionId}/tool-input

入参：contextPath, seq, subSeq, input

输入原语（ssh_execute 扩展）：

1. text 输入（默认）
- 用途：向 stdin 写入用户输入。
- 示例：`"ls -al\n"`

2. resize 控制原语
- 用途：同步终端尺寸，保证前端、PTY 与 xterm-headless 对折行/覆盖写理解一致。
- 示例：
```json
{
  "op": "resize",
  "cols": 132,
  "rows": 40
}
```
- 约束：
  - `cols`、`rows` 必须为正整数。
  - 建议范围：`cols: 40-300`，`rows: 10-120`（越界可裁剪到安全范围）。

input 协议（向后兼容）：

1. 字符串：按 text 输入处理（兼容旧逻辑）。
2. 对象：按控制原语处理，当前支持 `op=resize`。

处理流程：

1. 根据 sessionId + contextPath + seq 定位 handler
2. 根据 subSeq 定位当前工具控制器
3. 校验工具是否支持动态输入
4. 解析 input：
  - string -> text 输入
  - object(op=resize) -> resize 控制
5. 对 `op=resize`：
  - 调用 PTY resize（更新后端进程终端尺寸）
  - 同步更新 ToolOutputCacheService 对应 xterm-headless 实例尺寸
  - 记录新的尺寸状态（用于重连恢复）
6. 对 text 输入：调用 controller.sendDynamicInput(input)
7. 返回 accepted=true

持久化说明：

1. tool-input 请求内容（text/resize）不入库。
2. 运行中的 tool-streaming 事件不入库。
3. 仅工具结束后的最终快照写入 section.toolrsp。

错误码建议：

1. TOOL_INPUT_HANDLER_NOT_FOUND
2. TOOL_INPUT_UNSUPPORTED
3. TOOL_INPUT_INVALID_PRIMITIVE
4. TOOL_INPUT_INVALID_RESIZE

---

## 7. 事件模型（tool-streaming）

### 7.1 事件类型

1. start
2. update（仅用于回放降级通知）
3. append（工具输出实时分片）
4. state（wait/running/completed/error）
5. done
6. error
7. heartbeat（可选）
8. control（可选，用于确认 resize 等控制原语生效）

事件约束（实时流式）：

1. append 应对应工具运行过程中的实时输出增量。
2. update 仅用于回放降级通知（合并区间说明），不替代正常实时 append。
3. state 事件仅表达生命周期状态，不承载大段输出文本。
4. resize 生效后可发送 control 事件回执，便于前端确认尺寸已对齐。

### 7.2 update 事件字段

1. event_index
2. merge_start_index
3. merge_end_index
4. stream
5. chunk

语义：

1. merge_start_index 到 merge_end_index 为被合并的原始事件区间。
2. 客户端应将该区间视为已消费。
3. update 之后输出统一按 append 消费。

### 7.3 append 事件字段

1. event_index
2. stream: stdout | stderr
3. chunk

### 7.4 control 事件字段（可选）

1. event_index
2. op: resize
3. cols: number
4. rows: number
5. source: server_applied

---

## 8. 与 message SSE 的衔接规则

1. message SSE 不再发送工具中间输出。
2. message SSE 仍发送 tool section 生命周期状态：
- create tool section
- update tool_execution_state
- update completed + toolrsp(最终快照)
3. toolrsp 只在工具结束后写入，作为最终结果快照。
4. toolrsp 的最终文本来源于 xterm-headless 导出结果，而非 10K 循环队列。
5. toolrsp 应避免包含刷屏中间过程，默认仅保留裁剪后的尾部可读结果与必要元信息。
6. 运行期 input/output 属于瞬时交互数据，不作为数据库持久化内容。

### 8.1 toolrsp 裁剪与过滤策略（ssh_execute）

为避免 toolrsp 过大，ssh_execute 支持在“写回最终快照”前对输出进行可控裁剪。

建议在 ssh_execute 的工具参数中新增：

1. result_tail_lines（可选，number）
- 含义：仅取命令输出尾部 N 行作为 toolrsp 的候选范围。
- 作用对象：stdout 与 stderr（stdin 仅在远端产生输入回显时才会体现在 stdout/stderr 中）。
- 默认值：200。
- 推荐上限：2000（超出按上限截断）。

2. result_filter_regex（可选，string）
- 含义：在 tail_lines 裁剪后的文本上执行正则过滤。
- 过滤方式：按行匹配，保留匹配行。
- 默认：不启用。
- 无效正则：忽略过滤并在 toolrsp.meta 中记录 filter_error。

处理顺序（固定）：

1. 先合并工具结束时的 stdout/stderr 最终缓冲。
2. 分别按 result_tail_lines 取尾部行。
3. 若提供 result_filter_regex，则对裁剪结果执行按行过滤。
4. 将过滤结果写入 toolrsp.final_output。
5. 在 toolrsp.meta 中记录裁剪参数与统计信息。

建议 toolrsp 结构补充：

1. final_output
- stdout_tail: string
- stderr_tail: string

2. meta
- result_tail_lines: number
- result_filter_regex?: string
- stdout_total_lines: number
- stderr_total_lines: number
- stdout_returned_lines: number
- stderr_returned_lines: number
- filter_applied: boolean
- filter_error?: string

---

## 9. 实施步骤（建议）

Phase 1：后端结构改造

1. 新增 ToolStreamHubService。
2. 新增 ToolOutputCacheService（xterm-headless）并接入生命周期管理。
3. 在 AiHandlerService 工具执行回调中接入 ToolStreamHub append/state。
4. 剥离原有“toolrsp 中间流写入 message SSE”逻辑。

Phase 2：接口落地

1. 新增 tool-streaming 控制器与 DTO 校验。
2. 新增 tool-input 控制器与 DTO 校验。
3. tool-input 增加 resize 控制原语解析与参数校验。
4. 错误码与响应格式对齐 api 文档。

Phase 3：回放与合并

1. retainedEvents 收敛为结构事件窗口管理。
2. 增加基于 xterm-headless 的输出增量重建。
3. 增加 merge update 降级输出。
4. 增加 event_index 去重与重放测试。

Phase 3.5：缓存迁移收口

1. 删除旧 10K 循环队列缓存代码路径。
2. 统一由 ToolOutputCacheService 提供最终输出导出能力。
3. 增加迁移开关（可选）用于灰度回滚。

Phase 4：前端联调

1. 建立工具输出独立 SSE 连接。
2. 处理 update 合并区间语义。
3. 输入通过 tool-input 发送，窗口尺寸变化时发送 resize 控制原语。
4. message SSE 只消费工具状态与最终快照。

---

## 10. 测试清单

### 10.1 功能测试

1. 正常工具执行：start -> append* -> state(completed) -> done。
2. 交互输入：tool-input 后工具继续输出。
3. 工具异常：state(error) + done。
4. ssh_execute 设置 result_tail_lines 后，toolrsp 仅返回尾部 N 行。
5. ssh_execute 设置 result_filter_regex 后，toolrsp 仅返回匹配行。
6. result_filter_regex 非法时不影响主流程，toolrsp.meta.filter_error 有值。
7. 前端触发 resize 后，PTY 与 xterm-headless 尺寸同时更新，输出折行与前端一致。

### 10.2 回放测试

1. event_index 可精确回放。
2. event_index 过旧触发 update(merge_start_index/merge_end_index)。
3. update 后 append 连续递增。
4. 大量刷屏输出（>10000 行）下仍可稳定回放，不出现中间关键内容被固定窗口截断。
5. ANSI 控制序列、覆盖写（如进度条）在回放中可保持可读语义。
6. resize 前后回放内容折行一致，不出现“前端一行/后端多行”错位。

### 10.3 并发与隔离

1. 同 session 不同 subSeq 并发工具输出不串流。
2. 不同 session 互不干扰。

### 10.4 一致性

1. 工具结束后 message section 必有最终 toolrsp（成功或错误快照）。
2. message SSE 不出现工具中间输出。

---

## 11. 风险与应对

1. 风险：内存压力（高频输出工具）。
应对：限制 xterm scrollback 行数、限制并发工具实例数，并对超长输出做分段快照。

2. 风险：断线恢复重复展示。
应对：严格使用 event_index 去重，客户端只处理大于本地索引的事件。

3. 风险：subSeq 路由错误。
应对：服务端严格校验 subSeq 是否对应当前运行工具实例。

4. 风险：xterm 渲染语义与原始字节流存在差异。
应对：保留必要原始片段用于调试，验收以“用户可读输出一致性”为准。

---

## 12. 验收标准

1. 工具中间输出仅出现在 tool-streaming。
2. 指定 event_index 无法精确回放时，服务端会先发 update（含 merge_start_index/merge_end_index），后续输出均为 append。
3. tool-input 能按 subSeq 正确写入目标工具 stdin。
4. message SSE 与 tool SSE 职责清晰，无重复输出。
5. 最终 toolrsp 语义稳定为“结束快照”。
6. ssh_execute 的 toolrsp 支持尾部行裁剪与可选正则过滤，且统计信息可追踪。
7. 废除 10K 循环队列缓存后，刷屏类命令输出仍可通过 xterm-headless 缓存稳定回放。
8. ssh_execute 支持 resize 控制原语，且 PTY 与 xterm-headless 尺寸始终与前端一致。
