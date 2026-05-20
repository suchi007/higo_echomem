# SSH 能力通道简化增强设计（持久化 Key + 端口文件 + 长连接）

## 1. 背景

当前能力 HTTP 通道基于 SSH 反向端口映射与内存态认证绑定，存在两个直接痛点：

1. 平台重启后，内存中的认证绑定丢失，后台脚本继续使用旧 key 会失败。
2. 映射端口可能变化，后台脚本无法自动获知新端口。

本方案目标是先做最小改造，优先支撑“后台脚本长期运行、随时调用平台能力”。

## 2. 目标

本次仅实现三点：

1. session 认证 key 持久化，平台重启后保持不变。
2. 在远端用户目录维护纯文本端口文件，明确告知当前能力端口；help 接口明确刷新指引。
3. capability SSH 连接长期维护，不走空闲回收。

配套 UI/API 收敛原则：

1. SSH 管理页仅展示健康状态，不再提供“断开连接”。
2. 提供“强制重连”按钮，用于人工触发通道重建。

## 3. 非目标

1. 不重构 capability 协议。
2. 不引入跨平台 socket/agent 方案。
3. 不引入 refresh token 双凭证体系。
4. 不改变现有 RPC 方法定义（model.call/focus.update/sub_agent.*）。

## 4. 当前现状（与问题点）

### 4.1 认证绑定

当前 `SshCapabilityExecutionAuthService` 使用内存 Map 保存绑定，服务重启后全部丢失。

### 4.2 端口传播

当前远端仅通过注入环境变量获知 `HIGO_CAP_BASE_URL`，后台脚本静默运行后无法收到新端口信息。

### 4.3 连接生命周期

当前 SSH 连接池有空闲回收；capability 映射通道可能被间接回收，导致后台调用中断。

## 5. 方案总览

```mermaid
flowchart LR
  A[ssh_execute 注入能力变量] --> B[远端后台脚本]
  B --> C[读取 ~/.higo/sys/port]
  C --> D[调用 http://127.0.0.1:${port}/v1/capabilities/rpc/*]
  D --> E[SSH 反向映射]
  E --> F[平台能力网关]

  F --> G[持久化 session capability key]
  F --> H[内存缓存]

  I[端口变化/映射重建] --> J[平台写入 ~/.higo/sys/port]
```

## 6. 详细设计

### 6.1 Session 认证 Key 持久化

#### 6.1.1 绑定粒度

按 `sessionId + sshEnvironmentId + contextPath` 持久化绑定，保持与现有运行时语义一致。

说明：虽然需求口径是“session 固定 key”，实现上继续保留 env/context 维度可避免跨环境误用。

#### 6.1.2 持久化模型

新增表（建议名：`ssh_capability_auth_binding`）：

1. `id` (uuid)
2. `session_id` (text)
3. `ssh_environment_id` (text)
4. `context_path` (text)
5. `auth_key_hash` (text)
6. `auth_key_plain_encrypted` (text，可选；若采用可重算策略则不需要)
7. `allowed_methods_json` (text)
8. `mapping_id` (text)
9. `status` (`active|revoked`)
10. `created_at`
11. `updated_at`

唯一约束：`(session_id, ssh_environment_id, context_path)`。

#### 6.1.3 签发与复用策略

1. `issueExecutionAuthContext` 先查内存，再查 DB。
2. 若 DB 有 active 绑定则复用同一 key（重启后保持不变）。
3. 若不存在则新建 key 并落库。
4. `allowed_methods` 采用并集更新（与现有逻辑一致）。

#### 6.1.4 鉴权策略

1. `authorize` 先查内存哈希索引。
2. 未命中则查 DB（按 `auth_key_hash`）。
3. 命中后回填内存缓存，加速后续请求。

#### 6.1.5 吊销与清理

1. `revokeExecution` 增加 DB 状态更新。
2. session 结束时批量 revoke。
3. 预留后台清理任务：清理长期无活动绑定（如 30 天）。

### 6.2 用户目录端口文件

#### 6.2.1 文件位置与格式

文件路径：`~/.higo/sys/port`

内容要求：纯文本，仅端口数字（例如 `43127`），不含 JSON。

#### 6.2.2 写入时机

以下场景必须写入（覆盖写）：

1. 新建 capability mapping 成功后。
2. 复用 mapping 但检测到远端端口变化后。
3. capability mapping 重建成功后。

#### 6.2.3 写入实现建议

为避免绑定具体 OS shell 语法，优先采用 `ssh2` 的 SFTP 能力完成写入，不依赖 `mkdir/printf/mv` 命令。

建议流程（跨平台统一）：

1. 基于用户 HOME 计算目标路径：`<home>/.higo/sys/port`。
2. 使用 SFTP 递归确保目录存在：
  - `<home>/.higo`
  - `<home>/.higo/sys`
3. 将端口文本（仅数字 + `\n`）写入临时文件：`port.tmp`。
4. 使用同目录 `rename(port.tmp, port)` 完成原子替换。
5. 可选：设置权限为仅用户可读写（依 SSH 服务端能力决定）。

实现细节建议：

1. 新增统一 helper：`writeCapabilityPropertiesFile(connection, homeDir, snapshot)`。
2. 优先用 SFTP API：`mkdir/stat/open/write/close/rename`。
3. 若服务端不支持原子 rename（极少数实现），降级为：删除旧文件后重命名，并记录告警日志。
4. 将写入动作放在 mapping 建立/重建路径内，确保 base_url/help_url 变化后第一时间刷新。

这样 Linux/macOS/Windows 均走同一实现路径，只要 SSH 服务端提供 SFTP 即可，不再依赖平台命令行差异。

#### 6.2.4 Help 文案增强

在 capability help 中新增明确说明：

1. 仅环境变量注入 `HIGO_CAP_AUTH_KEY` 与 `HIGO_CAP_PROPERTIES_FILE`。
2. 通过 `capabilities.properties` 读取 `base_url/help_url/timeout_ms/allowed_methods`。
3. 给出示例：读取 `~/.higo/sys/capabilities.properties` 后解析 `base_url` 再发起调用。

建议在 `/v1/capabilities/help` 与 `/v1/capabilities/help/capabilities/*` 的 execution_scope 中同步输出。

### 6.3 SSH 长连接维护（Capability 通道）

#### 6.3.1 目标

capability 映射建立后，对应 SSH 连接不再由普通空闲计时器回收。

#### 6.3.2 最小实现方式

在连接池中增加“持有计数/用途标签”：

1. `acquireConnection(envId, reason='capability_mapping')`
2. `releaseConnection(envId, reason='capability_mapping')`

规则：

1. 只要存在 `capability_mapping` 持有，禁止启动 idle timer。
2. 普通 `ssh_execute` 的 release 不影响 capability 持有。
3. 仅当 mapping remove 或 session 结束时释放 capability 持有。

#### 6.3.3 断连恢复

1. 连接 `close/error` 时，mapping 标记失效并触发重建。
2. 重建成功后更新 `capabilities.properties`。
3. 重建失败时保留最近一次 properties 快照，但 help 中提示“配置可能已失效需等待恢复”。

### 6.4 SSH 管理 UI 与 API 语义收敛

#### 6.4.1 后端 API 语义调整

1. 保留健康检查接口（health）作为唯一状态观测入口。
2. 将当前 restart 能力定义为“强制重连”：
  - 断开并重建 capability 通道
  - 重建成功后刷新 `~/.higo/sys/capabilities.properties`
3. 移除对外“断开连接”入口，避免用户误操作中断后台脚本通道。

#### 6.4.2 前端管理页调整

1. SSH 环境卡片只展示健康状态标签：`healthy|unhealthy|degraded|disconnected`。
2. 操作按钮统一为：
  - 健康检查
  - 强制重连
3. 删除“连接/断开”双态按钮逻辑，避免用户将其理解为可长期下线 capability 通道。

#### 6.4.3 文案规范

1. 用词统一为“强制重连”，不再使用“断开连接”。
2. 说明文字强调：
  - capability 通道为后台脚本能力基础设施
  - 平台会持续维护通道可用性
  - 仅在异常时使用“强制重连”人工干预

## 7. 流程

### 7.1 正常调用流程

1. `ssh_switch` 或首次 capability 注入时确保 mapping。
2. 平台持久化/复用绑定 key。
3. 平台注入 `HIGO_CAP_AUTH_KEY` 与 `HIGO_CAP_PROPERTIES_FILE`。
4. 远端脚本从 properties 中读取当前 base_url 调用。

### 7.2 平台重启后

1. 首次 RPC 携带旧 key 到达平台。
2. 鉴权从 DB 恢复绑定并通过。
3. 若映射已变化，脚本重新读取 `~/.higo/sys/capabilities.properties` 刷新 base_url/help_url。
4. capability 长连接重建后保持常驻。

## 8. 接口与文案变更

### 8.1 help 响应新增字段（建议）

在 execution_scope 下新增：

1. `properties_file_path`: `~/.higo/sys/capabilities.properties`
2. `properties_keys`: `base_url/help_url/timeout_ms/allowed_methods/auth_key_env`
3. `connection_mode`: `long_lived_capability_tunnel`

### 8.2 环境变量约束

环境变量仅保留：

1. `HIGO_CAP_AUTH_KEY`
2. `HIGO_CAP_PROPERTIES_FILE=~/.higo/sys/capabilities.properties`

### 8.3 SSH 管理 API 变更

1. `POST /ssh-environments/:id/disconnect`：下线并移除。
2. `POST /ssh-environments/:id/restart`：语义定义为“强制重连 capability 通道”。
3. `GET /ssh-environments/:id/health`：保持不变，作为状态展示主入口。

## 9. 风险与折中

1. 长连接会提升资源占用。
2. 持久化 key 增加凭证管理责任，必须支持 revoke。
3. 端口文件可能短暂滞后，需要原子写和重建后及时更新。

## 10. 验收标准

1. 平台重启后，旧 key 可继续通过 capability 鉴权。
2. 重启导致端口变化时，读取 `~/.higo/sys/port` 可恢复调用。
3. capability mapping 建立后，连接不会因普通空闲回收断开。
4. help 文档明确给出端口文件刷新指引。
5. SSH 管理页不再出现“断开”按钮，仅保留“健康检查 + 强制重连”。
6. disconnect API 已下线，外部仅能通过强制重连进行人工干预。

## 11. 实施步骤（最小分期）

### Phase 1

1. 落地 key 持久化与 authorize 回源 DB。
2. help 文案更新。

### Phase 2

1. 映射建立后写入 `~/.higo/sys/port`。
2. 增加端口文件相关字段和示例。

### Phase 3

1. 连接池增加 capability 长连接持有机制。
2. 完成断连重建与端口文件更新联动。

### Phase 4

1. 前端 SSH 管理页移除“断开”按钮，新增/保留“强制重连”。
2. 后端 disconnect API 下线并移除。
3. API 文档与 help 文案完成同步。
