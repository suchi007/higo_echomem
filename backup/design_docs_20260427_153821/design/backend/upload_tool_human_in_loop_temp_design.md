# Upload 工具人机协作方案（临时设计稿）

## 1. 背景与目标

当前已具备以下能力：

1. SSH 文件上传 API：`POST /ssh-environments/{envId}/upload`（多文件，流式直传，服务端不落地临时文件）。
2. 工具执行状态流：`wait/running/completed/error`。
3. 前端到后端的交互输入通道：`POST /sessions/{sessionId}/interactive/input`。

本设计目标：

1. 新增一个专用 Upload 工具，让 AI 可以发起“需要用户选择文件”的上传动作。
2. 前端接到该工具调用后弹出上传面板，用户确认后执行上传。
3. 上传完成后，前端通过 input 通道回传结构化结果，工具结束并反馈给 AI。
4. 明确“前置改造”：现有 Terminal 输入面板仅响应 `ssh_execute`，避免干扰其它工具（尤其是 upload 工具）。
5. 增加 tool 参数就绪信号 `argsReady`，避免前端在 `toolargs` 流式拼接未完成时误触发上传面板。

---

## 2. 范围与非目标

### 2.1 范围

1. 新增 upload 工具协议（入参、回传、状态）。
2. 前端上传面板与 input 回传流程。
3. 前置门禁改造（Terminal 仅 `ssh_execute`）。
4. 后端通道的工具类型校验（防误投 input）。
5. `argsReady` 信号的后端产出与前端消费。

### 2.2 非目标

1. 不做断点续传。
2. 不做上传任务中心与独立进度订阅接口。
3. 不做跨会话共享上传状态。

---

## 3. 前置改造（必须先做）

### 3.1 前端 Terminal 面板门禁

现状问题：前端当前会根据 `tool_execution_state=running` 推断交互式工具，可能误命中非 `ssh_execute` 工具。

改造要求：

1. 仅当 `toolName === 'ssh_execute'` 时，允许进入 Terminal 交互状态。
2. 发送 `interactive/input` 前再次校验当前工具名，非 `ssh_execute` 直接拦截。
3. Terminal UI 渲染条件增加工具名白名单。

预期效果：

1. upload 工具不会触发 Terminal 输入框。
2. 现有 ssh_execute 交互行为保持不变。

### 3.2 后端 input 通道二次校验（建议同批）

改造要求：

1. `handleInteractiveInput` 在校验 `handler/subSeq` 后，增加“当前工具是否允许该输入类型”的校验。
2. 对不支持的输入返回明确业务错误。

### 3.3 toolargs 就绪信号（建议同批，作为前置）

现状问题：`toolargs` 可能流式追加，前端无法仅靠“当前可解析 JSON”判断参数是否最终稳定。

改造要求：

1. 为 tool section 增加字段 `argsReady`，create 初始值为 `false`。
2. 由 AI Handler 在确认 `toolargs` 完整后发送 update 事件：`argsReady=true`。
3. `argsReady` 仅允许单向变化：`false -> true`，不回退。
4. 前端 upload 面板必须在 `argsReady=true` 后才允许弹出。

---

## 4. 目标交互流程

1. 用户在聊天中表达上传意图（例如“上传文件到某路径”）。
2. AI 触发 upload 工具（传 `envId/path/overwrite`）。
3. 后端创建 tool section（`argsReady=false`），进入 `wait`（或 `running`），并保存可交互控制器。
4. AI Handler 在 `toolargs` 完整后发送 update，将 `argsReady` 刷新为 `true`。
5. 前端捕捉该工具调用（按 `toolname` 精确匹配，且 `argsReady=true`），弹上传面板。
6. 用户选择文件，前端调用上传 API 执行上传。
7. 前端将上传结果通过 `interactive/input` 回传给 upload 工具。
8. upload 工具将结果转为 `toolrsp`，状态置为 `completed` 或 `error`。
9. AI 收到工具结果后继续生成自然语言回复。

---

## 5. Upload 工具协议设计

## 5.1 工具名

`ssh_upload_request`

## 5.2 入参（toolargs）

```json
{
  "envId": "ssh_env_001",
  "path": "/home/developer/uploads",
  "overwrite": false,
  "accept": "*/*",
  "maxFiles": 20
}
```

字段说明：

1. `envId`：目标 SSH 环境 ID（必填）。
2. `path`：目标上传目录（必填）。
3. `overwrite`：是否允许覆盖（可选，默认 false）。
4. `accept`：前端文件选择器过滤（可选）。
5. `maxFiles`：前端限制最多文件数（可选）。

约束：

1. 前端必须读取 `toolargs`，不得从自然语言消息中解析路径或环境。
2. 前端必须等待 `argsReady=true`，再将 `toolargs` 作为最终参数使用。

## 5.3 input 回传（前端 -> 工具）

通过 `POST /sessions/{sessionId}/interactive/input` 的 `input` 字段传 JSON 字符串：

```json
{
  "status": "success",
  "envId": "ssh_env_001",
  "path": "/home/developer/uploads",
  "summary": {
    "total": 2,
    "succeeded": 2,
    "failed": 0
  },
  "files": [
    {
      "name": "README.md",
      "path": "/home/developer/uploads/README.md",
      "size": 3276,
      "status": "success"
    }
  ],
  "message": "uploaded"
}
```

`status` 枚举：

1. `success`：全部成功。
2. `partial`：部分成功。
3. `failed`：全部失败。
4. `cancelled`：用户取消。

## 5.4 工具输出（toolrsp）

工具应将回传结构规范化后写入 `toolrsp`，供 AI 直接消费，至少包含：

1. `status`
2. `envId`
3. `path`
4. `summary`
5. `files`
6. `message`（可选）

---

## 6. 前端设计

## 6.1 触发条件

1. `toolname === 'ssh_upload_request'`。
2. `argsReady === true`。
3. `toolargs` 解析成功且包含必填 `envId/path`。
4. 不复用 Terminal 面板。

## 6.2 上传面板最小字段

1. 目标环境：展示 `envId`（可转环境名）。
2. 目标目录：展示 `path`。
3. 覆盖策略：展示 `overwrite`。
4. 文件选择区：支持多文件。
5. 操作按钮：上传、取消。

## 6.3 行为

1. 点击上传：调用 `POST /ssh-environments/{envId}/upload`。
2. 上传结束：将响应组装为 input 回传 JSON。
3. 点击取消：回传 `status=cancelled`。

---

## 7. 后端设计

## 7.1 新增工具

在内置工具注册中新增 `ssh_upload_request`：

1. execute 时返回 `ToolExecutionController`。
2. controller 负责等待前端 input 并在收到后完成工具结果。
3. 超时时返回 `error`（例如等待 5 分钟）。

## 7.2 input 通道限制

1. 现有 `interactive/input` 通道继续复用。
2. 按 `subSeq` 精确路由到当前工具控制器。
3. 对输入内容做 JSON 解析与 schema 校验。

## 7.3 argsReady 产出规则

1. tool section create 时：`argsReady=false`。
2. AI Handler 完成 toolargs 组装后：发送 update（`argsReady=true`）。
3. 数据库存储与 SSE 回放应包含 `argsReady`，确保断线恢复一致。

## 7.4 错误建议

建议新增明确错误消息：

1. `INTERACTIVE_HANDLER_NOT_FOUND`
2. `INTERACTIVE_TOOL_MISMATCH`
3. `INTERACTIVE_INPUT_UNSUPPORTED`
4. `UPLOAD_TOOL_INPUT_INVALID`

---

## 8. 状态机

upload 工具状态流：

1. `wait`：已发起上传请求，等待用户操作。
2. `running`：前端已开始上传（可选是否进入 running，建议进入）。
3. `completed`：收到成功或部分成功回传。
4. `error`：回传失败、超时、校验失败。

参数就绪子状态：

1. `argsReady=false`：参数未稳定，前端不得触发上传面板。
2. `argsReady=true`：参数稳定，前端可触发上传面板。

说明：

1. `cancelled` 建议体现在 `toolrsp.status`，并最终落为 `completed` 或 `error`，二选一即可（建议 `completed + status=cancelled`）。

---

## 9. 实施顺序

Phase 1（前置，必须）：

1. 前端 Terminal 门禁：仅 `ssh_execute` 可进入 Terminal 输入态。
2. 后端 interactive/input 增强校验与明确错误。
3. 增加并联通 `argsReady`（后端产出 + 前端门禁消费）。

Phase 2（工具闭环）：

1. 后端新增 `ssh_upload_request` 工具。
2. 前端新增 upload 面板，识别 `ssh_upload_request`。
3. 前端上传后通过 input 回传结构化结果。

Phase 3（收敛与验证）：

1. 完成端到端联调。
2. 补充异常路径测试（取消、超时、部分成功、路径非法）。

---

## 10. 验收标准

1. `ssh_execute` 仍可通过 Terminal 面板进行输入。
2. 非 `ssh_execute` 工具不会出现 Terminal 输入框。
3. `ssh_upload_request` 能触发上传面板并完成上传。
4. 上传结果可通过 input 回传，并正确写入 `toolrsp`。
5. AI 能基于结构化 `toolrsp` 给出稳定后续回复。
6. 任一环节失败时，前后端能给出明确错误并结束工具状态。
