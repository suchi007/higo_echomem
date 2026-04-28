# 关键流程说明（代码链路）

## 1. 用户发送消息到流式完成
1) 前端调用 POST /sessions/:sessionId/messages
2) MessageController 创建 message 记录并启动 handler
3) AiHandlerService.startHandler 创建上下文实例
4) processAiStream 组装消息并调用 AiService.chatCompletionStream
5) stream chunk 经 runner/dispatcher 写入 section，并通过 SSE 推送
6) 完成后 SessionStreamFinalizerService 收敛 stopReason 与 done 事件

关键文件：
- modules/session/message.controller.ts
- modules/session/ai-handler.service.ts
- modules/ai/ai.service.ts
- modules/session/session-turn-stream-runner.service.ts

## 2. 工具调用循环
1) 模型在流中输出 tool_calls
2) SessionTurnToolCallService 归并参数并校验完整性
3) ToolExecutor 执行工具
4) ToolResultSettlementService 回写 tool section
5) ToolMessageAssemblerService 将 tool call + tool result 追加回 messages
6) 进入下一轮模型调用，直到无工具调用

这是“ReAct 式多轮工具反馈”闭环。

## 3. 交互式工具输入
1) 工具执行过程中产生等待输入状态
2) 前端通过 session 相关接口提交 tool input
3) 后端 ToolInputDispatch/SessionService 将输入路由到当前工具执行上下文
4) 工具继续执行并更新 tool stream

## 4. 上下文拼装与预算控制
1) ContextAssemblyService 拉取历史消息
2) SessionMessageContextService 将历史转为轮次消息
3) ContextBudgetService 估算预算并裁剪历史
4) 注入 context prompt 与当前用户消息

该链路决定送模上下文质量与成本。

## 5. 焦点与标题更新
- 标题: session title 由后端生成并通过 SSE title 事件推送
- 焦点: message.focus 快照可通过事件驱动右侧 FocusPanel 切换

## 6. 错误与恢复
- 模型/网络错误写入 message.error，stopReason=error
- SSE 续传依赖 Last-Event-ID 与 chunk index
- handler 缺失且消息未完成时，前端收到中断提示并可重试