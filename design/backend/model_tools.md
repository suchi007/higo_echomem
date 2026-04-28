# Model Tools：功能与原理说明

本文档面向“使用与设计工具系统的人”，重点回答三件事：

1. 这套模型工具在产品上解决什么问题。
2. 工具调用在系统里如何运作（原理与链路）。
3. 每个工具的功能边界、适用场景与失败语义。

本文保留必要实现锚点，但不以代码逐行讲解为目标。

## 1. 工具系统要解决的核心问题

在会话式 AI 产品中，模型只靠文本推理会遇到三个瓶颈：

1. 无法直接获取外部状态：例如当前时间、SSH 环境状态、远端命令结果。
2. 无法可靠修改会话状态：例如记忆摘要写入、目标更新、焦点资源更新。
3. 无法进行长任务与交互任务：例如远端命令运行中输入、上传回传、子代理多轮收敛。

Model Tools 的角色就是把这些“外部能力”标准化成函数调用，保证模型可控地“读状态、写状态、执行动作”。

## 2. 总体工作原理（从模型到前端）

## 2.1 调用阶段（模型视角）

模型拿到工具 definitions 后发起 tool call。注册层会统一补齐必填 `purpose` 字段，用于表达“这次调用要达成什么目的”。

功能意义：

- 让工具调用意图可见（前端工具卡标题、调试可读性）。
- 降低“参数有值但意图不清”带来的误用。

## 2.2 执行阶段（运行时视角）

每个工具执行器都返回两部分：

- result：异步执行结果。
- controller：运行中控制器（动态输入 / 中止）。

功能意义：

- 支持快工具（一次返回）与慢工具（流式、可中止）统一接入。
- 让“执行中可交互”成为平台能力，而不是单工具特例。

## 2.3 呈现阶段（用户视角）

工具运行过程会产生两类前端可见信息：

1. 工具状态与结果（wait/running/completed/error + TOOLRSP）。
2. view snapshot（可渲染快照，用于预览内容而非纯 JSON）。

功能意义：

- 用户能看到“工具在做什么、做到了哪一步、结果是什么”。
- 特定工具可把关键内容直接以可读快照推给 UI（例如摘要正文）。

## 2.4 交互输入原理

系统只允许“当前正在执行且 subSeq 匹配”的工具接收输入，避免输入串线。

当前真正支持实时输入解析的工具只有：

- `ssh_execute`：文本 stdin + resize 原语。
- `ssh_upload_request`：一次性上传结果对象（或 JSON 字符串）。

其他工具即使有 controller 接口，也按不支持处理。

## 3. 公共能力（功能定位 + 原理）

### 3.1 purpose（调用目的）

功能定位：

- 让每次工具调用都带“目的标签”，提升可解释性。

工作原理：

- 注册层统一注入 purpose 到工具参数 schema，并强制 required。
- 个别工具会进一步在执行器中校验 purpose（如记忆摘要工具）。

设计结果：

- 模型侧形成统一调用约束。
- 前端侧可直接用 purpose 展示工具卡标题。

### 3.2 实时 input（运行中交互）

功能定位：

- 支持长耗时或半交互任务在执行过程中继续推进。

工作原理：

- handler 绑定当前活跃工具控制器。
- tool-input 进入后先匹配当前 subSeq，再按工具策略解析输入原语。

设计结果：

- 交互安全（不会把输入发给错误工具）。
- 交互可扩展（未来可继续加新工具输入策略）。

### 3.3 view snapshot（结果可视化）

功能定位：

- 给前端一个“可直接展示”的视图状态，不要求前端理解所有业务字段。

工作原理：

- 通用快照：框架在 args_ready / tool_result 阶段自动生成。
- 自定义快照：工具执行器主动上报内容快照。

设计结果：

- 普通工具零成本获得基础可视化。
- 特殊工具可输出更贴近用户认知的内容（如 summary 正文）。

## 4. 工具分组的功能地图

- `default`：通用辅助能力（当前时间）。
- `planner_state`：多代理编排与子代理收敛。
- `memory_state`：会话记忆读写、目标与焦点状态维护。
- `ssh_state`：远端环境管理、命令执行、上传、端口映射。

## 5. 工具详解（按“功能与原理”）

### 5.1 default

#### get_current_time

| 维度 | 内容 |
| --- | --- |
| 功能 | 提供可信当前时间，减少模型“猜时间”。 |
| 原理 | 按 `format` 输出 iso/locale/timestamp，可选 `timezone` 做时区格式化。 |
| 输入 | `timezone?` `format?`（注册后含必填 `purpose`）。 |
| 输出 | `time/timezone/format/unix_timestamp`。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

### 5.2 planner_state

#### sub_agent

| 维度 | 内容 |
| --- | --- |
| 功能 | 在子上下文发起子代理任务，收集最终结论返回给父代理。 |
| 原理 | 创建子消息 -> 启动子 handler -> 流式收集 section -> 检测结论提交；若首轮未提交，自动提醒并再跑一轮。 |
| 输入 | `prompt` `context_path`（注册后含必填 `purpose`）。 |
| 输出 | 成功返回 `context_path + conclusion`；失败使用 AGENT 系列错误。 |
| 交互 | 不支持动态输入，支持 abort。 |
| 快照 | 自定义快照（子代理流片段、提醒、最终结论）；禁用通用快照。 |

#### sub_agent_submit_conclusion

| 维度 | 内容 |
| --- | --- |
| 功能 | 子代理显式提交“最终结论”，作为父代理收敛锚点。 |
| 原理 | 校验子上下文合法性与结论内容，返回标准化结论载荷。 |
| 输入 | `conclusion` 必填，`summary?` `confidence?`（注册后含必填 `purpose`）。 |
| 输出 | `accepted + conclusion + confidence?`。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

### 5.3 memory_state

#### memory_summarize_to_section

| 维度 | 内容 |
| --- | --- |
| 功能 | 将“历史前缀到目标 section”的记忆压缩为可持续演进的摘要。 |
| 原理 | 校验目标锚点 -> 查找最近摘要锚 -> 写入新 revision 摘要覆盖范围 -> 输出压缩元数据。 |
| 输入 | `purpose/targetSeq/targetSubSeq/summary/reason` 必填。 |
| 输出 | 覆盖范围、revision、操作类型、估算 token 等元数据。 |
| 交互 | 不支持实时 input。 |
| 快照 | 主动发送摘要正文快照（text/plain）+ 通用快照。 |

#### memory_query_section

| 维度 | 内容 |
| --- | --- |
| 功能 | 精确读取指定 section 的原文或摘要，供模型回查。 |
| 原理 | 按锚点定位 section；按 queryType 返回 raw/summary 结构；对 reasoning section 做拒绝语义返回。 |
| 输入 | `targetSeq/targetSubSeq/queryType` 必填（注册后含必填 `purpose`）。 |
| 输出 | `anchor + section` 或 `anchor + summary`；特定场景返回 `rejected`。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### context_target_update

| 维度 | 内容 |
| --- | --- |
| 功能 | 更新当前上下文的“目标快照”，让后续对话目标一致。 |
| 原理 | 解析生效 seq（指定或最新）-> 写入 target；当前仅支持 `current_context`。 |
| 输入 | `target` 必填，`effectiveAtSeq?` `scope?`（注册后含必填 `purpose`）。 |
| 输出 | 生效位置 + target 内容。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### focus_update

| 维度 | 内容 |
| --- | --- |
| 功能 | 更新“当前关注资源”，驱动前端焦点面板显示。 |
| 原理 | 归一化 URI 与可选文案，推断资源类型（ssh_file/mapped_app/url），写入消息 focus 快照。 |
| 输入 | `purpose/uri` 必填，`title?` `note?` `effectiveAtSeq?`。 |
| 输出 | `focus` 对象（含 type、uri、createdAt 等）。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

### 5.4 ssh_state

#### ssh_list

| 维度 | 内容 |
| --- | --- |
| 功能 | 列出用户可见 SSH 环境及连接健康态。 |
| 原理 | 拉取用户环境列表并逐个 health check，形成 connected/disconnected 视图。 |
| 输入 | 无业务参数（注册后含必填 `purpose`）。 |
| 输出 | `environments + count`。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### ssh_current

| 维度 | 内容 |
| --- | --- |
| 功能 | 返回当前会话绑定的 SSH 上下文状态。 |
| 原理 | 读取上下文当前 envId，并结合连接池健康状态输出三态结果。 |
| 输入 | 无业务参数（注册后含必填 `purpose`）。 |
| 输出 | `no_environment/disconnected/connected` 联合结果。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### ssh_switch

| 维度 | 内容 |
| --- | --- |
| 功能 | 将会话切换到指定 SSH 环境。 |
| 原理 | 校验目标环境可连接，必要时释放旧连接，并重置当前路径上下文。 |
| 输入 | `ssh_environment_id`（注册后含必填 `purpose`）。 |
| 输出 | 旧/新环境 ID。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### ssh_cd

| 维度 | 内容 |
| --- | --- |
| 功能 | 设置后续远端命令默认工作目录。 |
| 原理 | 校验路径字符与相对/绝对语义，归一化并写回上下文 `currentPath`。 |
| 输入 | `path`（注册后含必填 `purpose`）。 |
| 输出 | 变更前后路径 + 当前环境 ID。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

#### ssh_execute

| 维度 | 内容 |
| --- | --- |
| 功能 | 在当前 SSH 环境执行命令，支持流式输出与执行中交互。 |
| 原理 | 按 currentPath 拼接命令 -> interactive 执行 -> 流式输出 -> 完成后由 formatter 生成 head/tail 结果窗口。 |
| 输入 | `command` 必填，`timeout?`，`stdout_lines?`，`stderr_lines?`（注册后含必填 `purpose`）。 |
| 输出 | 执行元信息 + 标准化 `final_output`（stdout/stderr/screen 及省略区间元数据）。 |
| 交互 | 支持文本 stdin 与 resize 原语。 |
| 快照 | 禁用通用快照；无自定义快照。 |

#### ssh_upload_request

| 维度 | 内容 |
| --- | --- |
| 功能 | 发起一次上传请求并等待前端回传上传结果。 |
| 原理 | 工具进入等待态，接收一次动态输入后归一化校验并结束；支持超时与中止。 |
| 输入 | `envId/path` 必填，`overwrite?` `accept?` `maxFiles?`（注册后含必填 `purpose`）。 |
| 输出 | `status + summary + files`。 |
| 交互 | 支持一次性动态输入（对象或 JSON 字符串）。 |
| 快照 | 通用快照。 |

#### ssh_manage_port_mappings

| 维度 | 内容 |
| --- | --- |
| 功能 | 统一处理端口映射的帮助、创建、删除、列表、查询。 |
| 原理 | 先解析 action，再解析目标环境与选择器，调用映射服务返回对应结构。 |
| 输入 | `action?` + action 对应参数（注册后含必填 `purpose`）。 |
| 输出 | 随 action 变化（help/create/delete/list/query）。 |
| 交互 | 不支持实时 input。 |
| 快照 | 通用快照。 |

## 6. 关键边界与使用原则

1. 这套工具不是“任意 shell 权限”：能力范围由已注册工具决定。
2. 实时输入只对当前活跃工具生效，避免跨工具串扰。
3. 子代理必须显式提交结论，防止“有过程无收敛”。
4. 记忆摘要是“前缀覆盖语义”，不是随意片段笔记。
5. `ssh_execute` 的最终输出会做窗口化裁剪，防止超长结果淹没上下文。

## 7. 代码锚点（用于验真，不作为主叙事）

- 工具注册与 purpose 注入：
  - `dev/backend/src/modules/session/tools/builtins/index.ts`
  - `dev/backend/src/modules/session/tools/tool-registry.service.ts`
- 执行与状态：
  - `dev/backend/src/modules/session/tools/tool-executor.service.ts`
  - `dev/backend/src/modules/session/ai-handler.service.ts`
- 实时输入链路：
  - `dev/backend/src/modules/session/tools/runtime/tool-input-session.service.ts`
  - `dev/backend/src/modules/session/tools/runtime/tool-input-dispatch.service.ts`
  - `dev/backend/src/modules/session/tools/runtime/tool-policy.service.ts`
- 快照与结果落库：
  - `dev/backend/src/modules/session/tools/runtime/tool-stream-hub.service.ts`
  - `dev/backend/src/modules/session/tools/runtime/tool-result-settlement.service.ts`
