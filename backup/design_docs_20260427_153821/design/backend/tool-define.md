# HIGO Backend 工具定义文档

**版本**: 1.1.2  
**最后更新**: 2026-03-28  
**状态**: 草稿

## 概述

Backend 运行过程中会向 AI 模型提供一系列工具（Tools），模型通过 Function Calling 机制调用这些工具来完成复杂任务。本文档定义所有工具的名称、参数、返回值和使用规范。

---

## 工具分类

### 1. 时间工具
用于获取当前时间、日期等信息。

### 2. SSH 远程执行工具
用于在远程服务器上执行命令和操作文件系统。

### 3. Agent 编排工具
用于触发子代理执行并返回执行结论。

---

## 工具定义

### 1. 时间工具

#### 1.1 get_current_time - 获取当前时间

**功能**: 获取当前系统时间和日期信息

**输入参数**: 无

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| timestamp | string | ISO 8601 格式的时间戳 |
| date | string | 日期 (YYYY-MM-DD) |
| time | string | 时间 (HH:mm:ss) |
| timezone | string | 时区名称 |
| unix_timestamp | number | Unix 时间戳（秒） |

**示例**:
```json
{
  "name": "get_current_time",
  "arguments": {}
}
```

**返回示例**:
```json
{
  "timestamp": "2026-03-15T14:30:00+08:00",
  "date": "2026-03-15",
  "time": "14:30:00",
  "timezone": "Asia/Shanghai",
  "unix_timestamp": 1773612600
}
```

**使用场景**:
- 用户询问当前时间、日期
- 需要在日志、文件名中插入时间戳
- 计算时间差、设置定时任务等

---

### 2. SSH 工具

> **上下文隔离与分组说明**: 
> - SSH 工具属于 **`ssh_state` 工具组**，同组工具共享同一个上下文存储空间
> - 组内共享的状态包括：`currentSshEnvId`（当前活跃环境ID）、`currentPath`（当前工作目录）
> - 不同 `contextPath` 之间的 SSH 状态完全独立，互不影响
> - 这意味着用户 A 在 contextPath A 中切换 SSH 环境不会影响用户 B 在 contextPath B 中的 SSH 状态

#### 2.1 ssh_connect - 连接 SSH 环境

**功能**: 连接到指定的 SSH 环境。如果环境已连接，则返回当前连接状态；如果未连接，则尝试建立连接。

**输入参数**:

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| ssh_environment_id | string | 是 | SSH 环境 ID |

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功 |
| connected | boolean | 当前是否已连接 |
| ssh_environment_id | string | SSH 环境 ID |
| message | string | 状态消息 |

**示例**:
```json
{
  "name": "ssh_connect",
  "arguments": {
    "ssh_environment_id": "ssh_env_001"
  }
}
```

**返回示例**:
```json
{
  "success": true,
  "connected": true,
  "ssh_environment_id": "ssh_env_001",
  "message": "SSH environment connected successfully"
}
```

**使用场景**:
- 首次连接 SSH 环境
- 检查并恢复断开的连接
- 在使用 `ssh_execute` 前确保连接可用

**工作流程**:
1. 调用 `ssh_current` 检查当前连接状态
2. 如果未连接或连接已断开，调用 `ssh_connect` 建立连接
3. 连接成功后，再执行 `ssh_execute` 或其他操作

**注意**: 同属于 `ssh_state` 组，与其他 SSH 工具共享上下文。

---

#### 2.2 ssh_switch - 切换 SSH 环境

**功能**: 切换当前上下文（contextPath）中活跃的 SSH 连接环境。如果目标环境未连接，会自动尝试连接。

**输入参数**:

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| ssh_environment_id | string | 是 | SSH 环境 ID |

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功 |
| previous_environment_id | string | 之前的 SSH 环境 ID（如果有） |
| current_environment_id | string | 当前的 SSH 环境 ID |

**示例**:
```json
{
  "name": "ssh_switch",
  "arguments": {
    "ssh_environment_id": "ssh_env_001"
  }
}
```

**返回示例**:
```json
{
  "success": true,
  "previous_environment_id": "ssh_env_000",
  "current_environment_id": "ssh_env_001"
}
```

**使用场景**:
- 在多个 SSH 连接之间切换
- 改变后续 SSH 操作的目标服务器
- 自动连接未连接的环境

**注意**: 
- 每个 `contextPath` 拥有独立的当前 SSH 环境。切换操作仅影响当前上下文，不影响其他 contextPath 的 SSH 状态。
- 如果目标环境未连接，会自动尝试连接。

---

#### 2.3 ssh_list - 列出 SSH 环境

**功能**: 获取所有可用的 SSH 环境列表，包括环境 ID、名称和连接状态

**输入参数**: 无

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功获取列表 |
| environments | array | SSH 环境列表 |
| environments[].id | string | 环境 ID |
| environments[].name | string | 环境名称 |
| environments[].status | string | 连接状态：`connected` 或 `disconnected` |
| count | integer | 环境总数 |

**示例**:
```json
{
  "name": "ssh_list",
  "arguments": {}
}
```

**返回示例 - 有环境**:
```json
{
  "success": true,
  "environments": [
    {
      "id": "ssh_env_001",
      "name": "生产服务器",
      "status": "connected"
    },
    {
      "id": "ssh_env_002",
      "name": "测试服务器",
      "status": "disconnected"
    }
  ],
  "count": 2
}
```

**返回示例 - 无环境**:
```json
{
  "success": true,
  "environments": [],
  "count": 0
}
```

**使用场景**:
- 查看有哪些 SSH 环境可用
- 在切换环境前获取环境列表
- 确认环境 ID 和名称

**注意**: 
- 此工具只返回环境的基本信息（ID、名称、状态），不暴露主机地址、用户名等敏感信息
- 环境列表按创建时间倒序排列

---

#### 2.4 ssh_current - 查看当前 SSH 环境

**功能**: 获取当前上下文（contextPath）中 SSH 环境的状态信息

**输入参数**: 无

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| status | string | 状态枚举：`no_environment`（无环境）、`disconnected`（有环境但未连接）、`connected`（已连接） |
| connected | boolean | 是否已连接（`status === 'connected'` 时为 true） |
| ssh_environment_id | string | SSH 环境 ID（`status !== 'no_environment'` 时返回） |
| current_path | string | 当前工作目录（`status === 'connected'` 时返回） |
| message | string | 状态描述信息 |

**状态说明**:

| 状态 | 说明 | 场景 |
|------|------|------|
| `no_environment` | 无当前环境 | 从未调用过 `ssh_switch` 或上下文被重置 |
| `disconnected` | 有环境但未连接 | 环境已设置但连接已断开，需要调用 `ssh_connect` 重新连接 |
| `connected` | 已连接 | 环境已设置且连接正常，可以执行命令 |

**示例**:
```json
{
  "name": "ssh_current",
  "arguments": {}
}
```

**返回示例 - 无环境**:
```json
{
  "status": "no_environment",
  "message": "No SSH environment is currently active"
}
```

**返回示例 - 有环境但未连接**:
```json
{
  "status": "disconnected",
  "connected": false,
  "ssh_environment_id": "ssh_env_001",
  "message": "SSH environment is set but not connected"
}
```

**返回示例 - 已连接**:
```json
{
  "status": "connected",
  "connected": true,
  "ssh_environment_id": "ssh_env_001",
  "current_path": "/home/user/project",
  "message": "SSH environment is connected and ready"
}
```

**使用场景**:
- 确认当前 SSH 环境状态
- 根据状态决定下一步操作：
  - `no_environment` → 调用 `ssh_switch` 切换/设置环境
  - `disconnected` → 调用 `ssh_connect` 建立连接
  - `connected` → 直接执行 `ssh_execute` 或 `ssh_cd`
- 查看当前工作目录位置

**注意**: 
- 每个 `contextPath` 拥有独立的当前 SSH 环境指向。查询结果仅反映当前上下文的状态，与其他 contextPath 无关。
- 状态流转：`no_environment` → `ssh_switch` → `disconnected` → `ssh_connect` → `connected`

---

#### 2.4 ssh_cd - 切换工作目录

**功能**: 设置当前上下文（contextPath）中 SSH 环境的默认工作目录，后续 `ssh_execute` 命令将在此目录下执行（相当于在命令前加 `cd <目录> && `）

**输入参数**:

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| path | string | 是 | 目标工作目录路径，支持绝对路径（以 `/` 开头）或相对路径 |

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功 |
| previous_path | string | 之前的工作目录 |
| current_path | string | 当前的工作目录 |
| ssh_environment_id | string | SSH 环境 ID |

**示例**:
```json
{
  "name": "ssh_cd",
  "arguments": {
    "path": "/home/user/project"
  }
}
```

**返回示例**:
```json
{
  "success": true,
  "previous_path": "/home/user",
  "current_path": "/home/user/project",
  "ssh_environment_id": "ssh_env_001"
}
```

**使用场景**:
- 在远程服务器上切换工作目录
- 为后续命令执行设置默认目录上下文

**注意**: 
- 每个 `contextPath` 拥有独立的当前工作目录属性。目录切换仅影响当前上下文，不同 contextPath 可以在各自的 SSH 环境中处于不同的工作目录。
- 支持相对路径（如 `../backup`）和特殊路径（如 `~` 表示 home 目录）。

---

#### 2.5 ssh_execute - 远程命令执行

**功能**: 在当前上下文（contextPath）的活跃 SSH 连接上执行 Shell 命令。如果设置了工作目录，命令会在该目录下执行。

**输入参数**:

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| command | string | 是 | 要执行的命令 |
| timeout | integer | 否 | 超时时间（秒），默认 300，最大 600 |

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功 |
| stdout | string | 标准输出 |
| stderr | string | 标准错误输出 |
| exit_code | integer | 退出码 |
| duration_ms | integer | 执行耗时（毫秒） |
| ssh_environment_id | string | SSH 环境 ID |
| working_directory | string | 执行时的工作目录 |
| executed_command | string | 实际执行的命令（包含目录切换前缀） |

**示例**:
```json
{
  "name": "ssh_execute",
  "arguments": {
    "command": "ls -la /var/www",
    "timeout": 60
  }
}
```

**返回示例**:
```json
{
  "success": true,
  "stdout": "total 20\ndrwxr-xr-x 2 www www 4096 Mar 15 10:00 .\n...",
  "stderr": "",
  "exit_code": 0,
  "duration_ms": 156,
  "ssh_environment_id": "ssh_env_001",
  "working_directory": "/home/user",
  "executed_command": "cd /home/user && ls -la /var/www"
}
```

**使用场景**:
- 在远程服务器上执行任意命令
- 查看文件内容、系统状态
- 部署应用、管理服务

**限制**:
- 禁止使用交互式命令（如 `vim`, `top`, `ssh`, `mysql` 等）
- 输出内容过长会被截断（最大 100KB）
- 命令执行超时后会强制终止

**注意**: 
- 执行前确保已连接 SSH 环境（可使用 `ssh_current` 检查，或使用 `ssh_connect` 建立连接）
- 如果之前调用过 `ssh_cd` 设置了工作目录，命令会在该目录下执行

---

### 3. Agent 编排工具

> **上下文隔离与分组说明**:
> - Agent 工具属于 **`planner_state` 工具组**，同组工具共享同一个上下文存储空间
> - 不同 `contextPath` 之间的 Agent 状态完全独立，互不影响
> - 建议在主上下文或专用规划上下文中调用，执行上下文建议使用 `/agent-planner`

#### 3.1 sub_agent - 执行子代理任务

**功能**: 接收一段任务指令（prompt），调用子代理执行并返回执行结论。

**输入参数**:

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| prompt | string | 是 | 子代理执行指令 |
| context_path | string | 是 | 子代理执行的目标上下文路径（以 `/` 开头） |

**输出参数**:

| 参数名 | 类型 | 说明 |
|--------|------|------|
| success | boolean | 是否成功 |
| context_path | string | 实际执行的上下文路径 |
| conclusion | string | 子代理执行结论 |

**示例**:
```json
{
  "name": "sub_agent",
  "arguments": {
    "prompt": "检查 session 消息接口中的 contextPath 并发行为并总结结论",
    "context_path": "/sub-agent/planner"
  }
}
```

**返回示例**:
```json
{
  "success": true,
  "context_path": "/sub-agent/planner",
  "conclusion": "同一 session 下不同 contextPath 可并发，不同请求由 contextPath 级锁隔离。"
}
```

**使用场景**:
- 将复杂问题委托给子代理执行并回收结论
- 在主对话中快速获取专项分析结果
- 统一以结论文本形式回填主流程

**并发行为**:
- 同一 `session_id + context_path` 下，`sub_agent` 会执行串行控制
- 若已有进行中的 AI Handler，`sub_agent` 会立即失败并返回 `CONTEXT_BUSY`
- 不同 `context_path` 之间可并行执行

---

## 工具调用规范

### 调用格式

工具调用遵循 OpenAI Function Calling 格式：

```json
{
  "role": "assistant",
  "content": null,
  "tool_calls": [
    {
      "id": "call_abc123",
      "type": "function",
      "function": {
        "name": "ssh_execute",
        "arguments": "{\"command\": \"ls -la\"}"
      }
    }
  ]
}
```

### 返回格式

工具返回结果：

```json
{
  "role": "tool",
  "tool_call_id": "call_abc123",
  "content": "{\"stdout\": \"...\", \"stderr\": \"\", \"exit_code\": 0, \"duration\": 150}"
}
```

---

## 错误码定义

| 错误码 | 说明 |
|--------|------|
| SSH_001 | SSH 连接不存在 |
| SSH_002 | SSH 连接已断开 |
| SSH_003 | 命令执行超时 |
| SSH_004 | 文件不存在 |
| SSH_005 | 权限不足 |
| SSH_006 | 切换 SSH 连接失败 |
| TIME_001 | 时间格式错误 |
| AGENT_001 | 子代理输入参数无效（prompt 为空或格式错误） |
| AGENT_002 | 子代理执行失败（包含 `CONTEXT_BUSY`、取消、中间处理异常等） |

---

## 安全限制

1. **SSH 工具**:
   - 单次命令执行最大超时：300 秒

---

## 实现架构

工具系统已实现在 `dev/service/backend/src/modules/session/tools/` 目录下：

| 文件/目录 | 说明 |
|-----------|------|
| `tool.types.ts` | 工具类型定义（ToolDefinition, ToolExecutor, ToolResult 等） |
| `tool-registry.service.ts` | 工具注册表，管理所有工具的注册和查询 |
| `tool-executor.service.ts` | 工具执行器，处理工具调用和结果返回 |
| `builtins/` | 内置工具实现目录 |
| `builtins/index.ts` | 内置工具统一注册入口 |

新增工具只需：
1. 在 `builtins/` 下创建工具文件，导出 `definition` 和 `executor`
2. 在 `builtins/index.ts` 中注册

---

## 版本历史

| 版本 | 日期 | 修改内容 |
|------|------|----------|
| 1.0.0 | 2026-03-15 | 初始版本 |
| 1.0.1 | 2026-03-16 | 移除子任务/子代理工具，增加 ssh_switch、ssh_current、ssh_cd 工具；统一参数命名为 snake_case 风格 |
| 1.0.2 | 2026-03-16 | 完善 SSH 工具上下文隔离说明：添加总说明段落，为每个 SSH 工具添加隔离性注意事项 |
| 1.0.3 | 2026-03-16 | **工具组机制**: 所有工具必须指定 `group` 字段，同组工具共享上下文；SSH 工具统一到 `ssh_state` 组 |
| 1.0.4 | 2026-03-16 | **新增 ssh_connect 工具**: 用于检查并建立 SSH 连接；完善所有 SSH 工具的参数和返回值文档；
| 1.1.0 | 2026-03-28 | **新增 Agent 编排工具定义**: 增加 `subagent_plan_create` 与 `subagent_task_dispatch`，补充 `planner_state` 工具组与 AGENT 错误码；
| 1.1.1 | 2026-03-28 | **简化 Agent 工具定义**: 合并为单一 `sub_agent` 工具，输入为 `prompt` 和 `context_path`，输出为 `conclusion`；
| 1.1.2 | 2026-03-28 | **补充 sub_agent 串行控制说明**: 同一 `session_id + context_path` 在有进行中 Handler 时返回 `CONTEXT_BUSY`；
