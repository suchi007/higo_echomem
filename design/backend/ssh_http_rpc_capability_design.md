# SSH 能力 HTTP-RPC 设计

## 1. 背景

当前 SSH 命令执行应继续以 ssh_execute 为中心。
为了让 SSH 环境中的命令访问平台能力（如 model.call），本方案引入独立的能力控制通道：通过 SSH 反向端口映射暴露 HTTP-RPC 入口，而不是通过 wrapper 注入命令脚本。

设计目标：

1. 保持 ssh_execute 的命令执行与终端交互行为不变。
2. 在 ssh_switch 阶段准备能力入口，并通过 SSH 反向映射暴露到远端本地回环地址。
3. 后续 ssh_execute 命令通过环境变量直接获取能力入口信息。
4. 提供可发现的 help URL：总览、路由列表、单路由帮助。

## 2. 非目标

1. 不新增替代 ssh_execute 的执行工具。
2. 不要求每条命令执行前进行 wrapper 脚本启动。
3. 不向远端脚本暴露长期有效的平台凭证。
4. 不要求远端主机必须能直接访问平台公网 API。

## 3. 总体架构

```mermaid
flowchart LR
  A[平台后端] --> B[ssh_switch]
  B --> C[能力映射管理器]
  C --> D[复用连接池中的 SSH 连接]
  D --> E[ssh2 forwardIn 远端 127.0.0.1:随机端口]
  E --> F[远端回环 HTTP 入口]

  G[ssh_execute 执行命令] --> H[注入环境变量]
  H --> F
  F --> I[SSH 转发流]
  I --> A
```

核心原则：

1. ssh_switch 负责建立或复用当前会话的能力映射。
2. 映射管理器复用现有 SSH 连接，通过 ssh2 forwardIn 在远端回环地址建立入口。
3. 平台将转发连接桥接到能力 HTTP 处理器。
4. ssh_execute 为每次命令执行临时生成认证 key，并注入入口地址与该 key。
5. 远端命令仅访问远端本地 127.0.0.1，不直接访问平台公网地址。

## 4. 生命周期

### 4.1 在 ssh_switch 阶段

1. 解析当前 ssh_environment_id、session 标识、context_path。
2. 确保能力映射存在；若当前 session 与 SSH 连接上不存在映射则创建，存在则直接复用。
3. 复用 SSH 连接并执行：forwardIn(127.0.0.1, 0)。
4. 获取远端分配端口并注册转发流处理。
5. 写入会话态元数据：
   - endpoint base URL
   - allowed capability set
   - reverse mapping id / remote port
  - mapping state
6. 返回 switch 结果并标注 capability readiness。

### 4.2 在 ssh_execute 阶段

执行命令前注入环境变量：

1. HIGO_CAP_BASE_URL
2. HIGO_CAP_AUTH_KEY
3. HIGO_CAP_HELP_URL
4. HIGO_CAP_TIMEOUT_MS

其中认证 key 由 ssh_execute 在本次执行开始前临时生成，至少绑定：

1. execution id
2. session id
3. ssh environment id
4. context path
5. capability allowlist
6. issued_at

该 key 仅服务当前这一次 ssh_execute，从执行开始时生效，到执行结束时立即失效，不复用于后续执行。

其中 HIGO_CAP_BASE_URL 必须为远端回环地址：

1. http://127.0.0.1:<forwarded_port>/capabilities

命令本身执行路径保持不变，不混入控制协议帧。

### 4.3 运行时能力调用

远端进程发起普通 HTTP 请求：

1. POST ${HIGO_CAP_BASE_URL}/rpc/model.call
2. 请求头携带 auth key
3. 返回结构化 JSON 结果

请求经 SSH 反向映射回到平台能力处理器。

平台收到请求后必须先完成认证，再进入能力路由：

1. 解析 Authorization 头中的 bearer auth key
2. 校验 auth key 完整性与签名或摘要是否合法
3. 校验 execution id、session id、ssh environment id 是否与当前会话和执行上下文一致
4. 校验当前请求 method 是否在 auth key 绑定的 allowlist 中
5. 校验对应 execution 仍处于运行中，且 auth key 未被吊销
6. 任一项失败都返回认证错误，不进入业务处理器

## 5. 端点契约

基础前缀：

1. /capabilities

必选路由：

1. GET /capabilities/help
2. GET /capabilities/help/routes
3. GET /capabilities/help/routes/:routeId
4. POST /capabilities/rpc/:method

### 5.1 Help 总览

GET /capabilities/help 返回：

1. 服务概述
2. 鉴权方式
3. 版本信息
4. 路由与方法文档入口

### 5.2 路由列表

GET /capabilities/help/routes 返回：

1. route id
2. method
3. path
4. 简要说明

### 5.3 单路由帮助

GET /capabilities/help/routes/:routeId 返回：

1. 请求字段与 schema
2. 必填/可选
3. 返回结构
4. 错误码
5. 示例

### 5.4 RPC 调用

POST /capabilities/rpc/:method

请求：

1. JSON body：request_id + params
2. Authorization: Bearer <auth_key>

返回：

1. 成功：{ ok: true, result: ... }
2. 失败：{ ok: false, error: { code, message, detail } }

MVP 方法集：

1. model.call
2. focus.update
3. sub_agent.launch

## 6. 安全模型

### 6.1 隧道边界

1. 能力入口仅绑定远端 127.0.0.1。
2. 不在远端暴露公网监听端口。
3. 必须同时满足本地可达与 auth key 验证。

### 6.2 Auth Key 作用域

auth key 必须绑定：

1. execution id
2. session id
3. ssh environment id
4. context path
5. capability allowlist

### 6.3 Auth Key 生命周期

1. 由 ssh_execute 在命令启动前临时签发。
2. 不设计 expires_at，不使用 TTL。
3. auth key 的生命周期严格等于单次 ssh_execute 的执行过程。
4. 命令结束、会话结束、切环境、连接断开时强制失效。
5. 不允许在多次 ssh_execute 之间复用同一个 auth key。

### 6.4 访问控制

1. execution/session/env 不匹配拒绝。
2. 方法不在 allowlist 拒绝。
3. execution 已结束的 auth key 拒绝。
4. 已吊销 auth key 拒绝。
5. 平台必须在进入业务处理器前完成上述校验。

### 6.5 保密要求

1. auth key 仅在执行上下文注入。
2. 避免 auth key 写入命令输出与日志。
3. 诊断信息必须脱敏
4. 会话结束、连接关闭时关闭 reverse mapping

### 6.6 Auth Key 签发与保存

1. auth key 必须由平台在 `ssh_execute` 启动前生成，远端不能自造。
2. auth key 建议使用高熵随机值，作为不可推导的 bearer secret，而不是让远端可自行拼装或签名。
3. 平台必须在内存态保存一份 execution 绑定记录，至少包含：
  - auth key 摘要值
  - execution id
  - session id
  - ssh environment id
  - context path
  - capability allowlist
  - mapping id
  - execution state
4. 平台不得把 auth key 明文写入数据库或长期落盘。
5. 平台日志中若需要关联请求，只记录 auth key 指纹前缀，不记录完整值。

### 6.7 Auth Key 校验流程

1. HTTP 入口先执行认证中间件，再进入 help 或 rpc 路由处理器。
2. 中间件从 `Authorization: Bearer <auth_key>` 提取原始值。
3. 对原始值计算摘要，并在内存态 execution 绑定表中查找匹配记录。
4. 若找不到绑定记录，直接返回 `CAP_UNAUTHORIZED`。
5. 若 execution state 不是 running，直接返回 `CAP_UNAUTHORIZED`。
6. 若当前 SSH mapping id 与绑定记录不一致，直接返回 `CAP_UNAUTHORIZED`。
7. 若当前请求 method 不在 allowlist 中，返回 `CAP_METHOD_NOT_ALLOWED`。
8. 只有在以上校验全部通过后，才把 execution 绑定信息挂到 request context 供后续处理器使用。

### 6.8 Execution State 判定

1. `ssh_execute` 创建 execution 时注册 `running` 状态。
2. 当命令正常结束、异常退出、被 stop、中断、SSH 通道关闭时，统一把 execution state 切到非 running。
3. auth key 是否有效，不通过时间判断，只通过 execution state 是否仍为 `running` 判断。
4. 若后端进程重启导致内存态 execution 绑定记录丢失，所有旧 auth key 都必须立即失效。
5. 因此 capability HTTP 服务必须接受“服务重启后远端进程拿着旧 key 调用会失败”这一行为。

## 7. 兼容性要求

1. ssh_execute 的输出行为保持不变。
2. 现有终端流、resize、stop 行为保持不变。
3. MVP 不要求新增前端终端协议。

## 8. 故障与恢复

### 8.1 映射不可用

1. ssh_execute 仍可执行命令。
2. 省略能力相关环境变量或标记不可用。
3. 命令通过缺失 HIGO_CAP_BASE_URL 自行降级。

### 8.2 接口超时

1. 返回结构化错误码 CAP_TIMEOUT。
2. 返回可重试提示。

### 8.3 鉴权失败

1. 返回 CAP_UNAUTHORIZED。
2. 不产生能力副作用。

### 8.4 反向映射断开

1. 检测 forwardIn 通道关闭或 SSH 重连。
2. 标记映射失效，并在下一次 ssh_switch 或下一次需要能力调用前重建。
3. 返回 CAP_TUNNEL_UNAVAILABLE。

## 9. 可观测性

每次能力请求记录：

1. session id
2. env id
3. method
4. route
5. latency_ms
6. result status

敏感值（auth key、完整 payload）必须脱敏。

## 10. 实施计划

### 10.1 后端组件落点

为避免实现时重新拆层，MVP 建议直接挂载到现有后端结构：

1. SSH 连接复用与 reverse mapping 生命周期：放在 `SshConnectionPoolService` 关联的 SSH 模块内管理。
2. `ssh_switch` 只负责切换当前 SSH 环境，并触发 capability mapping 的创建或复用。
3. `ssh_execute` 负责为单次 execution 生成 `auth key` 并注入环境变量。
4. capability HTTP 入口单独放在 backend 的 controller/service 中，不混入 `ssh_execute` 的 stdout/stderr 流。
5. execution 绑定记录放在 session tool runtime 可访问的内存服务里，不写数据库。

### 10.2 建议新增服务

MVP 建议新增以下服务或同等职责对象：

1. `SshCapabilityMappingService`
  - 负责按 `session id + ssh environment id` 维护 reverse mapping。
  - 负责保存 `mapping id`、`remote port`、`mapping state`。
  - 负责在 SSH 连接断开时清理映射状态。
2. `SshCapabilityExecutionAuthService`
  - 负责生成高熵 `auth key`。
  - 负责保存 `auth key hash -> execution binding` 内存映射。
  - 负责 execution 结束时删除绑定记录。
3. `SshCapabilityAuthMiddleware` 或等价 guard/interceptor
  - 负责 capability HTTP 入口鉴权。
  - 负责把绑定后的 execution context 挂到 request。
4. `SshCapabilityGatewayService`
  - 负责 `/capabilities/help` 与 `/capabilities/rpc/:method` 的统一分发。
  - 负责把 `model.call`、`sub_agent.launch`、`focus.update` 路由到现有能力实现。

### 10.3 与现有代码的对应关系

结合当前代码结构，建议直接基于以下锚点实现：

1. `dev/backend/src/modules/session/tools/builtins/ssh-execute.tool.ts`
  - 在真正执行命令前申请 capability execution auth context。
  - 将 `HIGO_CAP_BASE_URL`、`HIGO_CAP_AUTH_KEY`、`HIGO_CAP_HELP_URL` 注入命令环境。
  - 在 execution settle、abort、channel close 时通知 auth 服务回收绑定记录。
2. `dev/backend/src/modules/ssh/services/ssh-connection-pool.service.ts`
  - 提供 capability mapping 服务复用的 SSH 连接入口。
  - 在 `disconnect`、`restart`、`onModuleDestroy` 路径触发 mapping 清理。
3. `dev/backend/src/modules/session/providers.ts`
  - 将新的 capability auth service 注册到 session 运行时 provider 集合，供 `ssh_execute` 与 capability controller 共享。
4. `dev/backend/src/modules/ssh/services/ssh-connection.ts`
  - 若当前封装未暴露 `forwardIn` 所需能力，则在该层增加最小必要封装。

### 10.4 请求上下文对象

capability auth 通过后，建议向 request context 注入统一对象：

```ts
interface CapabilityRequestContext {
  executionId: string;
  sessionId: string;
  sshEnvironmentId: string;
  contextPath?: string;
  allowMethods: string[];
  mappingId: string;
}
```

要求：

1. help 与 rpc 路由共用同一套 capability request context。
2. 下游能力处理器不得自行重新解析 auth key。
3. 所有权限判断都基于这个 context 完成。

### 10.5 单次 ssh_execute 时序

MVP 建议按以下顺序落地：

1. `ssh_execute` 解析当前 `session id`、`ssh environment id`、`context path`。
2. `ssh_execute` 向 `SshCapabilityMappingService` 获取当前 session 绑定的 capability mapping。
3. 若 mapping 不存在或已失效，则先创建或重建 reverse mapping。
4. `ssh_execute` 向 `SshCapabilityExecutionAuthService` 申请新的 execution auth context。
5. auth 服务生成随机 `auth key`，保存摘要绑定，并返回注入所需环境变量。
6. `ssh_execute` 组装最终命令环境并启动远端命令执行。
7. 远端命令若访问 capability HTTP 入口，请求先经过 auth middleware。
8. middleware 查 execution 绑定记录并确认 execution state 为 `running`。
9. 业务处理完成后正常返回，不改变 execution 绑定状态。
10. 一旦命令结束、用户 stop、SSH channel close、执行异常退出，`ssh_execute` 必须调用 auth 服务回收绑定记录。
11. 若 SSH 连接整体断开，mapping 服务与 auth 服务都必须执行兜底清理。

### 10.6 持久化边界

1. capability mapping 与 execution auth 绑定都只保存在内存中。
2. MVP 不新增数据库表，不新增 migration。
3. 服务重启后的状态恢复依赖新的 `ssh_switch` 和新的 `ssh_execute` 重建。
4. 因此设计上接受“重启后旧 mapping 与旧 auth key 全失效”。

### 10.7 能力方法到现有实现的映射

为避免为 capability HTTP 再造一套业务内核，MVP 建议把 HTTP 层只作为“鉴权 + 参数归一化 + 分发”外壳，底层尽量复用现有服务或内置工具。

#### 10.7.1 model.call

1. HTTP 路由：`POST /capabilities/rpc/model.call`
2. 参数归一化后直接调用 `AiService`，不通过 tool registry 再绕一层。
3. 推荐优先复用 `AiService.chatCompletion(...)` 作为一次性文本返回接口。
4. `params.input.text` 映射为 user message。
5. `params.instructions` 若存在，映射为 system message。
6. `params.model_profile` 在 MVP 中先映射到平台允许的固定模型档位，不能让远端直接传任意模型名。
7. 返回时把最终文本结果包装回 capability 协议的 `result.output.text`。

#### 10.7.2 sub_agent.launch

1. HTTP 路由：`POST /capabilities/rpc/sub_agent.launch`
2. 底层优先复用现有 `sub_agent` 内置工具的 launch 语义，不单独实现第二套子 agent 调度器。
3. capability gateway 在入参归一化后，构造等价的 tool args：
  - `action = "launch"`
  - `tasks = [...]`
  - `wait_mode` 使用 capability 默认值
4. `context_path` 必须先经过与现有 `sub-agent.tool.ts` 一致的上下文路径校验规则。
5. 返回结果尽量保持与现有 launch accepted/rejected 结构一致，再包裹进 capability `result`。

#### 10.7.3 focus.update

1. HTTP 路由：`POST /capabilities/rpc/focus.update`
2. 底层优先复用现有 `focus_update` 工具所使用的 `MessageService.updateMessageFocus(...)` 能力。
3. capability gateway 在校验后，将 capability params 归一化为：
  - `purpose`
  - `uri`
  - `title`
  - `note`
4. `effectiveAtSeq` 在 capability 场景中默认取当前 context 的最新 seq，不要求远端显式传值。
5. `uri` 类型判定继续沿用现有 `focus-update.tool.ts` 中的规则，不在 capability 层重新发明分类逻辑。

### 10.8 Gateway 层职责边界

capability gateway 必须只承担以下职责：

1. 认证与 request context 注入。
2. capability params 到现有服务/工具参数的归一化。
3. capability 协议层错误码包装。
4. 调用链日志与脱敏。

capability gateway 不应承担：

1. 重写现有子 agent 调度逻辑。
2. 重写上传结果模型。
3. 重写 focus 类型识别规则。
4. 直接把远端传入字段原样透传到平台内部服务而不做约束。

### Phase 1：控制面

1. 新增 ssh_switch 使用的能力映射管理器。
2. 在执行态保存 endpoint/auth key/execution 绑定元数据。
3. 将 ssh2 reverse mapping 生命周期纳入 SSH 连接池管理。

### Phase 2：执行注入

1. 更新 ssh_execute 的环境变量注入路径。
2. 仅在映射就绪时注入能力变量。
3. 注入远端回环地址（127.0.0.1:forwarded_port），不注入平台公网地址。
4. 在 execution 创建时登记 auth key 摘要与 execution 绑定记录。
5. 在 execution 结束路径统一清理 auth key 绑定记录。

### Phase 3：HTTP-RPC 服务

1. 实现 /capabilities/help 系列路由。
2. 实现 /capabilities/rpc/:method 分发。
3. 对接现有能力处理器。
4. 实现 ssh2 转发流到 HTTP 处理的桥接适配。
5. 在入口增加 capability auth middleware，并把 execution 绑定信息注入 request context。

### Phase 4：文档与示例

1. 补充各路由 curl 示例。
2. 提供 bash/python/node 调用示例。

## 11. 验收标准

1. ssh_switch 能报告当前环境 capability mapping ready。
2. ssh_execute 行为不变，并可收到能力环境变量（远端回环 URL）。
3. GET /capabilities/help 与路由帮助可用。
4. POST /capabilities/rpc/model.call 在有效 auth key 下可返回模型结果。
5. 无效、执行已结束或已吊销的 auth key 被结构化拒绝。
6. help 返回的 schema 与实际实现一致，远端命令可据此自动发现调用方式。
7. model.call、sub_agent.launch、focus.update 都具备稳定的请求/响应定义与错误码。

## 12. Help 接口详细设计

### 12.1 GET /capabilities/help

用途：

1. 返回整个能力服务的概览。
2. 告诉远端命令有哪些顶级入口可用。
3. 作为命令行里 `curl "$HIGO_CAP_HELP_URL"` 的首个落点。

响应建议：

```json
{
  "ok": true,
  "service": {
    "name": "higo-ssh-capability-gateway",
    "version": "1.0.0",
    "transport": "http-rpc-over-ssh-reverse-mapping",
    "auth": "per-execution-bearer-auth-key",
    "session_bound": true
  },
  "session": {
    "ssh_environment_id": "env-123",
    "context_path": "/ops",
    "auth_key_scope": "single-ssh_execute"
  },
  "links": {
    "routes": "/capabilities/help/routes",
    "invoke": "/capabilities/rpc/{method}"
  },
  "capabilities": [
    "model.call",
    "focus.update",
    "sub_agent.launch"
  ]
}
```

### 12.2 GET /capabilities/help/routes

用途：

1. 返回全部可发现路由。
2. 支持脚本自动列举可用能力。

响应建议：

```json
{
  "ok": true,
  "routes": [
    {
      "route_id": "help.root",
      "method": "GET",
      "path": "/capabilities/help",
      "description": "能力网关总览"
    },
    {
      "route_id": "help.routes",
      "method": "GET",
      "path": "/capabilities/help/routes",
      "description": "列出全部帮助路由"
    },
    {
      "route_id": "rpc.model.call",
      "method": "POST",
      "path": "/capabilities/rpc/model.call",
      "description": "调用平台模型能力"
    },
    {
      "route_id": "rpc.sub_agent.launch",
      "method": "POST",
      "path": "/capabilities/rpc/sub_agent.launch",
      "description": "发起子 agent 调用"
    },
    {
      "route_id": "rpc.focus.update",
      "method": "POST",
      "path": "/capabilities/rpc/focus.update",
      "description": "更新当前焦点对象"
    }
  ]
}
```

### 12.3 GET /capabilities/help/routes/:routeId

用途：

1. 返回单一路由的完整说明。
2. 供远端脚本或人工调试时查看精确 schema。

例如 `GET /capabilities/help/routes/rpc.model.call`：

```json
{
  "ok": true,
  "route": {
    "route_id": "rpc.model.call",
    "method": "POST",
    "path": "/capabilities/rpc/model.call",
    "description": "调用平台模型能力",
    "request_schema": {
      "type": "object",
      "required": ["request_id", "params"],
      "properties": {
        "request_id": { "type": "string" },
        "params": {
          "type": "object",
          "required": ["input"],
          "properties": {
            "model_profile": { "type": "string" },
            "context_mode": { "type": "string", "enum": ["isolated"] },
            "input": {
              "type": "object",
              "required": ["text"],
              "properties": {
                "text": { "type": "string" }
              }
            }
          }
        }
      }
    },
    "response_schema": {
      "type": "object",
      "properties": {
        "ok": { "type": "boolean" },
        "result": {
          "type": "object",
          "properties": {
            "output": {
              "type": "object",
              "properties": {
                "text": { "type": "string" }
              }
            }
          }
        }
      }
    },
    "errors": [
      "CAP_UNAUTHORIZED",
      "CAP_TIMEOUT",
      "MODEL_CALL_PROFILE_NOT_ALLOWED",
      "MODEL_CALL_SCHEMA_INVALID",
      "MODEL_CALL_UPSTREAM_ERROR"
    ],
    "example": {
      "curl": "curl -sS -X POST \"$HIGO_CAP_BASE_URL/rpc/model.call\" -H \"Authorization: Bearer $HIGO_CAP_AUTH_KEY\" -H \"Content-Type: application/json\" -d '{\"request_id\":\"req-1\",\"params\":{\"model_profile\":\"fast\",\"context_mode\":\"isolated\",\"input\":{\"text\":\"hello\"}}}'"
    }
  }
}
```

## 13. 通用 RPC 请求/响应协议

### 13.1 请求结构

所有 `POST /capabilities/rpc/:method` 统一采用：

```json
{
  "request_id": "req-123",
  "params": {}
}
```

约束：

1. `request_id` 必须由调用方生成，用于日志关联与重试判定。
2. `params` 必须是 JSON object。
3. 不接受裸字符串、裸数组作为顶层 body。

### 13.2 成功响应结构

```json
{
  "ok": true,
  "request_id": "req-123",
  "result": {}
}
```

### 13.3 失败响应结构

```json
{
  "ok": false,
  "request_id": "req-123",
  "error": {
    "code": "MODEL_CALL_SCHEMA_INVALID",
    "message": "input.text is required",
    "detail": {}
  }
}
```

### 13.4 通用错误码

| 错误码 | 含义 |
| --- | --- |
| `CAP_UNAUTHORIZED` | auth key 缺失、无效、对应执行已结束或已吊销 |
| `CAP_METHOD_NOT_ALLOWED` | 当前 method 不在 allowlist |
| `CAP_REQUEST_INVALID` | body 结构非法 |
| `CAP_TIMEOUT` | 平台处理超时 |
| `CAP_TUNNEL_UNAVAILABLE` | SSH reverse mapping 已断开 |
| `CAP_INTERNAL_ERROR` | 平台内部错误 |

## 14. 能力方法详细设计

### 14.1 model.call

路由：

1. `POST /capabilities/rpc/model.call`

用途：

1. 让 SSH 环境中的命令请求平台模型能力。
2. 适用于一次性文本生成、总结、解释、转换等场景。

请求 params：

```json
{
  "model_profile": "fast",
  "context_mode": "isolated",
  "instructions": "可选附加指令",
  "input": {
    "text": "讲一个笑话"
  },
  "response": {
    "format": "text"
  }
}
```

字段约束：

1. `input.text` 必填。
2. `context_mode` MVP 仅允许 `isolated`。
3. `model_profile` 若缺省则由平台按当前默认档位推断。

成功响应 result：

```json
{
  "output": {
    "text": "这里是模型输出"
  },
  "meta": {
    "model_profile": "fast",
    "model_resolved": "gpt-5.4-fast",
    "duration_ms": 842
  }
}
```

专用错误码：

| 错误码 | 含义 |
| --- | --- |
| `MODEL_CALL_PROFILE_NOT_ALLOWED` | 当前调用不允许使用该模型档位 |
| `MODEL_CALL_CONTEXT_MODE_UNSUPPORTED` | 当前 context_mode 不支持 |
| `MODEL_CALL_SCHEMA_INVALID` | 请求字段不满足要求 |
| `MODEL_CALL_UPSTREAM_ERROR` | 上游模型服务失败 |
| `MODEL_CALL_OUTPUT_TOO_LARGE` | 输出过大 |

### 14.2 sub_agent.launch

路由：

1. `POST /capabilities/rpc/sub_agent.launch`

用途：

1. 让远端命令请求平台启动子 agent 完成特定任务。

请求 params：

```json
{
  "prompt": "请总结当前目录的部署脚本风险",
  "context_path": "/ops/service-a",
  "model": "GPT-5.4",
  "task_type": "analysis"
}
```

字段约束：

1. `prompt` 必填。
2. `context_path` 若提供，必须受当前会话 context_path 约束。
3. `task_type` 取值由平台定义，MVP 可允许 `analysis`、`codegen`。

成功响应 result：

```json
{
  "launch": {
    "status": "accepted",
    "call_id": "subagent-123"
  }
}
```

专用错误码：

| 错误码 | 含义 |
| --- | --- |
| `SUB_AGENT_PROMPT_REQUIRED` | prompt 缺失 |
| `SUB_AGENT_CONTEXT_PATH_INVALID` | context_path 越界或非法 |
| `SUB_AGENT_MODEL_NOT_ALLOWED` | 不允许使用指定模型 |
| `SUB_AGENT_LAUNCH_FAILED` | 启动失败 |

### 14.3 focus.update

路由：

1. `POST /capabilities/rpc/focus.update`

用途：

1. 让远端命令更新当前前端焦点对象，例如文件、日志、URL 等。

请求 params：

```json
{
  "purpose": "聚焦日志文件",
  "uri": "/api/ssh-environments/env-1/files/var/log/app.log",
  "title": "应用日志",
  "note": "请查看最近错误"
}
```

字段约束：

1. `uri` 必填。
2. `purpose`、`title`、`note` 可选。

成功响应 result：

```json
{
  "focus": {
    "updated": true,
    "uri": "/api/ssh-environments/env-1/files/var/log/app.log"
  }
}
```

专用错误码：

| 错误码 | 含义 |
| --- | --- |
| `FOCUS_URI_REQUIRED` | uri 缺失 |
| `FOCUS_URI_INVALID` | uri 不合法 |
| `FOCUS_UPDATE_FAILED` | 更新失败 |

## 15. 环境变量注入约定

执行 ssh_execute 前注入：

1. `HIGO_CAP_AUTH_KEY`
2. `HIGO_CAP_PROPERTIES_FILE`

其中 `HIGO_CAP_AUTH_KEY` 为 session + ssh环境 + context_path 绑定的执行鉴权 key；其余能力配置写入 `HIGO_CAP_PROPERTIES_FILE` 指向的全局配置文件。

示例：

```bash
HIGO_CAP_AUTH_KEY="<redacted>"
HIGO_CAP_PROPERTIES_FILE="~/.higo/sys/capabilities.properties"
```

`capabilities.properties` 示例：

```properties
version=1
base_url=http\://127.0.0.1\:43127/v1/capabilities
help_url=http\://127.0.0.1\:43127/v1/capabilities/help
timeout_ms=30000
allowed_methods=model.call,focus.update,sub_agent.launch
auth_key_env=HIGO_CAP_AUTH_KEY
```

## 16. 调用示例

### 16.1 查看帮助总览

```bash
HELP_URL=$(grep '^help_url=' "$HIGO_CAP_PROPERTIES_FILE" | cut -d= -f2- | sed 's/\\\\:/:/g')
curl -sS "$HELP_URL" \
  -H "Authorization: Bearer $HIGO_CAP_AUTH_KEY"
```

### 16.2 查看全部路由

```bash
BASE_URL=$(grep '^base_url=' "$HIGO_CAP_PROPERTIES_FILE" | cut -d= -f2- | sed 's/\\\\:/:/g')
curl -sS "$BASE_URL/help/routes" \
  -H "Authorization: Bearer $HIGO_CAP_AUTH_KEY"
```

### 16.3 调用 model.call

```bash
BASE_URL=$(grep '^base_url=' "$HIGO_CAP_PROPERTIES_FILE" | cut -d= -f2- | sed 's/\\\\:/:/g')
curl -sS -X POST "$BASE_URL/rpc/model.call" \
  -H "Authorization: Bearer $HIGO_CAP_AUTH_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "request_id": "req-model-1",
    "params": {
      "model_profile": "fast",
      "context_mode": "isolated",
      "input": { "text": "讲一个笑话" }
    }
  }'
```

### 16.4 调用 sub_agent.launch

```bash
curl -sS -X POST "$HIGO_CAP_BASE_URL/rpc/sub_agent.launch" \
  -H "Authorization: Bearer $HIGO_CAP_AUTH_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "request_id": "req-subagent-1",
    "params": {
      "prompt": "分析当前目录中的部署风险",
      "context_path": "/ops/service-a",
      "task_type": "analysis"
    }
  }'
```

### 16.5 调用 focus.update

```bash
curl -sS -X POST "$HIGO_CAP_BASE_URL/rpc/focus.update" \
  -H "Authorization: Bearer $HIGO_CAP_AUTH_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "request_id": "req-focus-1",
    "params": {
      "purpose": "聚焦日志",
      "uri": "/api/ssh-environments/env-1/files/var/log/app.log",
      "title": "应用日志"
    }
  }'
```
6. 会话结束/连接断开时 reverse mapping 能正确回收。
7. ssh_execute 既有终端交互能力无回归。
