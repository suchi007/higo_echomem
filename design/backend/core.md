# 核心数据组织（Session -> ContextPath -> Message -> Section）

本文用于说明后端对一次对话的核心组织方式，以及多 agent 与记忆机制如何复用同一套结构。

## 1. 四层模型

### 1.1 Session（会话层）

职责：
- 表示一个用户会话容器（标题、收藏、关联 SSH 环境、工作目录）。
- 决定数据归属边界（user_id）。

关键点：
- 一个 Session 可以包含多个 context_path 逻辑分支。
- Message/Section 实际都挂在某个 context_path 分支下。

### 1.2 ContextPath（上下文路径层，逻辑树）

职责：
- 在同一 Session 下划分不同任务路径（例如 `/`、`/planner`、`/planner/research`）。
- 作为 Message、Section、工具上下文、记忆摘要的共同组织边界。
- 为子 agent 提供天然的父子路径约束。

关键点：
- ContextPath 不是独立实体表，而是由 messages.context_path、sections.context_path 以及 tool_contexts.context_path 共同实现的逻辑层。
- seq 的递增语义是在同一 (session_id, context_path) 内成立，而不是全局 session 维度。
- `/` 是根路径，具有特殊语义：主会话标题生成、根上下文约束、默认主对话都围绕根路径工作。
- 子 agent 目标路径必须是当前路径的严格子路径，因此这些路径天然构成一棵逻辑树，而不只是“平铺分支”。

### 1.3 Message（回合层）

职责：
- 表示一次“用户输入触发的回合”。
- 记录该回合的用户输入（usermsg），以及回合级属性（stop_reason、error、target、focus）。

主键语义：
- 复合主键为 (seq, session_id, context_path)。
- seq 在同一 session + context_path 维度内递增。

关键点：
- 一条 Message 对应多条 Section。
- Message 是“回合入口”，Section 是“回合过程和产出切片”。
- Message 从属于某个 context_path，不同 context_path 下的回合互相隔离。
- 系统同时维护两个“最新序号”概念：
  - session 级 latestSeq：用于整个会话的外层感知。
  - context_path 级 latestContextSeq：用于当前路径内的真实回合推进。

### 1.4 Section（片段层）

职责：
- 表示 Message 内的细粒度片段，按 sub_seq 递增。
- 支持多种片段类型：reasoning / content / tool。
- 承载流式过程状态、工具参数与结果、视图快照、记忆摘要结果。

主键语义：
- 复合主键为 (parent_seq, sub_seq, session_id, context_path)。
- parent_seq + session_id + context_path 关联到 Message。

关键点：
- 对同一 Message，Section 按 sub_seq 形成有序链。
- 工具调用通常对应 type=tool 的 Section，并通过 tool_execution_state 表达生命周期。
- 记忆压缩结果落在 Section 的 memory_* 字段，不额外引入平行数据结构。

## 2. 纵向样例图（结构展开树）

下面用“展开树”的方式展示真实组织关系：一个 Session 下可以挂多个 ContextPath；每个 ContextPath 下可以挂多条 Message；每条 Message 下再挂多条不同类型的 Section。

```mermaid
flowchart TB
  S["Session<br/>id=s1<br/>user_id=u1"]

  subgraph ROOT["ContextPath /"]
    direction TB
    CP1["path=/"]
    M11["Message seq=1<br/>usermsg=帮我总结需求"]
    S111["Section 1.1 [content]<br/>需求摘要"]
    M12["Message seq=2<br/>usermsg=继续细化方案"]
    S121["Section 2.1 [reasoning]<br/>先拆解目标"]
    S122["Section 2.2 [content]<br/>细化方案"]

    CP1 --> M11 --> S111
    CP1 --> M12 --> S121 --> S122
  end

  subgraph INV["ContextPath /investigation"]
    direction TB
    CP2["path=/investigation"]
    M21["Message seq=12<br/>usermsg=请检查日志并修复"]
    S211["Section 12.1 [reasoning]<br/>先定位报错来源"]
    S212["Section 12.2 [tool]<br/>toolname=ssh_execute"]
    S213["Section 12.3 [content]<br/>问题原因与修复步骤"]
    M22["Message seq=13<br/>usermsg=验证修复结果"]
    S221["Section 13.1 [tool]<br/>toolname=run_test"]
    S222["Section 13.2 [content]<br/>验证通过"]

    CP2 --> M21 --> S211 --> S212 --> S213
    CP2 --> M22 --> S221 --> S222
  end

  subgraph PR["ContextPath /planner/research"]
    direction TB
    CP3["path=/planner/research"]
    M31["Message seq=1<br/>usermsg=先做资料收集"]
    S311["Section 1.1 [reasoning]<br/>先列研究维度"]
    S312["Section 1.2 [tool]<br/>toolname=sub_agent"]
    S313["Section 1.3 [content]<br/>资料收集结论"]

    CP3 --> M31 --> S311 --> S312 --> S313
  end

  S --> CP1
  S --> CP2
  S --> CP3
```

读图方法：
- 从上到下看，是 `Session -> ContextPath -> Message -> Section` 的展开树。
- 同一层多个节点表示“一个父节点下可以并列挂多个子节点”。
- `ContextPath` 是 Session 内的路径树命名空间，不是单独实体表。
- `Message` 在各自的 `context_path` 内按 `seq` 递增。
- `Section` 在各自的 `Message` 下按 `sub_seq` 递增，类型可以是 `reasoning`、`tool`、`content` 等。

## 3. 从代码角度补充的真实语义

### 3.1 根路径是特殊路径

- 只有根路径 `/` 的首轮消息（seq=1）会触发 Session 标题生成。
- 基于目标(target)自动回写标题的逻辑也只在根路径 `/` 生效。
- `sub_agent_submit_conclusion` 禁止在根路径调用，意味着“子代理结论提交”只能发生在非根路径。

### 3.2 ContextPath 是树，不是普通标签

- 根路径可以创建任意非根子路径。
- 非根路径只能继续调用更深层的子路径，不能调用自己、兄弟路径、父路径或根路径。
- 因此 `context_path` 更接近“会话内的逻辑树路径”而不是普通字符串标签。

### 3.3 记忆严格绑定当前路径

- 记忆摘要读取、写入、回溯都显式带 `session_id + context_path`。
- 记忆摘要不是跨路径共享缓存，而是某一条路径内部的前缀压缩结果。
- 当前实现里的压缩语义是：在同一 context_path 内，做“从头到目标锚点”的前缀摘要，而不是任意散点摘要。

## 4. 多 Agent 如何利用该结构

### 4.1 总体原则

- 不为“子 agent”单独建一套消息树。
- 子 agent 的产物统一回填到“当前 session + context_path + message”对应的 Section 序列中。

### 4.2 推荐落盘形态

- 调起子 agent：
  - 先在父路径的当前 Message 中创建一个 type=tool 的 Section。
  - toolname 标记为 sub_agent（或具体封装工具名）。
  - toolargs 写入子 agent 的目标路径、约束、输入上下文摘要。
  - 然后在目标子路径中真正创建新的 Message，并启动新的流式处理链。

- 子 agent 进行中：
  - 将阶段性状态写入同一个 Section 的 tool_execution_state 与 toolrsp 增量。

- 子 agent 完成：
  - 在父路径的 tool Section 中写入结论摘要（toolrsp）。
  - 子路径内本身也保留完整的 Message/Section 过程。
  - 必要时再由父路径写一个 content Section，将可读结论合并到主对话输出。

### 4.3 好处

- 父路径能保留“调用子 agent”这件事本身。
- 子路径能保留“子 agent 内部完整推演过程”。
- SSE 事件仍然统一映射到 Section，只是作用域从“单轨”提升为“按 context_path 分轨”。

## 5. 记忆机制如何利用该结构

### 5.1 记忆落点

记忆相关信息写在 Section 的 memory_* 字段：
- memory_summary_text
- memory_range_from_seq / memory_range_from_sub_seq
- memory_range_to_seq / memory_range_to_sub_seq
- memory_prev_summary_seq / memory_prev_summary_sub_seq
- memory_updated_at
- memory_revision
- memory_source

### 5.2 工作流（建议）

1. 选择压缩范围：基于 session_id + context_path + seq/sub_seq。
2. 生成摘要：得到 memory_summary_text。
3. 记录版本：memory_revision 递增，memory_source 标记 auto/manual。
4. 替换上下文输入：后续组装上下文时，优先使用记忆摘要 + 最近窗口。

### 5.2.1 递进式压缩记忆图（复用上一个 Summary）

```mermaid
flowchart TB
  subgraph L["上半：历史记录（Message -> Section）"]
    direction TB
    H["Head 1.0"]
    M8["Message 8"]
    S81["Section 8.1"]
    S82["Section 8.2（锚点）"]
    M12["Message 12"]
    S121["Section 12.1"]
    S122["Section 12.2"]
    S123["Section 12.3（锚点）"]
    M13["Message 13"]
    S131["Section 13.1"]
    S132["Section 13.2（锚点）"]

    H --> M8 --> S81 --> S82 --> M12 --> S121 --> S122 --> S123 --> M13 --> S131 --> S132
  end

  subgraph R["下半：Summary 递进链"]
    direction TB
    SUM3["Summary S3 @ 8.2<br/>revision=3<br/>覆盖范围: [1.0, 8.2]"]
    SUM4["Summary S4 @ 12.3<br/>revision=4<br/>覆盖范围: [1.0, 12.3]"]
    SUM5["Summary S5 @ 13.2<br/>revision=5<br/>覆盖范围: [1.0, 13.2]"]

    SUM3 -->|复用上一次 summary| SUM4
    SUM4 -->|复用上一次 summary| SUM5
  end

  L --> R

  SUM3 -. 覆盖起点 .-> H
  SUM4 -. 覆盖起点 .-> H
  SUM5 -. 覆盖起点 .-> H

  SUM3 -. 覆盖终点 .-> S82
  SUM4 -. 覆盖终点 .-> S123
  SUM5 -. 覆盖终点 .-> S132
```

图示要点：
- 上半部分是按时间展开的 Message/Section 纵向历史。
- 下半部分是 Summary 的纵向递进链，连线表示“下一代复用上一代”。
- 每个 Summary 同时连到“覆盖起点 Head”与“覆盖终点 Section 锚点”，直观看到覆盖区间。
- 因此最新 Summary 既保留历史全局记忆，又增量吸收新片段。

### 5.3 与 Message/Section 的关系

- 记忆不是独立主表的主链路，而是“Section 增强信息”。
- 这样可以保证：
  - 记忆来源可追溯到具体回合片段。
  - 记忆更新与工具执行、内容生成共享时序坐标。
  - 每条 context_path 都能拥有自己的记忆压缩轨迹。

## 6. 读写约束建议

- 只允许在同一 (session_id, context_path) 内递增 seq/sub_seq。
- Message 与 Section 的读写必须显式携带 context_path，禁止隐式回落到其他分支。
- Section 更新必须保持 last_chunk_index 单调递增，避免流式乱序覆盖。
- 一个 tool Section 从 wait/running 到 completed/error 应单向流转。
- 回合闭合后，Message.stop_reason 与末尾 Section.completed 需要一致。

实现备注：
- 当前代码中 `createSection` 计算 nextSubSeq 时主要按 `(sessionId, parentSeq)` 取最大值，再写入具体 context_path。
- 这意味着 subSeq 的生成逻辑目前不是严格按 `(sessionId, contextPath, parentSeq)` 独立计算。
- 这不改变文档上的目标从属结构，但属于值得留意的实现细节。

## 7. 查询建议

常见查询维度：
- 会话列表：按 sessions.updated_at 倒序。
- 分支列表：按同一 session_id 下去重 context_path。
- 回合详情：按 (session_id, context_path, seq)。
- 回合片段：按 sections(parent_seq, sub_seq, session_id, context_path)。
- 工具跟踪：按 sections.tool_execution_state 或 tool_call_id。
- 记忆追踪：按 (session_id, context_path, memory_revision, memory_updated_at)。

通过以上组织，Session 负责“容器”，ContextPath 负责“路径树与隔离”，Message 负责“回合”，Section 负责“过程与细节”；多 agent 与记忆都在同一棵路径树上复用，从而保证一致性、可追溯性与流式兼容性。
