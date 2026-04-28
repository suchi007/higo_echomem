# HIGO 数据库结构说明

数据源：data/database/higo_office.db（当前运行中的 SQLite 数据库）

约束记号：
- PK(n)：复合主键中的顺序
- FK -> 表.列：外键
- NN：NOT NULL
- UQ：UNIQUE

## 表与键总览

| 表名 | 主键 (PK) | 外键 (FK) | 唯一键 (UNIQUE) |
|---|---|---|---|
| users | id | - | username, email |
| sessions | id | user_id -> users.id | - |
| messages | (seq, session_id, context_path) | session_id -> sessions.id | id |
| sections | (parent_seq, sub_seq, session_id, context_path) | (session_id, context_path, parent_seq) -> messages(session_id, context_path, seq); session_id -> sessions.id | - |
| ssh_environments | id | owner_user_id -> users.id | - |
| access_mappings | id | ssh_environment_id -> ssh_environments.id | - |
| network_environments | id | - | - |
| tool_contexts | id | - | (session_id, context_path, group_name) |
| invite_codes | id | - | code |
| refresh_tokens | id | user_id -> users.id | token_jti |
| migrations | id (autoincrement) | - | - |

## users

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 用户主键 | varchar | PK(1), NN | 9f4d4c55-2d76-4c89-a2f1-4c2ef62f1d34 |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 12:10:05 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 12:30:42 |
| username | 用户名 | varchar(100) | NN, UQ | alice |
| email | 邮箱 | varchar(255) | NN, UQ | alice@example.com |
| password | 密码哈希 | varchar(255) | NN | $2b$10$... |
| global_prompt_text | 用户全局提示词 | TEXT | 可空 | You are a helpful assistant... |
| global_prompt_updated_at | 全局提示词更新时间 | datetime | 可空 | 2026-04-27 13:22:01 |
| inviter_user_id | 邀请人用户 ID | VARCHAR(36) | 可空 | 81ec2552-9d07-4fd9-989b-2549c075cade |
| used_invite_code | 注册时使用的邀请码 | VARCHAR(32) | 可空 | AB12CD34EF56 |

## sessions

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 会话主键 | varchar | PK(1), NN | 86b82fca-f7a3-4b0e-b6d8-4877f3cfe17f |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 13:00:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 13:12:20 |
| title | 会话标题 | varchar(255) | NN | 新会话 |
| is_favorite | 收藏标记 | boolean | NN, DEFAULT 0 | 0 |
| ssh_environment_id | 关联 SSH 环境 ID | varchar(36) | 可空 | 6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0e |
| work_directory | 工作目录 | varchar(500) | 可空 | /home/dev/project |
| user_id | 所属用户 ID | varchar | NN, FK -> users.id | 9f4d4c55-2d76-4c89-a2f1-4c2ef62f1d34 |

## messages

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| seq | 会话上下文内消息序号 | INTEGER | PK(1), NN | 12 |
| session_id | 会话 ID | varchar(36) | PK(2), NN, FK -> sessions.id | 86b82fca-f7a3-4b0e-b6d8-4877f3cfe17f |
| context_path | 上下文路径 | varchar(255) | PK(3), NN, DEFAULT '/' | / |
| usermsg | 用户消息正文 | TEXT | NN | summarize this project structure |
| created_at | 创建时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:15:01 |
| updated_at | 更新时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:15:09 |
| stop_reason | 停止原因 | varchar(20) | 可空 | stop |
| error | 错误信息 | TEXT | 可空 | MISSING_LAST_EVENT_ID |
| target | 目标提示 | varchar(1024) | 可空 | /docs |
| id | 稳定的数值消息 ID | bigint | 可空, UQ (uk_messages_id) | 1024 |
| focus | focus 负载文本 | TEXT | 可空 | {"path":"/src"} |

索引：
- idx_messages_session_id(session_id)
- idx_messages_context_path(context_path)
- uk_messages_id(id)

## sections

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| parent_seq | 所属消息序号 | INTEGER | PK(1), NN, FK(复合) -> messages.seq | 12 |
| sub_seq | 消息内片段序号 | INTEGER | PK(2), NN | 3 |
| session_id | 会话 ID | varchar(36) | PK(3), NN, FK -> sessions.id, FK(复合) -> messages.session_id | 86b82fca-f7a3-4b0e-b6d8-4877f3cfe17f |
| context_path | 上下文路径 | varchar(255) | PK(4), NN, FK(复合) -> messages.context_path | / |
| completed | 片段完成标记 | boolean | NN, DEFAULT 0 | 1 |
| last_chunk_index | 最新流块序号 | INTEGER | NN, DEFAULT 0 | 45 |
| reasoning | 推理文本 | TEXT | 可空 | first check input... |
| content | 回复内容 | TEXT | 可空 | here is the result |
| toolname | 工具名 | varchar(100) | 可空 | ssh_execute |
| toolargs | 工具参数 | TEXT | 可空 | {"command":"ls -la"} |
| toolrsp | 工具响应 | TEXT | 可空 | {"stdout":"..."} |
| created_at | 创建时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:15:02 |
| updated_at | 更新时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:15:11 |
| type | 片段类型 | varchar(20) | NN, DEFAULT 'content' | tool |
| error | 错误信息 | TEXT | 可空 | timeout |
| tool_execution_state | 工具执行状态 | varchar(20) | 可空 | completed |
| tool_call_id | 工具调用 ID | varchar(100) | 可空 | call_abc123 |
| args_ready | 工具参数就绪标记 | boolean | NN, DEFAULT 0 | 1 |
| view_state | 视图状态快照 | TEXT | 可空 | {"kind":"mermaid"} |
| view_state_event_id | 视图状态事件 ID | INTEGER | 可空 | 556 |
| memory_summary_text | 记忆摘要文本 | TEXT | 可空 | previous context summary |
| memory_range_from_seq | 记忆范围起始 seq | INTEGER | 可空 | 1 |
| memory_range_from_sub_seq | 记忆范围起始 sub_seq | INTEGER | 可空 | 0 |
| memory_range_to_seq | 记忆范围结束 seq | INTEGER | 可空 | 11 |
| memory_range_to_sub_seq | 记忆范围结束 sub_seq | INTEGER | 可空 | 4 |
| memory_prev_summary_seq | 上一轮摘要 seq | INTEGER | 可空 | 8 |
| memory_prev_summary_sub_seq | 上一轮摘要 sub_seq | INTEGER | 可空 | 1 |
| memory_updated_at | 记忆更新时间 | datetime | 可空 | 2026-04-27 13:30:00 |
| memory_revision | 记忆修订号 | INTEGER | NN, DEFAULT 1 | 2 |
| memory_source | 记忆来源标签 | varchar(16) | 可空 | auto |
| message_id | 稳定消息 ID 引用 | bigint | 可空 | 1024 |

索引：
- idx_sections_parent_seq(session_id, parent_seq)
- idx_sections_context_path(context_path)
- idx_sections_session_id(session_id)
- idx_sections_tool_execution_state(tool_execution_state)
- idx_sections_message_id(message_id)

## ssh_environments

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | SSH 环境主键 | varchar | PK(1), NN | 6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0e |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:00:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:20:00 |
| name | 环境名称 | varchar(255) | NN | dev-server |
| network_environment_id | 网络环境 ID | varchar(36) | 可空 | 2f8f4f8a-3f31-4a8b-a9b5-76ac7d4821e0 |
| host | SSH 主机 | varchar(255) | NN | 10.0.0.12 |
| port | SSH 端口 | INTEGER | NN, DEFAULT 22 | 22 |
| username | SSH 登录用户名 | varchar(100) | NN | ubuntu |
| auth_type | 认证类型 | varchar(20) | NN, DEFAULT 'password' | password |
| auth_value | 认证凭据 | TEXT | NN | ****** |
| source_type | 来源类型 | varchar(30) | NN, DEFAULT 'manual' | manual |
| is_default | 默认环境标记 | boolean | NN, DEFAULT 0 | 0 |
| provision_status | 自动制备状态 | varchar(20) | NN, DEFAULT 'ready' | ready |
| provision_error | 自动制备错误信息 | TEXT | 可空 | permission denied |
| remote_home_directory | 远端 home 目录 | varchar(500) | 可空 | /home/ubuntu |
| owner_user_id | 所属用户 ID | varchar(36) | NN, FK -> users.id | 9f4d4c55-2d76-4c89-a2f1-4c2ef62f1d34 |

## access_mappings

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 映射主键 | varchar | PK(1), NN | a61a8de0-1520-4490-84bb-a8f9fb9719d0 |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:30:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:35:00 |
| name | 映射名称 | varchar(100) | NN | p3000 |
| subdomain | 映射域名 | varchar(255) | NN | p3000-ab12cd34ef.higooffice.ai |
| target_port | 目标端口 | INTEGER | NN | 3000 |
| status | 映射状态 | varchar(20) | NN, DEFAULT 'inactive' | active |
| is_shared | 共享标记 | boolean | NN, DEFAULT 0 | 0 |
| ssh_environment_id | SSH 环境 ID | varchar | NN, FK -> ssh_environments.id | 6a24aa8a-0e16-4b9b-a3d3-0f2879f18d0e |
| label | 映射标签 | varchar(64) | 可空 | ppt-editor |
| env_hash | 环境短哈希 | varchar(32) | 可空 | f8ee93ba30 |
| domain | 规范化域名 | varchar(255) | 可空 | ppt-editor-f8ee93ba30.higooffice.ai |
| owner_user_id | 所属用户快照 ID | varchar(36) | 可空 | abc500b5-065c-41ed-9736-c0f6a006bc77 |

## network_environments

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 网络环境主键 | varchar | PK(1), NN | 2f8f4f8a-3f31-4a8b-a9b5-76ac7d4821e0 |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-20 09:00:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-20 09:10:00 |
| name | 网络环境名称 | varchar(255) | NN | default-vpc |
| description | 描述 | varchar(500) | 可空 | office network |
| vpn_config | VPN 配置载荷 | TEXT | 可空 | {...} |
| enabled | 启用标记 | boolean | NN, DEFAULT 0 | 1 |

## tool_contexts

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 工具上下文主键 | varchar | PK(1), NN | 9df2ce6e-df10-4fad-80fd-d55254a8b8a0 |
| session_id | 会话 ID | varchar(36) | NN | 86b82fca-f7a3-4b0e-b6d8-4877f3cfe17f |
| context_path | 上下文路径 | varchar(255) | NN | / |
| group_name | 分组名 | varchar(100) | NN | memory_state |
| context_data | 上下文数据（JSON 文本） | TEXT | 可空 | {"lastSeq":12} |
| created_at | 创建时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:16:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT CURRENT_TIMESTAMP | 2026-04-27 13:16:10 |

唯一键：
- idx_tool_contexts_unique(session_id, context_path, group_name)

## invite_codes

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 邀请码主键 | varchar | PK(1), NN | d5e9c7b2-71db-4f30-945f-5c8dd9bb42e1 |
| code | 邀请码 | varchar(32) | NN, UQ | A1B2C3D4E5F6 |
| created_by_user_id | 创建者用户 ID | varchar(36) | NN | 81ec2552-9d07-4fd9-989b-2549c075cade |
| expires_at | 过期时间 | datetime | NN | 2026-05-01 00:00:00 |
| status | 邀请码状态 | varchar(16) | NN, DEFAULT 'active' | active |
| used_by_user_id | 使用者用户 ID | varchar(36) | 可空 | 9f4d4c55-2d76-4c89-a2f1-4c2ef62f1d34 |
| used_at | 使用时间 | datetime | 可空 | 2026-04-27 14:10:00 |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:00:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 10:20:00 |

## refresh_tokens

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 刷新令牌主键 | varchar | PK(1), NN | 7f77db2a-8eb9-4f1b-a8d6-e578f3e84cdb |
| user_id | 用户 ID | varchar(36) | NN, FK -> users.id | 9f4d4c55-2d76-4c89-a2f1-4c2ef62f1d34 |
| token_jti | 令牌唯一 ID | varchar(64) | NN, UQ | 5f8d3f9f-57a4-4785-a4ff-f3f8a5f67d70 |
| token_hash | 令牌哈希 | varchar(128) | NN | 7b6d8b... |
| expires_at | 过期时间 | datetime | NN | 2026-05-04 08:00:00 |
| revoked_at | 吊销时间 | datetime | 可空 | 2026-04-28 09:15:00 |
| replaced_by_jti | 被替换后的令牌 jti | varchar(64) | 可空 | 1093a6cf-2bfd-4b5f-b87b-cbe5f59e9a6e |
| created_at | 创建时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 08:00:00 |
| updated_at | 更新时间 | datetime | NN, DEFAULT datetime('now') | 2026-04-27 08:30:00 |

索引：
- idx_refresh_tokens_user_id(user_id)
- idx_refresh_tokens_token_jti(token_jti)

## migrations

| 字段名 | 含义 | 类型 | 约束 | 示例值 |
|---|---|---|---|---|
| id | 迁移记录主键 | INTEGER | PK(1), NN, AUTOINCREMENT | 22 |
| timestamp | 迁移时间戳 | bigint | NN | 1745300000000 |
| name | 迁移名称 | varchar | NN | EnforceSshEnvironmentOwnerForeignKey1745300000000 |

## ER 图（仅关键关联）

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "sessions.user_id -> users.id"
  USERS ||--o{ SSH_ENVIRONMENTS : "ssh_environments.owner_user_id -> users.id"
  USERS ||--o{ REFRESH_TOKENS : "refresh_tokens.user_id -> users.id"
  SESSIONS ||--o{ MESSAGES : "messages.session_id -> sessions.id"
  SESSIONS ||--o{ SECTIONS : "sections.session_id -> sessions.id"
  MESSAGES ||--o{ SECTIONS : "(session_id,context_path,parent_seq) -> (session_id,context_path,seq)"
  SSH_ENVIRONMENTS ||--o{ ACCESS_MAPPINGS : "access_mappings.ssh_environment_id -> ssh_environments.id"
```
