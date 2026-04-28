# buildMessages 顺序修复计划（临时）

## 1. 问题描述

当前 `AiHandlerService.buildMessages` 在重建 assistant 历史消息时，将 `content` 先写入，再统一追加 `tool_calls/tool`，导致同一轮内部顺序被打乱。

影响：

1. 模型看到的历史上下文与真实会话顺序不一致。
2. 用户短回复（如 `ok`）容易被误解，出现“忽略上一句追问”的行为。

## 2. 修改目标

1. 严格按 section 的 `subSeq` 顺序重建 assistant 历史。
2. 保持现有约束：
   1. reasoning 不发送给模型。
   2. 未完成 tool（无 `toolrsp` 或无 `toolCallId`）不发送给模型。

## 3. 具体改动

文件：

1. `dev/service/backend/src/modules/session/ai-handler.service.ts`

函数：

1. `buildMessages`

方案：

1. 移除“先收集 toolSections 再统一追加”的逻辑。
2. 遍历 `sections` 时直接按当前 section 顺序输出：
   1. `content` -> push assistant content
   2. `tool` 且 `toolrsp + toolCallId` 可用 -> push assistant tool_calls + tool

## 4. 验证计划

1. 构建验证：`cd dev/service/backend && npm run build`
2. 行为验证（手工）：
   1. 先让 assistant 执行工具并在末尾提问。
   2. 用户回复 `ok`。
   3. 观察是否按提问继续，而不是回到“工具结果总结”。

## 5. 风险与回退

1. 风险较低，仅调整历史重建顺序，不改变数据库结构。
2. 如出现回归，可回退 `buildMessages` 本次修改。
