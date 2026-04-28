# 数据库设计

## ER 图

```mermaid
erDiagram
    users ||--o{ sessions : "拥有"
    sessions ||--o{ messages : "包含"
    sessions ||--o{ sections : "包含"
    messages ||--o{ sections : "包含"
    sessions ||--o{ tool_contexts : "包含"

    users {
        varchar id PK "UUID"
        varchar username "用户名"
        varchar email "邮箱"
        varchar password "密码"
        datetime created_at "创建时间"
        datetime updated_at "更新时间"
    }

    sessions {
        varchar id PK "UUID"
        varchar title "会话标题"
        boolean is_favorite "是否收藏"
        varchar ssh_environment_id "SSH环境ID"
        varchar work_directory "工作目录"
        varchar user_id FK "用户ID"
        datetime created_at "创建时间"
        datetime updated_at "更新时间"
    }

    messages {
        int seq PK "序号"
        varchar session_id PK,FK "会话ID"
        varchar context_path "上下文路径"
        text usermsg "用户消息"
        varchar stop_reason "停止原因"
        text error "错误详情"
        datetime created_at "创建时间"
        datetime updated_at "更新时间"
    }

    sections {
        int parent_seq PK "父序号"
        int sub_seq PK "子序号"
        varchar session_id PK,FK "会话ID"
        varchar context_path "上下文路径"
        boolean completed "是否完成"
        int last_chunk_index "最新chunk索引"
        varchar type "类型:reasoning/content/tool"
        text reasoning "思考内容"
        text content "输出内容"
        varchar toolname "工具名"
        varchar tool_call_id "工具调用ID"
        text toolargs "工具参数"
        text toolrsp "工具响应"
        varchar tool_execution_state "执行状态"
        text error "错误信息"
        datetime created_at "创建时间"
        datetime updated_at "更新时间"
    }

    tool_contexts {
        varchar id PK "UUID"
        varchar session_id FK "会话ID"
        varchar context_path "上下文路径"
        varchar group_name "工具组名"
        text context_data "上下文数据(JSON)"
        datetime created_at "创建时间"
        datetime updated_at "更新时间"
    }
```

---

## users 表

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | VARCHAR(36) | PRIMARY KEY | UUID |
| username | VARCHAR(100) | UNIQUE, NOT NULL | 用户名 |
| email | VARCHAR(255) | UNIQUE, NOT NULL | 邮箱 |
| password | VARCHAR(255) | NOT NULL | 密码(加密) |
| created_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 创建时间 |
| updated_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 更新时间 |

**索引:** `uk_username`, `uk_email`

---

## sessions 表

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | VARCHAR(36) | PRIMARY KEY | UUID |
| title | VARCHAR(255) | NOT NULL | 会话标题 |
| is_favorite | BOOLEAN | DEFAULT FALSE | 是否收藏 |
| ssh_environment_id | VARCHAR(36) | NULLABLE | SSH环境ID |
| work_directory | VARCHAR(500) | NULLABLE | 工作目录 |
| user_id | VARCHAR(36) | NOT NULL, FK | 用户ID |
| created_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 创建时间 |
| updated_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 更新时间 |

**外键:** `fk_sessions_user` → users(id), ON DELETE CASCADE

**索引:** `idx_sessions_user_id`

---

## messages 表

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| seq | INT | PRIMARY KEY(复合) | 序号 |
| session_id | VARCHAR(36) | PRIMARY KEY(复合), FK | 会话ID |
| context_path | VARCHAR(255) | DEFAULT '/' | 上下文路径 |
| usermsg | TEXT | NOT NULL | 用户消息 |
| stop_reason | VARCHAR(20) | NULLABLE | 停止原因:stop/length/error |
| error | TEXT | NULLABLE | 错误详情 |
| created_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 创建时间 |
| updated_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 更新时间 |

**主键:** `(session_id, seq)`

**外键:** `fk_messages_session` → sessions(id), ON DELETE CASCADE

**索引:** `idx_messages_session_id`, `idx_messages_context_path`

---

## sections 表

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| parent_seq | INT | PRIMARY KEY(复合) | 父序号(关联messages.seq) |
| sub_seq | INT | PRIMARY KEY(复合) | 子序号 |
| session_id | VARCHAR(36) | PRIMARY KEY(复合), FK | 会话ID |
| context_path | VARCHAR(255) | NOT NULL | 上下文路径 |
| completed | BOOLEAN | DEFAULT FALSE | 是否完成 |
| last_chunk_index | INT | DEFAULT 0 | 最新chunk索引 |
| type | VARCHAR(20) | DEFAULT 'content' | 类型:reasoning/content/tool |
| reasoning | TEXT | NULLABLE | 思考内容 |
| content | TEXT | NULLABLE | 输出内容 |
| toolname | VARCHAR(100) | NULLABLE | 工具名 |
| tool_call_id | VARCHAR(100) | NULLABLE | 工具调用ID |
| toolargs | TEXT | NULLABLE | 工具参数(JSON) |
| toolrsp | TEXT | NULLABLE | 工具响应(JSON) |
| tool_execution_state | VARCHAR(20) | NULLABLE | 执行状态:wait/running/error/completed |
| error | TEXT | NULLABLE | 错误信息 |
| created_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 创建时间 |
| updated_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 更新时间 |

**主键:** `(session_id, parent_seq, sub_seq)`

**外键:** `fk_sections_session` → sessions(id), ON DELETE CASCADE

**索引:** `idx_sections_session_id`, `idx_sections_context_path`, `idx_sections_parent_seq`, `idx_sections_tool_execution_state`

---

## tool_contexts 表

| 字段 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | VARCHAR(36) | PRIMARY KEY | UUID |
| session_id | VARCHAR(36) | NOT NULL | 会话ID |
| context_path | VARCHAR(255) | NOT NULL | 上下文路径 |
| group_name | VARCHAR(100) | NOT NULL | 工具组名 |
| context_data | TEXT | NULLABLE | 上下文数据(JSON字符串) |
| created_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 创建时间 |
| updated_at | DATETIME | DEFAULT CURRENT_TIMESTAMP | 更新时间 |

**唯一索引:** `idx_tool_contexts_unique` (session_id, context_path, group_name)

> **设计变更**: 将 `tool_name` 改为 `group_name`，同组工具共享同一个上下文记录

---

## 级联删除

| 父表 | 子表 | 策略 |
|------|------|------|
| users | sessions | CASCADE |
| sessions | messages | CASCADE |
| sessions | sections | CASCADE |
| sessions | tool_contexts | 无(需手动清理) |

---

## 数据库迁移（Schema 变更）

### 2025-03-16: tool_contexts 表字段更名

将 `tool_name` 改为 `group_name`，支持工具组共享上下文：

```sql
-- 1. 添加新字段
ALTER TABLE tool_contexts ADD COLUMN group_name VARCHAR(100);

-- 2. 迁移数据（如有必要，可自定义映射规则）
-- UPDATE tool_contexts SET group_name = CASE
--     WHEN tool_name LIKE 'ssh_%' THEN 'ssh_state'
--     ELSE tool_name
-- END;

-- 3. 删除旧唯一索引
ALTER TABLE tool_contexts DROP INDEX idx_tool_contexts_unique;

-- 4. 添加新唯一索引
ALTER TABLE tool_contexts ADD UNIQUE INDEX idx_tool_contexts_unique (session_id, context_path, group_name);

-- 5. 可选：删除旧字段
-- ALTER TABLE tool_contexts DROP COLUMN tool_name;
```
