# 用户注册后自动创建默认 SSH 环境设计稿

## 1. 目标

在系统中引入“默认 SSH 环境自动制备”能力。

目标效果：

1. 通过 `.env` 配置一个全局默认 SSH 宿主机。
2. 每个新注册用户创建成功后，系统自动为其制备一个默认 SSH 环境。
3. 系统自动使用 operator 账号连接默认宿主机，在宿主机上创建一个对应的远端用户。
4. 新创建的默认 SSH 环境归属当前注册用户，遵守现有“SSH 环境按用户隔离”的约束。
5. 远端用户创建失败时，不影响平台注册主流程，但需要保留失败状态与错误信息，便于后续重试。

非目标：

1. 本次不做多宿主机模板选择。
2. 本次不做组织级共享 SSH 环境。
3. 本次不做前端自助修改远端账号策略。
4. 本次不做删除平台注册用户时自动删除远端 Linux 用户。

---

## 2. 当前代码事实

### 2.1 用户注册入口

当前注册入口位于：

1. `dev/service/backend/src/modules/auth/auth.controller.ts`
2. `dev/service/backend/src/modules/auth/user.service.ts`

当前逻辑仅完成：

1. 校验用户名/邮箱唯一性。
2. 加密密码。
3. 创建平台用户。
4. 返回用户基本信息。

当前没有注册后资源初始化流程。

### 2.2 SSH 环境已支持 owner 归属

当前 SSH 环境实体已具备用户归属能力：

1. `dev/service/backend/src/modules/ssh/entities/ssh-environment.entity.ts`

当前关键字段：

1. `ownerUserId`
2. `owner`

当前 SSH 环境服务已按 owner 过滤：

1. `dev/service/backend/src/modules/ssh/services/ssh-environment.service.ts`

这说明：

默认 SSH 环境可以直接复用现有“按用户隔离”的模型，不需要另起一套权限体系。

### 2.3 现有 SSH 连接能力

当前已有 SSH 连接抽象：

1. `dev/service/backend/src/modules/ssh/services/ssh-connection.ts`

这说明：

远端用户创建能力可以建立在现有 SSH 执行能力之上，而不需要再引入新的远程执行组件。

---

## 3. 设计原则

1. 单一职责：用户注册、默认 SSH 环境制备、远端 Linux 用户创建分别由独立服务负责。
2. 用户隔离：自动创建的 SSH 环境必须严格归属当前注册用户。
3. 异步优先：默认 SSH 环境制备失败不应阻塞平台注册主流程。
4. 幂等性：远端用户创建过程必须支持重复执行而不产生破坏性副作用。
5. 可观测性：需要能看到制备是否成功、失败原因、是否可重试。
6. 最小侵入：尽量在现有注册与 SSH 环境结构上扩展，而非推翻重构。

---

## 4. 配置设计

通过 `.env` 引入默认 SSH 制备配置。

建议配置项如下：

```env
DEFAULT_SSH_PROVISION_ENABLED=true

DEFAULT_SSH_HOST=10.0.0.8
DEFAULT_SSH_PORT=22

DEFAULT_SSH_OPERATOR_USERNAME=provisioner
DEFAULT_SSH_OPERATOR_AUTH_TYPE=key
DEFAULT_SSH_OPERATOR_AUTH_VALUE=...
# 或使用 DEFAULT_SSH_OPERATOR_PRIVATE_KEY_FILE=/path/to/id_rsa

DEFAULT_SSH_REMOTE_USERNAME_PREFIX=higo_
DEFAULT_SSH_REMOTE_HOME_BASE=/home
DEFAULT_SSH_REMOTE_SHELL=/bin/bash

DEFAULT_SSH_PASSWORD_MODE=random
```

说明：

1. `DEFAULT_SSH_PROVISION_ENABLED`
   控制是否启用默认 SSH 自动制备能力。

2. `DEFAULT_SSH_HOST` / `DEFAULT_SSH_PORT`
   默认宿主机地址。

3. `DEFAULT_SSH_OPERATOR_USERNAME`
   用于创建远端用户的 operator 账号。

4. `DEFAULT_SSH_OPERATOR_AUTH_TYPE`
   operator 的认证方式，建议支持：
   - `password`
   - `key`

5. `DEFAULT_SSH_OPERATOR_AUTH_VALUE`
   operator 的认证值。
   若为密码则直接为密码。
   若为 key，可作为私钥文本，或改成文件路径型配置。

6. `DEFAULT_SSH_REMOTE_USERNAME_PREFIX`
   远端 Linux 用户名前缀，避免与系统已有账号冲突。

7. `DEFAULT_SSH_REMOTE_HOME_BASE`
   新用户 home 根目录。

8. `DEFAULT_SSH_REMOTE_SHELL`
   新用户默认 shell。

9. `DEFAULT_SSH_PASSWORD_MODE`
   远端用户认证材料策略：
   - `random`：生成随机密码
   - `fixed`：后续可扩展
   - `disabled`：仅创建账号，不提供密码登录

说明：

1. `DEFAULT_SSH_FORCE_PASSWORD_CHANGE` 不纳入设计，属于冗余配置。
2. 若后续采用“只允许平台代管 SSH，不允许用户拿密码直连”，则 `DEFAULT_SSH_PASSWORD_MODE` 也可进一步收敛。

---

## 5. 模块设计

建议新增以下服务。

### 5.1 DefaultSshProvisionConfigService

职责：

1. 读取 `.env` 中默认 SSH 制备配置。
2. 完成基础校验。
3. 统一向其他服务暴露结构化配置。

接口建议：

```ts
interface DefaultSshProvisionConfig {
  enabled: boolean
  host: string
  port: number
  operatorUsername: string
  operatorAuthType: 'password' | 'key'
  operatorAuthValue: string
  remoteUsernamePrefix: string
  remoteHomeBase: string
  remoteShell: string
  passwordMode: 'random' | 'fixed' | 'disabled'
}

getConfig(): DefaultSshProvisionConfig
isEnabled(): boolean
```

### 5.2 RegistrationService

职责：

1. 作为注册主编排服务。
2. 创建平台用户。
3. 触发默认 SSH 环境制备。

接口建议：

```ts
register(registerDto: RegisterDto): Promise<User>
```

说明：

1. 不建议让 `AuthController` 直接调用多个底层服务。
2. 不建议把 SSH 远端建用户逻辑放进 `UserService`。

### 5.3 UserSshProvisioningService

职责：

1. 为指定平台注册用户制备默认 SSH 环境。
2. 生成远端用户名。
3. 调用远端用户制备器。
4. 在本地创建或更新默认 SSH 环境记录。

接口建议：

```ts
provisionDefaultEnvironmentForUser(user: User): Promise<void>
retryProvisionForUser(userId: string): Promise<void>
```

### 5.4 RemoteUsernameGenerator

职责：

1. 根据平台注册用户名生成稳定、合法的远端 Linux 用户名。

规则建议：

1. 全小写。
2. 只保留 `a-z`、`0-9`、`_`。
3. 固定前缀。
4. 控制最大长度。
5. 冲突时追加 hash。

示例：

1. 平台用户名：`Alice-Zhang`
2. 远端用户名：`higo_alice_zhang`

### 5.5 RemoteUserProvisioner

职责：

1. 使用 operator 账号 SSH 到默认宿主机。
2. 幂等创建远端 Linux 用户。
3. 初始化 home、shell、认证材料与目录权限。

接口建议：

```ts
interface RemoteUserProvisionResult {
  created: boolean
  remoteUsername: string
  homeDirectory: string
  generatedPassword?: string
}

ensureUserExists(input: {
  remoteUsername: string
  shell: string
  homeBase: string
  passwordMode: 'random' | 'fixed' | 'disabled'
}): Promise<RemoteUserProvisionResult>
```

---

## 6. 数据模型设计

建议在 `ssh_environments` 基础上补充以下字段：

1. `source_type`
   取值：
   - `manual`
   - `auto_provisioned`

2. `is_default`
   标记是否为当前用户默认 SSH 环境。

3. `provision_status`
   取值：
   - `pending`
   - `ready`
   - `failed`

4. `provision_error`
   失败错误信息。

5. `remote_home_directory`
   记录远端 home 目录。

6. 可选：`remote_username`
   若希望与 `username` 做职责区分，可单独保留。
   若当前 `username` 即远端登录用户名，也可不加。

说明：

1. 现有 `ownerUserId` 继续沿用。
2. 默认环境与手工环境统一存储在 `ssh_environments` 表中，不另建新表。

---

## 7. 流程设计

推荐采用“注册成功后异步制备”的方案。

### 7.1 主流程

1. 用户请求注册。
2. `RegistrationService` 调用 `UserService` 创建平台用户。
3. 平台用户创建成功后，立即创建一条默认 SSH 环境记录：
   - `ownerUserId = user.id`
   - `sourceType = auto_provisioned`
   - `isDefault = true`
   - `provisionStatus = pending`
4. 后台异步触发 `UserSshProvisioningService`。
5. `UserSshProvisioningService` 调用 `RemoteUserProvisioner`。
6. 成功后：
   - 更新 SSH 环境为 `ready`
   - 写入 `host / port / username / authType / authValue`
7. 失败后：
   - 更新 SSH 环境为 `failed`
   - 记录 `provisionError`

### 7.2 为什么推荐异步

同步方案的问题：

1. 宿主机抖动会直接导致注册失败。
2. 注册耗时不可控。
3. 用户创建与远端制备强耦合，故障域过大。

异步方案的优点：

1. 注册主流程稳定。
2. 可补偿、可重试。
3. 前端可展示“默认 SSH 环境初始化中”。

---

## 8. 远端用户创建策略

远端用户创建必须是幂等的。

建议命令语义如下：

1. `id -u <remoteUser>`
   - 若存在，则直接认为用户已存在，进入校验/补全流程。

2. 若不存在：
   - 执行 `useradd`
   - 指定 home 和 shell

3. 根据密码模式处理认证：
   - `random`：生成随机密码并设置
   - `disabled`：锁定密码登录，仅创建账号

4. 初始化目录：
   - 创建 home
   - 修正 owner/group
   - 设置基本权限

建议不要把命令字符串散在业务代码里，而统一封装在 `RemoteUserProvisioner` 中。

---

## 9. 认证材料设计

本次建议先支持以下两种模式。

### 9.1 平台代管模式

特征：

1. 远端用户凭据只供平台内部 SSH 使用。
2. 不需要把密码返回给前端。
3. 用户通过平台工具使用 SSH，不直接手工登录宿主机。

优点：

1. 简单。
2. 安全边界清晰。
3. 不需要额外设计密码发放与重置流程。

### 9.2 用户直连模式（后续扩展）

若未来要支持用户自行 SSH 登录，还需要补：

1. 初始密码/密钥交付机制。
2. 重置机制。
3. 审计记录。
4. UI 展示与提示。

本次设计建议优先采用“平台代管模式”。

---

## 10. 错误处理与补偿

### 10.1 平台用户已创建，远端用户创建失败

行为：

1. 注册返回成功。
2. 默认 SSH 环境状态记为 `failed`。
3. 写入 `provisionError`。
4. 后续可提供重试接口。

### 10.2 远端用户已存在

行为：

1. 视为幂等成功。
2. 校验并补全 home、shell 或目录权限。
3. 不重复创建。

### 10.3 宿主机连接失败

行为：

1. 记录错误。
2. 标记 `failed`。
3. 不回滚平台用户。

---

## 11. 安全设计

1. operator 账号必须最小权限。
2. 不允许直接拼接未经清洗的平台注册用户名到 shell 命令。
3. 所有远端用户名必须通过统一生成器处理。
4. `authValue` 若持久化，必须继续沿用现有加密机制。
5. 日志中禁止输出 operator 凭据和远端初始密码。
6. 对所有自动制备动作保留审计日志。

---

## 12. 接口设计建议

### 12.1 注册接口

当前：

1. `dev/service/backend/src/modules/auth/auth.controller.ts`

建议改为：

1. `AuthController.register()` 调用 `RegistrationService.register()`
2. 返回字段不变
3. 如需增强，可追加：
   - `defaultSshProvisionStatus: 'pending' | 'ready' | 'failed'`

### 12.2 默认 SSH 环境重试接口（可选）

建议后续增加：

```http
POST /ssh-environments/default/reprovision
```

或按用户当前默认环境执行重试。

---

## 13. 实施清单

### Phase 1

1. 新增 `DefaultSshProvisionConfigService`
2. 新增 `RegistrationService`
3. 新增 `UserSshProvisioningService`
4. 新增 `RemoteUsernameGenerator`
5. 新增 `RemoteUserProvisioner`
6. 扩展 `ssh_environments` 表字段
7. 修改注册入口从 `UserService.create()` 迁移到 `RegistrationService.register()`
8. 异步触发默认 SSH 环境制备

### Phase 2

1. 增加默认 SSH 环境重试接口
2. 增加前端默认环境状态展示
3. 增加审计日志
4. 增加宿主机模板扩展能力

---

## 14. 推荐结论

推荐采用以下 V1 方案：

1. `.env` 提供单一默认 SSH 宿主机配置。
2. 用户注册成功后异步触发默认 SSH 环境制备。
3. 远端 Linux 用户通过 operator 账号幂等创建。
4. 默认 SSH 环境记录归属当前注册用户。
5. 制备失败不影响注册成功，但要记录状态与错误，支持后续重试。

该方案与现有注册链路和 SSH owner 隔离模型兼容，改动边界清晰，且为后续扩展共享宿主机模板、多环境策略、重试与审计预留了空间。
