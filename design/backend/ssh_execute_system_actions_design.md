# ssh_execute 系统动作桥设计（讨论稿）

## 1. 背景

当前 `ssh_execute` 的能力边界很明确：

1. 它本质上是“远端 PTY 命令执行器”。
2. 后端目前只给它两类交互原语：文本 `stdin` 和 `resize`。
3. 它可以持续流式输出，但不能在执行过程中安全地调用平台内部能力。

而业务上已经出现更高阶诉求：希望在 `ssh_execute` 执行期间，命令本身可以触发一些“系统调用”，例如：

1. 调模型做一次补全、分析、总结。
2. 调 `sub_agent` 做较重的并发调查。
3. 触发一次上传请求，让前端选文件并回传上传结果。
4. 触发 `focus_update`，让界面聚焦到文件、URL 或映射应用。

如果直接把这些能力暴露成“远端 shell 可随意访问的平台 API”，会有几个明显问题：

1. 权限边界失真：远端环境会间接获得平台内部能力。
2. 会话归属不清：平台动作很难准确回挂到当前 `ssh_execute` 运行实例。
3. 人机协作难落地：上传这类动作并不是同步函数，而是需要前端参与。
4. 流式协议会失控：普通 stdout 和系统动作结果混在一起，很难稳定解析。

所以这里不建议把 `ssh_execute` 直接改成“任意平台 API 入口”，而是建议引入一层受控桥接：

`ssh_execute` 仍负责远端命令执行；平台能力通过一套显式的 `system action bridge` 暴露给远端命令按协议申请调用。

---

## 2. 目标与非目标

### 2.1 目标

1. 允许 `ssh_execute` 在运行中触发受控的平台动作。
2. 平台动作复用现有能力，而不是重复造一套新工具。
3. 动作结果能回到当前远端命令，支持命令继续推进。
4. 保持现有 `ssh_execute` 的交互式命令能力不退化。
5. 前端能感知这些动作，并在必要时参与人机协作。

### 2.2 非目标

1. 不让远端 shell 直接持有平台用户身份令牌。
2. 不让远端任意进程无协议地调用内部后端服务。
3. 不在首版支持多动作并发复用同一个 PTY 控制通道。
4. 不替代现有异步命令运行时设计；本方案是增量桥接层。

---

## 3. 核心判断

### 3.1 `ssh_execute` 不应升级成“任意平台脚本宿主”

从现有实现看，`ssh_execute` 当前控制器只有：

1. `sendDynamicInput(data)`
2. `abort()`

也就是说它的运行模型还是“一个远端交互命令 + 一个 PTY”。

如果把模型调用、sub-agent、上传、人机协作全部直接塞进 `ssh_execute` 语义里，而没有新的桥接抽象，会出现两个后果：

1. `ssh_execute.tool.ts` 会膨胀成一个难维护的大状态机。
2. 后续任何新能力都要继续污染 SSH 执行器，而不是沉淀成平台动作。

因此建议保留分层：

1. `ssh_execute` 负责远端运行与 PTY 生命周期。
2. `system action bridge` 负责解析动作请求、执行平台调用、返回结构化结果。
3. 具体能力仍由各自已有工具/服务负责。

### 3.2 首版要以“显式 helper + 显式帧协议”为入口

不建议首版支持“只要 stdout 某段文本像 JSON 就触发系统动作”。

原因：

1. 误触发风险高。
2. 普通命令输出可能恰好命中保留格式。
3. 无法区分调试日志和真实系统调用。

首版建议只有两种受支持入口：

1. 远端执行包装过的 helper 命令，例如 `higo-action`。
2. helper 按保留帧协议向 PTY 输出动作请求。

只有命中完整帧协议时，后端才把它识别为平台动作；否则一律按普通 stdout 处理。

---

## 4. 核心概念

### 4.1 Ssh Execute Run

`ssh_execute` 的一次执行实例，仍是外层主容器。

建议新增运行期扩展态：

1. `bridge_enabled: boolean`
2. `pending_action_id?: string`
3. `pending_action_type?: string`
4. `pending_action_started_at?: string`

语义：

1. `ssh_execute` 依旧是顶层 tool section。
2. 所有系统动作都挂在这个 run 下面，不能漂成独立顶层对话。
3. 首版同一时刻只允许一个 `pending action`。

### 4.2 System Action

System Action 是“由远端命令申请、由平台本地执行、结果再返回远端命令”的受控调用。

建议首批动作类型：

1. `model_call`
2. `sub_agent`
3. `ssh_upload_request`
4. `focus_update`
5. `help`

其中：

1. `model_call` 是直接走模型网关，不经过顶层聊天回合。
2. `sub_agent` 复用现有 `sub_agent` 工具语义与约束。
3. `ssh_upload_request` 复用现有前端参与式上传链路。
4. `focus_update` 复用当前消息级聚焦写入能力。
5. `help` 用于让远端脚本查询支持哪些动作和参数，降低 prompt/脚本硬编码。

### 4.3 Action Bridge

Action Bridge 是连接 PTY 与平台能力的中间层。

它负责：

1. 从 `ssh_execute` 的输出流中识别动作请求帧。
2. 解析参数并做 schema 校验。
3. 根据动作类型调用对应平台能力。
4. 把执行结果编码为响应帧写回远端命令。
5. 把动作生命周期同步给前端与消息流。

建议新建独立服务，例如：

`ssh-system-action-bridge.service.ts`

避免把全部逻辑堆进 `ssh-execute.tool.ts`。

### 4.4 Remote Helper

Remote Helper 是运行在远端 shell 里的轻量桥接命令，形式上可以是：

1. 一个 shell 脚本
2. 一个 node/python 小工具
3. 一个由平台按需下发的单文件 helper

它的职责不是直接访问后端 API，而是：

1. 把用户要发起的平台动作编码为请求帧。
2. 输出到当前 PTY。
3. 等待后端写回响应帧。
4. 将结果以 exit code / JSON stdout / 环境变量文件等形式返给本地命令。

也就是说，远端看到的是一个类似 `higo-action` 的命令，而真正的平台执行发生在后端。

---

## 5. 协议总览

### 5.1 设计原则

协议必须满足：

1. 与普通 stdout 可区分。
2. 能支持 JSON 负载。
3. 能支持 request/response 配对。
4. 不要求前端理解远端协议细节。

### 5.2 请求帧

建议采用保留边界帧，而不是“单行 JSON 猜测”。

示例：

```text
__HIGO_ACTION_BEGIN__ 7f3d2b1c model_call
{"version":1,"action":"model_call","payload":{"purpose":"总结日志异常","prompt":"..."}}
__HIGO_ACTION_END__ 7f3d2b1c
```

字段语义：

1. 第一行声明 `action_id` 和 `action_type`。
2. 中间正文是完整 JSON。
3. 末行结束帧必须携带同一个 `action_id`。

解析规则：

1. 只有 begin/end 成对且 JSON 校验通过，才视为系统动作。
2. 不完整帧按普通 stdout 透传。
3. 单次动作正文大小应受限，例如 64 KB。

### 5.3 响应帧

后端在动作完成后，通过当前 PTY 的输入通道回写响应帧。

示例：

```text
__HIGO_ACTION_RESULT_BEGIN__ 7f3d2b1c success
{"ok":true,"result":{"summary":"..."}}
__HIGO_ACTION_RESULT_END__ 7f3d2b1c
```

结果态建议统一为：

1. `success`
2. `error`
3. `cancelled`
4. `timeout`

远端 helper 只负责读这个结果帧并退出；用户一般不直接手写协议。

### 5.4 为什么首版仍保留“单动作串行”

因为当前 `ssh_execute` 只有一个 PTY 输入输出通道。

如果允许同一 PTY 内多个动作并发等待响应，会立刻引入：

1. 响应帧乱序。
2. stdin 复用竞争。
3. 人工输入和系统响应串流冲突。

所以首版约束为：

1. 同一 `ssh_execute run` 任意时刻最多 1 个未完成 system action。
2. 当前 action 未完成前，新的 helper 调用直接失败并返回 `SSH_ACTION_CONCURRENT_NOT_ALLOWED`。

---

## 6. 动作能力模型

### 6.1 统一动作接口

建议在后端定义统一接口：

```ts
interface SshSystemActionRequest {
  version: 1;
  action: 'model_call' | 'sub_agent' | 'ssh_upload_request' | 'focus_update' | 'help';
  payload: Record<string, unknown>;
}

interface SshSystemActionResult {
  ok: boolean;
  action: string;
  status: 'success' | 'error' | 'cancelled' | 'timeout';
  result?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
  };
}
```

Bridge 层只处理这两个结构，不直接理解每个动作的细节业务。

### 6.2 model_call

用途：

1. 让远端命令在本次 SSH 流程中请求一次模型推理。
2. 典型场景是让 shell 脚本把日志片段、配置片段交给模型总结。

建议入参：

```json
{
  "purpose": "总结日志异常",
  "prompt": "请总结以下日志中的异常模式",
  "input": "...",
  "model": "optional",
  "temperature": 0.2,
  "maxTokens": 1200
}
```

建议出参：

```json
{
  "summary": "一句话摘要",
  "content": "模型完整输出",
  "usage": {
    "inputTokens": 0,
    "outputTokens": 0
  }
}
```

边界：

1. 不在这个动作里开放工具调用。
2. 它是“纯模型调用”，不是新一轮聊天。
3. 输出长度应受限，避免通过 SSH 桥接绕过平台输出治理。

### 6.3 sub_agent

用途：

1. 让远端命令把更重的调查任务转交给子代理。
2. 返回值仍应受现有 `summary + artifacts` 约束。

建议入参直接贴近现有 `sub_agent(action=launch)` 语义，例如：

```json
{
  "purpose": "调查 nginx 502 根因",
  "tasks": [
    {
      "agent": "Explore",
      "prompt": "检查最近网关代理相关实现与错误处理",
      "context_path": "/ops/investigation"
    }
  ],
  "wait_mode": "all"
}
```

建议返回：

1. `accepted/rejected`
2. 若等待完成，则附带已有 `summary/artifacts`

边界：

1. 仍服从现有 context-path 子路径约束。
2. 仍服从现有并发上限。
3. 不允许通过 `ssh_execute` 桥接绕过 sub-agent 输出 schema。

### 6.4 ssh_upload_request

用途：

1. 让远端命令运行到某一步时，向用户申请上传文件。
2. 上传成功后把结果继续交还给远端命令消费。

建议入参直接复用现有上传工具：

```json
{
  "purpose": "上传 deployment 配置文件",
  "envId": "ssh_env_001",
  "path": "/home/dev/config",
  "overwrite": false,
  "accept": ".env,.yaml",
  "maxFiles": 5
}
```

桥接行为：

1. 后端内部发起一次 `ssh_upload_request`。
2. 前端收到后弹上传面板。
3. 上传 API 完成后，通过现有 interactive input 回传结果。
4. Bridge 等待工具结果完成，再把上传结果响应给远端 helper。

这意味着：

1. 远端命令可以“同步等待”一个本质上由前端参与的动作。
2. 用户侧界面仍保持现有上传工作流，不需要理解 SSH 帧协议。

### 6.5 focus_update

用途：

1. 让远端命令把当前关注资源推给 UI。
2. 例如执行完日志命令后，把 `/api/ssh-environments/:id/files/...` 或某个映射 URL 设为当前 focus。

建议入参复用现有工具：

```json
{
  "purpose": "聚焦部署日志",
  "uri": "/api/ssh-environments/env-1/files/var/log/app.log",
  "title": "部署日志",
  "note": "刚刚执行脚本后的最新日志"
}
```

返回值直接沿用当前 `focus_update` 结果：

1. `success`
2. `contextPath`
3. `effectiveAtSeq`
4. `focus`

### 6.6 help

用途：

1. 给远端 helper 或脚本一个稳定的能力发现入口。
2. 降低 prompt 与脚本对固定参数表的硬编码。

建议支持：

1. `help(action=all)`
2. `help(action=model_call)`
3. `help(action=ssh_upload_request)`

---

## 7. 后端落地建议

### 7.1 分层改造

建议按下面的职责切：

1. `ssh-execute.tool.ts`
   - 继续负责 SSH 连接、PTY、stdout/stderr 流、stdin/resize、abort。
   - 新增“输出帧拦截器”挂点。

2. `ssh-system-action-frame-parser.ts`
   - 从输出流中识别 begin/json/end 三段帧。
   - 处理半包、粘包、不完整帧。

3. `ssh-system-action-bridge.service.ts`
   - 接收解析后的动作请求。
   - 执行动作路由。
   - 写回响应帧。

4. `ssh-system-action-dispatch.service.ts`
   - 负责把 `model_call/sub_agent/ssh_upload_request/focus_update/help` 分发到各自服务或工具执行器。

### 7.2 推荐的复用方式

优先复用现有能力，而不是复制逻辑：

1. `focus_update`：直接复用现有 message service 写 focus。
2. `ssh_upload_request`：优先复用现有工具执行器与 interactive input 控制链。
3. `sub_agent`：优先复用现有 `sub_agent` executor 或其服务层。
4. `model_call`：不要模拟一次完整 AI Handler 顶层回合，直接走模型服务层。

### 7.3 运行状态

建议对前端增加可感知的子状态，而不是只看到一个模糊的 `running`：

1. `running_remote_command`
2. `waiting_system_action`
3. `waiting_user_upload`
4. `waiting_sub_agent`
5. `waiting_model_call`

这些状态不一定要升级成数据库主状态字段，也可以先作为 tool-stream state meta。

### 7.4 UI 呈现建议

一个 `ssh_execute` 工具卡片里追加“内部动作时间线”，例如：

1. `远端命令开始执行`
2. `触发 system action: model_call`
3. `model_call 完成`
4. `触发 system action: ssh_upload_request`
5. `等待用户上传`
6. `上传完成`
7. `远端命令继续执行`

这样用户能理解发生了什么，而不是只看到 SSH 日志突然停住。

---

## 8. 远端 helper 设计建议

### 8.1 用户不应直接书写协议

建议对用户和模型暴露的是 helper 命令，而不是 begin/end 帧。

示例接口：

```bash
higo-action focus_update \
  --purpose "聚焦构建日志" \
  --uri "/api/ssh-environments/env-1/files/var/log/build.log" \
  --title "Build Log"

higo-action model_call \
  --purpose "总结错误" \
  --prompt "请总结以下 stderr" \
  --input-file /tmp/stderr.txt
```

helper 内部职责：

1. 组装 JSON。
2. 写请求帧。
3. 阻塞等待结果帧。
4. 根据结果输出 JSON 并设置 exit code。

### 8.2 返回形式

helper 建议支持两种消费模式：

1. 默认模式：打印结构化 JSON 到 stdout。
2. `--output-file <path>`：将结果写入文件，stdout 只打印摘要。

这样 shell 脚本更容易串接，例如：

```bash
summary=$(higo-action model_call --purpose "总结" --prompt "..." --input-file log.txt | jq -r '.result.summary')
```

### 8.3 部署方式

建议首版不要依赖远端预装复杂运行时。

可选策略：

1. 平台在执行前检测 helper 是否存在；不存在时临时下发一个 shell 版本 helper。
2. 或者把 helper 做成一段 shell function，在 `ssh_execute` 启动命令时注入当前 shell 环境。

第二种方式更适合首版，因为部署成本低，但要注意：

1. 只对当前命令会话生效。
2. 需要处理复杂引用与 shell 兼容性。

---

## 9. 安全与治理

### 9.1 动作白名单

只有明确注册在 bridge 白名单里的动作允许被调用。

首版建议白名单：

1. `model_call`
2. `sub_agent`
3. `ssh_upload_request`
4. `focus_update`
5. `help`

除此之外一律返回：

`SSH_ACTION_NOT_ALLOWED`

### 9.2 参数 schema 校验

每个动作都要独立 schema 校验，不能只做 `JSON.parse()`。

特别要校验：

1. `sub_agent` 的 context path 边界。
2. `ssh_upload_request` 的 envId/path 匹配。
3. `focus_update` 的 URI 长度和类型推断。
4. `model_call` 的 prompt/input 长度上限。

### 9.3 结果长度与流控

系统动作结果写回 PTY 前，也要有输出治理：

1. 单次响应总大小限制。
2. 长文本结果裁剪。
3. 对模型调用结果做 token/字符上限。

否则远端命令可借由桥接把超长内容绕回 SSH 通道，规避原本的消息治理。

### 9.4 审计

每次动作建议记录：

1. `session_id`
2. `context_path`
3. `message_seq/sub_seq`
4. `ssh_env_id`
5. `action_id`
6. `action_type`
7. `started_at/completed_at`
8. `status`
9. `error_code?`

这样后续才能排查：

1. 是远端命令卡住，还是平台动作卡住。
2. 是用户未上传，还是 sub-agent 未回传。
3. 哪种动作最常超时或失败。

---

## 10. 与现有方案的关系

### 10.1 与 `ssh_upload_request`

不是替代关系，而是“桥接复用”。

即：

1. 平台仍保留独立 `ssh_upload_request` 工具。
2. `ssh_execute` 内部只是新增一种“可调用该工具”的桥接能力。

### 10.2 与 `focus_update`

同理，`focus_update` 依旧保持独立、轻量、明确；
`ssh_execute` 只是在运行中可受控地触发它。

### 10.3 与 `sub_agent`

`sub_agent` 继续承担复杂调查与结构化结论提交；
`ssh_execute` 不复制 sub-agent 机制，只提供进入点。

### 10.4 与异步命令运行时

从长期看，用户真正要的可能不是“SSH 能调系统动作”，而是“一个长生命周期命令容器，里面可以调用平台能力”。

这和现有 [async-command-runtime-design.md](/root/vscodeprj/higo2/design/backend/async-command-runtime-design.md) 的方向是一致的。

但两者的关系建议这样定义：

1. `async command` 是上位抽象。
2. 本文方案是对现有 `ssh_execute` 的增量桥接。
3. 后续若 async command 成熟，可以把 `ssh_execute + bridge` 视为其中一种 command environment。

---

## 11. 最小可落地版本（MVP）

建议 MVP 只做以下闭环：

1. `ssh_execute` 支持桥接帧解析。
2. 首版只支持单动作串行。
3. 先接入两个动作：
   - `focus_update`
   - `ssh_upload_request`
4. 前端在 `ssh_execute` 卡片上展示“内部动作状态”。
5. helper 只提供最小 shell 版本。

原因：

1. `focus_update` 最容易验证端到端链路。
2. `ssh_upload_request` 能验证最复杂的人机协作等待态。
3. 两者都不依赖新的模型/子代理调度复杂度。

然后第二阶段再接：

1. `model_call`
2. `sub_agent`

---

## 12. 典型流程示例

### 12.1 远端脚本请求上传配置文件

```text
ssh_execute(command=deploy.sh)
  -> deploy.sh 调用 higo-action ssh_upload_request ...
  -> bridge 解析动作帧
  -> 后端发起 ssh_upload_request
  -> 前端弹上传面板
  -> 用户上传 .env / yaml
  -> 上传结果通过 interactive input 回后端
  -> bridge 收到结果帧并写回远端 helper
  -> deploy.sh 继续执行
```

### 12.2 远端脚本调用模型总结 stderr

```text
build.sh 2> /tmp/build.err
higo-action model_call --purpose "总结构建错误" --prompt "请总结以下 stderr" --input-file /tmp/build.err
```

结果回到脚本后，可以决定：

1. 直接打印摘要。
2. 再触发 `focus_update` 聚焦错误日志。
3. 若摘要显示问题复杂，再触发 `sub_agent`。

### 12.3 远端脚本聚焦一个映射应用

```text
higo-action focus_update \
  --purpose "聚焦新发布应用" \
  --uri "https://demo.example.com/app" \
  --title "预发环境"
```

前端收到后，可直接切到 focus 面板展示当前资源。

---

## 13. 主要风险

1. PTY 是文本通道，不是天然适合 RPC；协议设计必须保守。
2. helper 与人工输入共享 stdin，首版必须限制并发与重入。
3. `sub_agent` 与 `model_call` 若结果过大，容易把 SSH 通道再次变成长文本搬运层。
4. 上传动作会把 `ssh_execute` 从纯远端运行，提升为“远端 + 平台 + 前端”的三方协作，需要更清晰的状态展示。

---

## 14. 结论

结论很明确：

1. 可以让 `ssh_execute` 在运行时触发模型、sub-agent、上传、聚焦等系统动作。
2. 但不应做成“远端 shell 直接调用平台 API”。
3. 更合理的基本概念是：`ssh_execute` 上挂一个 `system action bridge`。
4. 这个 bridge 通过显式 helper 和显式帧协议，把远端命令与现有平台能力安全地接起来。
5. 首版先做 `focus_update + ssh_upload_request`，用最小闭环验证协议和人机协作状态；验证稳定后再接 `model_call + sub_agent`。

如果后续决定实施，下一份文档建议直接拆成两篇：

1. 协议与状态机细化稿。
2. 后端模块改造清单与前端联动清单。