# Tool View Snapshot 机制临时设计（评审稿）

## 1. 背景

当前 tool-stream 传输的是运行期事件，例如 `append`、`update`、`state`。这些事件适合做传输与重放，但不等价于“用户此刻应看到的界面状态”。直接把输出 chunk 拼接到前端，存在两个问题：

1. 可读性差。运行期日志并不总是可直接展示，尤其是交互式终端、覆盖式输出、进度刷新等场景。
2. 恢复能力弱。历史加载和断线重连缺少统一的展示态恢复对象，只能依赖局部推断或工具私有结果结构。

因此需要在工具机制层补充一个统一的“可渲染快照”能力，使 tool-stream 不仅能传输事件，也能传输某一时刻的展示状态。

---

## 2. 设计目标

1. 定义通用的 `view_snapshot` 协议，不绑定具体工具。
2. 定义与之对应的持久化形态 `view_state`，支持历史恢复。
3. 保持现有 `tool-streaming` SSE 通道，不新增独立快照通道。
4. 与 `Last-Event-ID` 续传机制兼容。
5. 由工具决定何时申请生成快照，但由机制层统一负责限频、裁剪、投递和持久化保护。
6. 首版仅支持“完整替换式快照”，不引入增量快照机制。

## 3. 非目标

1. 不改变 `toolrsp` 的职责，`toolrsp` 仍然表示业务结果快照。
2. 不要求所有工具在首期都实现 `view_snapshot`。
3. 不在首期引入复杂的多渲染器体系，仅支持少量通用 `mime`。
4. 不支持 `append` 型 view snapshot，避免工具侧和机制层双重复杂化。

---

## 4. 核心定义

### 4.1 展示态与结果态分离

1. `toolrsp` 是结果态，描述工具执行结果。
2. `view_snapshot` 是流内展示态，描述“当前应如何显示”。
3. `view_state` 是展示态的持久化形态，用于历史恢复。

这三者必须分离，不能再把展示恢复依赖到某个工具私有的结果结构中。

### 4.2 ViewSnapshot 结构

```ts
interface ViewSnapshot {
  version: 1
  mime: 'text/plain' | 'text/x-ansi' | 'application/json'
  content: string
  meta?: {
    cols?: number
    rows?: number
    [k: string]: unknown
  }
}
```

字段语义：

1. `version`：快照结构版本号。
2. `mime`：声明渲染类型，前端不得根据工具名隐式推断。
3. `content`：完整视图内容。
4. `meta`：可选视图元信息，例如终端尺寸。

说明：

1. 首版 `view_snapshot` 统一采用完整替换语义。
2. 收到快照即表示“用该快照完整替换当前视图”。

### 4.3 归属范围

`view_snapshot` 不属于 session 级，也不属于整条 message 级，而是归属于单个 tool section。

其完整归属键为：

`(sessionId, contextPath, seq, sub_seq)`

约束如下：

1. `contextPath` 是归属范围的一部分，不可省略。
2. 同一 session 下不同 `contextPath` 的 tool section 视图状态必须严格隔离。
3. `view_state` 作为持久化形态，继承同样的作用域。
4. 前端恢复与重连也必须按这组键处理，不能仅按 `seq` 或 `sub_seq` 识别。

### 4.4 机制层统一约束

机制层对所有工具上报的 `view_snapshot` 施加统一保护：

1. 快照对外可见频率最快不超过每 5 秒一次。
2. 在同一个 5 秒窗口内若工具多次上报快照，机制层仅保留该窗口内最后一次。
3. `content` 最大长度为 8K 字符；超过时仅保留尾部 8K 字符。
4. 发送给前端的内容与写入持久化的内容，必须采用同一套限频与裁剪结果。
5. 不再定义“最终快照旁路限频”的特殊规则。

---

## 5. 协议设计

### 5.1 SSE 事件扩展方式

不新增新的 SSE 事件类型，而是在现有 `tool-streaming` 事件中增加可选字段 `view_snapshot`。

推荐承载位置：

1. `update`：用于回放降级或关键帧覆盖。
2. `state`：在 `running` / `completed` 状态切换时附带关键帧（首版推荐主路径）。

说明：

1. 不在 `append` 事件中承载 `view_snapshot`。
2. 关键帧优先跟随 `state` 发出，可使“状态变化”和“视图收敛”保持一致。

事件示例：

```text
event: state
id: 42
data: {
  "event_index": 42,
  "sub_seq": 2,
  "state": "running",
  "view_snapshot": {
    "version": 1,
    "mime": "text/x-ansi",
    "content": "...",
    "meta": {"cols": 132, "rows": 40}
  }
}
```

### 5.2 客户端消费规则

1. 若事件中包含 `view_snapshot`，则以该快照完整替换当前视图。
2. 若事件中不包含 `view_snapshot`，则按现有 `append` / `update` / `state` 兼容逻辑处理。
3. 同一 `(sessionId, contextPath, seq, sub_seq)` 下，客户端仅应用 `id` 更大的快照事件。
4. 客户端不得跨 `contextPath` 复用或恢复 `view_snapshot`。
5. 连接正常结束的判定不变，只有 `done` 才表示正常结束。

---

## 6. 持久化设计

### 6.1 Section 新增字段

为 `tool` 类型 section 增加：

1. `view_state`：`text/json`，可空。
2. `view_state_event_id`：`int`，可空。

建议结构：

```ts
interface ViewState {
  version: 1
  mime: 'text/plain' | 'text/x-ansi' | 'application/json'
  content: string
  meta?: Record<string, unknown>
}
```

### 6.2 持久化语义

1. `view_state` 仅保存最近一次可恢复关键帧。
2. `view_state_event_id` 必须与产出该状态的 tool-stream 事件 `id` 对齐。
3. `view_state` 归属于对应 `contextPath` 下的单个 tool section，不做跨上下文聚合。
4. `toolrsp` 与 `view_state` 独立更新，互不覆盖。

### 6.3 持久化触发规则

1. 工具通过回调参数显式声明是否申请持久化。
2. 机制层统一执行持久化防抖，5 秒窗口内仅保留最后一次待落库快照。
3. 在 `state` 切换到 `completed` 时，必须有可恢复关键帧落库。
4. 禁止按每个输出 chunk 直接写库。

---

## 7. 服务端职责划分

### 7.1 ToolStreamHub 机制层职责

机制层需要提供统一的 `publishViewSnapshot` 能力，并负责：

1. 事件编号。
2. 5 秒窗口限频合并。
3. 8K 尾部裁剪。
4. SSE 投递。
5. 回放对齐。
6. 可选持久化调度。

机制层还需满足：

1. 回放降级时优先发送最新 `view_snapshot`，帮助订阅端快速收敛到正确视图。
2. `state` 事件携带关键帧时，保证状态与视图在同一事件序列中可重放。

### 7.2 工具执行层职责

工具执行层负责决定“何时申请生成快照”，但不直接控制最终发送频率和裁剪结果。

推荐回调签名：

```ts
type PublishViewSnapshot = (
  snapshot: ViewSnapshot,
  options?: {
    persist?: boolean
    reason?: 'periodic' | 'state_change' | 'checkpoint'
  },
) => void
```

执行层职责：

1. 在合适时机调用回调上报完整快照。
2. 在 `state` 切换点（尤其 running/completed）上报关键帧。

机制层职责：

1. 接收快照请求。
2. 统一套用限频、裁剪、发送、持久化规则。

---

## 8. 前端职责

### 8.1 实时渲染

1. 在 tool-stream 事件模型中增加 `view_snapshot`。
2. 收到 `view_snapshot` 时执行完整替换渲染。
3. 按 `(sessionId, contextPath, seq, sub_seq)` 维持独立视图流状态。

### 8.2 历史恢复

加载消息时：

1. 若 section 存在 `view_state`，直接以其作为初始渲染状态。
2. 若不存在，则回退到旧逻辑。

### 8.3 幂等控制

1. 对每个视图流维护 `lastAppliedEventId`。
2. `id <= lastAppliedEventId` 的快照直接丢弃。

---

## 9. 发布策略

### Phase A：协议接入

1. 后端支持在 `tool-streaming` 中输出 `view_snapshot`。
2. 前端支持消费 `view_snapshot`，但暂不依赖数据库字段。

### Phase B：持久化接入

1. 为 section 增加 `view_state` 与 `view_state_event_id`。
2. 前端接入历史恢复逻辑。

### Phase C：收敛优化

1. 调整 `mime` 支持范围。
2. 补充监控指标与告警。
3. 评估是否需要未来拆分独立快照存储。

---

## 10. 验收标准

功能验收：

1. 工具运行中，实时窗口明显优于纯日志拼接。
2. 断线重连后，客户端可通过关键帧快速恢复视图。
3. 刷新页面后，历史消息可恢复最近一次可渲染状态。

一致性验收：

1. `Last-Event-ID` 重放不产生重复渲染。
2. `view_state_event_id` 与流事件 `id` 保持一致。
3. 不同 `contextPath` 之间无视图串流。

性能验收：

1. 快照发送频率受 5 秒机制层限频保护。
2. 快照大小受 8K 裁剪保护。
3. 数据库写入频率明显低于按 chunk 写库。

---

## 11. 风险与控制

1. 快照过大导致传输和渲染压力。
控制：机制层统一做 8K 尾部裁剪。

2. 工具高频上报导致事件风暴。
控制：机制层统一做 5 秒窗口合并，仅保留窗口内最后一次快照。

3. 不同上下文的工具流状态串用。
控制：按 `(sessionId, contextPath, seq, sub_seq)` 严格隔离。

4. 旧客户端不识别字段。
控制：`view_snapshot` 为可选字段，旧逻辑继续可用。

---

## 12. 待评审问题

1. 首版是否只支持 `text/x-ansi` 与 `text/plain`，`application/json` 延后。
2. `view_state` 是否长期放在 `sections` 表，还是未来拆分独立快照表。
3. 首版是否要求关键帧优先由 `state(running/completed)` 承载。
4. 是否需要在未来为快照单独引入更强的 schema version 管理。
