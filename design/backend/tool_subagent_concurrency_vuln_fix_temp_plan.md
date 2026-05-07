# Tool/Sub-agent 并发漏洞临时修复方案（实施中）

## 1. 目标

修复工具调用链（尤其 `sub_agent` 并发）中的状态一致性、并发竞态与异常落库问题，确保：

1. 同一 `session + context_path` 的子代理启动具备原子性门禁。
2. 工具组上下文持久化不会因并发写导致明显丢更新。
3. 工具执行异常时，DB section 状态与 tool result 对齐为终止态。
4. 并发工具执行后，前端/重载看到的状态一致。
5. 流历史缓存有上限，避免长流堆积风险。

## 2. 漏洞清单

1. `sub_agent` 在 `isContextProcessing -> createMessage -> startHandler` 之间存在竞态窗口。
2. `ToolContextStoreService` 是 `findOne + save` 覆盖写，存在并发更新丢失风险。
3. 工具运行时准备阶段失败时，仅日志返回，可能残留 `wait/running` 状态。
4. 并发执行路径 `Promise.allSettled` 下，单工具异常可能只被通用错误兜底，缺少精确 section 终态。
5. `chunkHistory` 无上限增长，长会话有内存风险。

## 3. 分步实施

### Step 1（高优先）: 子代理启动原子保留锁

- 在 `AiHandlerService` 增加 context 启动保留锁（按 `sessionId:contextPath`）。
- 在 `sub_agent` 工具中替换“先查再启动”为：
  1) 原子尝试保留；
  2) 成功后执行 `createMessage + startHandler`；
  3) finally 释放保留。
- 保持已有 `isContextProcessing` 语义兼容。

验收：并发调用同一 context_path 的两个 sub_agent，第二个稳定返回 `CONTEXT_BUSY`。

### Step 2（高优先）: 工具上下文并发写串行化 + 合并

- 在 `ToolContextStoreService` 按 `sessionId:contextPath:groupName` 做进程内写串行。
- 每次写入先读取最新 DB，再做对象浅合并（最新值优先 + 新变更覆盖），再落库。
- 降低并发子代理/同组工具写回时的覆盖概率。

验收：并发工具更新不同字段时，最终上下文包含两边变更。

### Step 3（高优先）: 工具运行时准备失败的终态兜底

- 在 `executeToolAndUpdateSection` 的 runtime prepare catch 分支：
  - 写 DB section 为 `toolExecutionState=error + completed=true`；
  - 写入 `toolrsp/error`；
  - 更新 `toolResponses`，避免后续 assembler 产生“result not found”假象。

验收：注入 runtime prepare 异常后，reload 消息仍看到该 tool section 为 `error` 终态。

### Step 4（中优先）: 并发分支的精确错误对齐

- 在并发执行协调层保证每个 callId 都有明确工具结果来源；
- 避免仅通用 fallback 造成状态与 section 细节不一致。

验收：并发场景中任一工具失败，对应 callId 结果与 section 状态一致。

### Step 5（低优先）: chunkHistory 有界化

- 为 handler 的 `chunkHistory` 增加上限与裁剪策略（保留最近 N 条）。
- 在 `AiHandlerService` / `SessionStreamFinalizerService` / `SessionTitleService` 统一使用。

验收：长流压测后内存增长可控，断点续传仍正常。

## 4. 状态跟踪

- [x] Step 1 完成
- [x] Step 2 完成
- [x] Step 3 完成
- [x] Step 4 完成
- [x] Step 5 完成

## 5. 回归验证清单

1. 后端 `npm run build` 通过。
2. 前端 `npm run build` 通过（若涉及前端）。
3. `./deploy/restserver.sh restart` 成功。
4. 并发 sub_agent 场景：状态一致，无异常重试风暴。
5. 删除/切会话后，旧 tool-streaming 不继续重试。
