# SSH 环境用户隔离改造清单

## 目标

将 SSH 环境从“全局共享资源”改造成“用户私有资源（支持后续扩展共享策略）”。

## Phase 1（本次实施）

1. 数据模型加 owner
- `ssh_environments` 增加 `owner_user_id` 字段。
- `SshEnvironment` 实体增加 `ownerUserId`（以及可选 owner 关联）。
- 为 `owner_user_id` 建索引。

2. 控制器注入当前用户
- `SshEnvironmentController` 所有接口注入 `@CurrentUser()`。
- `AccessMappingController` 所有接口注入 `@CurrentUser()`。

3. 服务层按用户过滤
- `SshEnvironmentService` 所有查询/操作签名带 `userId`。
- `findAll/findOne/create/update/remove/connect/disconnect/health/restart/getSessions/readFilePreview/streamFilePreview` 全部做 owner 约束。
- `AccessMappingService` 的环境存在性校验改为“该用户可访问的环境”。

4. 会话绑定校验
- `SessionService.create/update` 对 `sshEnvironmentId` 做 owner 校验，防止绑定他人环境。

5. 工具链隔离
- `ssh_list` 仅返回当前会话所属用户可见环境。
- `ssh_switch/ssh_execute` 通过 `userId + envId` 获取连接，禁止切换到他人环境。

6. 连接池最小改造
- `getConnection` 增加 `userId` 参数（可选），有值时强制校验 owner。
- `getAllEnvironments` 改为按 userId 查询。

7. 兼容和数据迁移
- 新增迁移：给历史数据补 `owner_user_id`（优先取关联 session 的 user）。
- 对无法回填 owner 的记录，保持 `NULL`，默认对普通用户不可见。

## Phase 2（下一步）

1. 引入共享模型
- 增加 `ssh_environment_members` 表，支持 owner/shared/admin。
- 查询条件从 owner 扩展到 owner or member。

2. 权限策略抽象
- 新增 `SshEnvironmentAccessService` 统一判权。

3. 观测与审计
- 记录跨用户访问拒绝日志与关键操作审计日志。

## 验收标准

1. A 用户创建的 SSH 环境，B 用户列表不可见。
2. B 用户直接请求 A 的 envId，返回 404（不泄漏存在性）。
3. 会话创建/更新绑定他人 envId 会失败。
4. `ssh_list/ssh_switch/ssh_execute` 在工具链中也遵守用户隔离。
