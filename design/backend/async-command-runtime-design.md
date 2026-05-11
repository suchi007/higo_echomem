# 异步命令运行时设计（简明版）

## 1. 目标

需要一个比“单次工具调用”更高阶的执行单元：`async command`。

它的特点是：

1. 异步执行，可跨多个阶段持续运行。
2. 执行过程中可暂停并等待外部输入。
3. 运行环境内可直接调用平台能力，而不只是 shell。
4. 可同时产出 `reasoning`、`stdout`、最终 `result`。
5. `stdout` 可以按策略直接投射为用户可见 `content`。

这不是替代现有 tool，而是在 tool 之上补一层“可编排、可挂起、可恢复”的运行时。

---

## 2. 核心概念

### 2.1 Async Command Run

一次异步命令执行实例，简称 `run`。

建议最小字段：

1. `run_id`
2. `session_id`
3. `context_path`
4. `command_name`
5. `status`
6. `suspend_reason?`
7. `started_at`
8. `updated_at`
9. `finished_at?`

其中：

1. `status`: `queued | running | suspended | completed | failed | cancelled`
2. `suspend_reason`: `input | model | subagent | approval | none`

`suspended` 表示 run 没结束，只是在等待某个外部事件恢复。

### 2.2 Command Environment

每个 run 都注入一个受控环境对象 `env`，命令本体只能通过 `env` 获取能力，不能直接越过平台边界。

建议注入能力：

1. `env.awaitInput(schema, options?)`
2. `env.callModel(request)`
3. `env.callSubagent(request)`
4. `env.emitReasoning(text)`
5. `env.writeStdout(chunk, options?)`
6. `env.writeStderr(chunk, options?)`
7. `env.setResult(value)`
8. `env.fail(error)`
9. `env.abortSignal`

设计原则：

1. 命令代码不直接操作 SSE、Section、DB。
2. 所有副作用都收敛到 `env`。
3. `env` 负责把命令语义翻译成平台协议。

### 2.3 Capability Bridge

`env` 背后是能力桥接层，负责把命令调用映射到现有平台能力：

1. `awaitInput` -> 现有 tool input / interactive controller
2. `callModel` -> 当前模型调用链
3. `callSubagent` -> 现有 `sub_agent` 工具或其运行时封装
4. `emitReasoning` -> reasoning section append
5. `writeStdout` -> tool stream append，必要时镜像到 content

这层是本设计的关键。命令作者看到的是统一 API，平台内部仍然可以复用现有实现。

---

## 3. 输出模型

### 3.1 三条输出通道

异步命令统一维护三条输出通道：

1. `reasoning`：过程推理，不等于最终答复。
2. `stdout`：命令运行中的自然输出流。
3. `result`：结构化最终结果。

建议约束：

1. `reasoning` 只用于解释“为什么这样做”。
2. `stdout` 只用于过程内容、日志、逐步产物。
3. `result` 用于结束态机器可读结果。

### 3.2 stdout 作为 content

用户提出“标准输出可以作为 content”，建议做成显式策略，而不是默认硬编码。

建议字段：

1. `stdout_mode = tool-only | content | both`

语义：

1. `tool-only`：只进入工具流，适合原始日志。
2. `content`：直接作为用户可见内容流。
3. `both`：同时保留工具流和内容流，适合需要回放原始事件又要让用户即时阅读的场景。

推荐默认值：`both`。

原因：

1. 对用户可读。
2. 对调试可追踪。
3. 与现有 `toolrsp` / tool-stream 兼容性最好。

---

## 4. 执行状态机

建议状态机如下：

```text
queued
  -> running
  -> suspended(input | model | subagent | approval)
  -> running
  -> completed | failed | cancelled
```

补充规则：

1. `callModel`、`callSubagent` 期间 run 仍归属当前 `run_id`，不要拆成新的顶层消息生命周期。
2. 只有等待外部事件时才进入 `suspended`。
3. `reasoning/stdout` 在 `running` 和 `suspended` 前后都允许追加收尾事件，但终态后禁止再写。

---

## 5. 最小接口草案

### 5.1 命令定义

```ts
type AsyncCommandHandler = (env: CommandEnv, input: unknown) => Promise<unknown>;
```

```ts
interface CommandEnv {
  runId: string;
  sessionId: string;
  contextPath: string;
  abortSignal: AbortSignal;

  emitReasoning(text: string): Promise<void>;
  writeStdout(chunk: string, options?: { mode?: 'tool-only' | 'content' | 'both' }): Promise<void>;
  writeStderr(chunk: string): Promise<void>;

  awaitInput<T>(schema: unknown, options?: { timeoutMs?: number }): Promise<T>;
  callModel(request: ModelCallRequest): Promise<ModelCallResult>;
  callSubagent(request: SubagentCallRequest): Promise<SubagentCallResult>;

  setResult(value: unknown): Promise<void>;
  fail(error: { code: string; message: string }): Promise<never>;
}
```

### 5.2 运行时事件

建议运行时内部统一事件：

1. `run.started`
2. `run.suspended`
3. `run.resumed`
4. `run.reasoning.append`
5. `run.stdout.append`
6. `run.stderr.append`
7. `run.result`
8. `run.completed`
9. `run.failed`
10. `run.cancelled`

这样可以先在运行时层保持稳定，再映射到现有 SSE `create/append/update/done`。

---

## 6. 与现有协议的映射

为了降低改造成本，建议不新增一套前端消息协议，而是做映射。

### 6.1 Section 映射

1. `emitReasoning` -> `type=reasoning` 的 section append
2. `writeStdout(mode=content|both)` -> `type=content` 的 section append
3. run 元信息 -> 父消息中的 `type=tool` section
4. `setResult` -> tool section 的 `toolrsp` 或最终 content 汇总

### 6.2 工具流映射

1. `run.stdout.append` -> tool-stream `append`，`stream=stdout`
2. `run.stderr.append` -> tool-stream `append`，`stream=stderr`
3. `run.suspended/resumed/completed/failed` -> tool-stream `state`

这样前端仍能保留工具面板、流式日志、回放能力。

---

## 7. 与普通工具的关系

建议把 async command 定位为“长生命周期工具容器”。

关系如下：

1. 普通 tool：一次调用，一次返回，生命周期短。
2. async command：一次启动，多阶段推进，可挂起恢复。
3. `callModel`、`callSubagent` 是 async command 内部能力，不要求每一步都暴露成独立用户可见 tool。

这能解决一个核心问题：用户看到的是“同一个命令正在推进”，而不是一串碎片化工具调用。

---

## 8. 一个典型例子

目标：执行一个“分析日志并补充结论”的异步命令。

流程：

1. `env.emitReasoning('先读取日志并识别异常模式')`
2. `env.writeStdout('正在扫描近 200 行日志...\n', { mode: 'content' })`
3. 发现关键信息不足，`await env.awaitInput(...)`
4. 恢复后调用 `env.callModel(...)` 提炼异常摘要
5. 需要更深调查时调用 `env.callSubagent(...)`
6. 将阶段性发现继续通过 `stdout/content` 输出
7. 最后 `env.setResult({ summary, artifacts })`

用户侧感知：

1. 可以看到 reasoning。
2. 可以看到持续输出的正文内容。
3. 当命令等待输入时，界面明确显示“待补充信息”。
4. 整个流程仍然归属于同一个命令 run。

---

## 9. 约束与风险

### 9.1 必须控制的边界

1. `stdout` 不能无上限直写 DB，需要沿用现有 buffer/snapshot 节流策略。
2. `awaitInput` 必须按 `run_id + sub_seq` 精确路由，避免串线。
3. `callSubagent` 仍受现有并发上限、context path 和 output schema 约束。
4. `reasoning` 与 `content` 必须可分离，不能因为 `stdout as content` 就污染推理通道。

### 9.2 不建议首版支持的内容

1. 任意用户脚本直连全部平台 API。
2. 一个 run 内无限层级递归 subagent。
3. 无 schema 的自由输入恢复。

---

## 10. 最小落地方案

建议分三步：

1. 先在后端新增 `AsyncCommandRuntimeService`，只支持 `awaitInput`、`emitReasoning`、`writeStdout`、`setResult`。
2. 第二步接入 `callModel`，先串行调用当前模型运行链。
3. 第三步接入 `callSubagent`，复用现有 `sub_agent` 与并发控制。

首版不追求通用脚本语言，直接注册少量命令 handler 即可。这样能先把运行时、状态机、协议映射跑通。

---

## 11. 结论

这个概念的本质不是“异步 shell”，而是“带平台能力注入的可挂起命令运行时”。

最重要的设计决定有三点：

1. 用 `env` 统一暴露等待输入、模型调用、subagent 调用等能力。
2. 用 `run + suspended` 状态机表达长生命周期，而不是拆碎成多轮独立 tool。
3. 把 `stdout` 设计成可映射到 `content` 的正式输出通道，而不是仅作为调试日志。

如果按这个方向实现，现有 tool/section/SSE 模型基本不用推翻，只需要在其上增加一个更强的运行时层。