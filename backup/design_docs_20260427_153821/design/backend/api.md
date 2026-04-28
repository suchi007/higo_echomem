# HIGO Office Backend API 文档

## 概述

**Base URL:** `https://api.higooffice.example.com/v1`

**认证方式:**

1. HTTP API：Bearer Token
```
Authorization: Bearer {access_token}
```

2. 映射域名访问（`https://{label}.{envHash}.higooffice.ai`）：与前端页面一致的 Cookie 认证

说明：映射域名访问必须通过登录态认证与资源鉴权，用户不能访问不属于自己的映射域名。

---

## 一、数据模型

### 1.1 会话 (Session)

#### 会话主体

```typescript
interface Session {
  id: string;                    // 会话唯一标识
  title: string;                 // 会话标题
  createdAt: string;             // 创建时间 (ISO 8601)
  updatedAt: string;             // 最后更新时间 (ISO 8601)
  isFavorite: boolean;           // 是否收藏
  sshEnvironmentId?: string;     // 关联的SSH环境ID
  workDirectory?: string;        // 工作目录路径
}
```

**会话限制：**
- 普通会话最大保留数量：20个
- 收藏会话最大数量：100个
- 收藏会话不受普通会话数量限制，不会被自动清理

#### 消息数据模型

**contextPath 说明：**
- `contextPath` 标识消息所属的上下文路径，用于支持子代理/子任务的层级消息管理
- 默认值为 `/`，表示主上下文
- 子代理上下文格式为 `/sub-agent-{id}`，如 `/sub-agent-001`
- 嵌套子代理格式为 `/sub-agent-001/sub-agent-002`（最多 2 层嵌套）

**消息 (Message)**

每条 Message 记录代表一个对话轮次，包含用户消息和助手响应（sections）：
```typescript
interface Message {
  seq: number;                   // 消息序号（对话轮次序号）
  contextPath: string;           // 所属上下文路径
  usermsg: string;               // 用户消息内容（仅真实用户输入，不包含 clientContext）
  status: 'generating' | 'completed';  // 助手响应状态（由 sections 计算得出）
  stopReason?: 'stop' | 'length' | 'error';  // 消息结束原因（status='completed' 时有效）
  error?: string;                // 错误详情（stopReason='error' 时记录具体错误信息）
  createdAt: string;             // 创建时间
  sections: Section[];           // Section 片段列表（助手响应的可呈现片段）
  lastStreamingChunkIndex: number; // 当前流式输出的最新 chunk 索引（由 sections 计算得出）
}
```

**stopReason 说明：**
| 值 | 说明 | 场景 |
|------|------|------|
| `stop` | 正常结束 | 模型完成所有推理和回复，主动结束 |
| `length` | 达到长度限制 | token 超限，消息被截断 |
| `error` | 出错 | 模型调用失败、网络错误等，此时 error 字段记录具体错误信息 |

**计算逻辑说明：**
- `status` 和 `lastStreamingChunkIndex` 不存储在数据库中，由 sections 计算得出
- `status = sections.some(s => s.streaming) ? 'generating' : 'completed'`
- `lastStreamingChunkIndex` 取最后一个 streaming=true 的 section 的值，若没有则取最后一个 section 的值

**流式衔接规则：**
- 当 `status === 'generating'` 时，客户端必须请求流式输出并携带 `Last-Event-ID`
- `Last-Event-ID` 必须表示“客户端最后已消费的事件 ID”
- 当需要从头开始拉取（尚未消费任何事件）时，传 `Last-Event-ID: -1`，确保不会漏掉 `id: 0` 的首事件
- 常规续传时，必须基于已加载消息计算：`Last-Event-ID = lastStreamingChunkIndex`
- 客户端重连时，使用 SSE 标准头 `Last-Event-ID` 传递“最后已消费的事件 ID”，服务端返回后续事件（`id > Last-Event-ID`）
- 主消息流中，事件 ID 与 `chunkIndex` 等值（同一流内严格单调递增且唯一）

**Section 片段**
```typescript
interface Section {
  subSeq: number;                // 子序号
  type: 'reasoning' | 'content' | 'tool';  // Section 类型
  completed: boolean;            // 是否已闭合（完成）
  // type='reasoning' 时有效：
  reasoning?: string;            // 思考内容
  // type='content' 时有效：
  content?: string;              // 输出内容
  // type='tool' 时有效：
  toolname?: string;             // 工具名称
  toolargs?: string;             // 工具参数（JSON 字符串）
  toolrsp?: string;              // 工具最终结果快照（JSON 字符串，非中间流式输出）
  tool_execution_state?: string; // 工具执行状态：'wait' | 'running' | 'error' | 'completed'
  // 注意：streaming 和 lastStreamingChunkIndex 字段在 API 返回时隐藏
}
```

**内部字段（API 不返回）：**
- `streaming: boolean` - 是否还在流式输出
- `lastStreamingChunkIndex: number` - 当前流式输出的最新 chunk 索引

**Section 字段约束：**
- `type` 决定哪些字段有效：`reasoning` 类型只有 `reasoning` 字段，`content` 类型只有 `content` 字段，`tool` 类型包含 `toolname`、`toolargs`、`toolrsp`、`tool_execution_state` 字段
- `toolrsp` 仅表示工具结束后的最终结果快照，不承载工具执行中的中间输出
- `completed` 为 `false` 表示该 section 尚未完整（如 tool section 参数未接收完或工具未执行完），前台应等待后续内容
- `tool_execution_state` 仅 `type='tool'` 时有效，独立于 `completed` 字段，用于追踪工具执行的生命周期
- **重要**：tool section 必须等待参数接收完整且工具执行完成后，才能设置 `completed=true`，不应强制提前闭合

**错误码说明：**

| 错误码 | 说明 | 触发场景 |
|--------|------|----------|
| SEQ_OUTDATED | 客户端序号落后 | 发送消息时 `afterSeq` 不等于服务器端该会话的最新消息序号，需同步历史消息后重试 |
| CONTEXT_BUSY | 上下文忙碌 | contextPath 级别唯一约束冲突，该上下文已有其他请求在处理 |

**锁机制说明：**

| 锁类型 | 范围 | 说明 |
|--------|------|------|
| 乐观锁校验 | session 级别 | `afterSeq` 是 session 级别，发送消息时校验 `afterSeq` 等于该会话的最新消息序号 |
| 并发锁范围 | contextPath 级别 | 通过唯一约束确保同一 `(user_id, session_id, context_path)` 同时只有一个 Handler |

**并发锁隔离效果**：
- 不同用户之间完全隔离，互不影响
- 同一用户的不同 session 可并发处理
- 同一 session 的不同 contextPath 可并发处理

#### 会话 Skill (SessionSkill)

```typescript
interface SessionSkill {
  id: string;
  name: string;
  description: string;
  version: string;
  isEnabled: boolean;            // 当前会话是否启用
  isGlobal: boolean;             // 是否来自全局自动启用
}
```

#### 会话终端 (TerminalSession)

```typescript
interface TerminalSession {
  id: string;
  name: string;                  // 如：终端 #1
  status: 'running' | 'exited';
  createdAt: string;
  commandCount: number;          // 已执行的命令数量
}
```

#### 会话访问映射 (SessionAccessMapping)

```typescript
interface SessionAccessMapping {
  id: string;
  name: string;
  subdomain: string;             // 格式：{name}.{sessionShortId}.higooffice.ai
  targetPort: number;
  status: 'active' | 'inactive';
  isShared: boolean;             // 是否已分享
  createdAt: string;
}
```

#### 会话文件 (SessionFile)

```typescript
interface SessionFile {
  name: string;
  type: 'file' | 'directory';
  size?: number;                 // 文件大小（字节），目录为 null
  modifiedAt: string;
  path: string;                  // 相对于会话 workDirectory 的路径
}
```

**安全限制：** 不允许通过 `../` 访问会话目录之外的文件

#### 会话附件 (SessionAttachment)

```typescript
interface SessionAttachment {
  id: string;
  sessionId: string;
  filename: string;
  size: number;
  mimeType: string;
  url: string;
  createdAt: string;
}
```

---

### 1.2 网络环境 (NetworkEnvironment)

```typescript
interface NetworkEnvironment {
  id: string;
  name: string;                  // 如：开发VPC、测试公网
  type: 'vpc' | 'public';
  description?: string;
  createdAt: string;
  updatedAt: string;
}
```

**说明：** 网络环境是系统预设的基础资源配置，由后台管理员配置，前端仅支持查看和选择

---

### 1.3 SSH环境 (SSHEnvironment)

#### SSH环境主体

```typescript
interface SSHEnvironment {
  id: string;
  name: string;
  networkEnvironmentId: string;  // 所属网络环境ID
  host: string;
  port: number;                  // SSH端口，默认22
  username: string;
  authType: 'password' | 'key';
  authValue: string;             // 密码或私钥内容
  status: 'connected' | 'disconnected' | 'error';
  createdAt: string;
  updatedAt: string;
}
```

#### SSH环境访问映射 (AccessMapping)

访问映射绑定 SSH 环境，用于将环境内本地 HTTP 服务端口映射到四级域名。

域名格式：`{label}.{envHash}.higooffice.ai`

1. `label`：四级域名标签。
2. `envHash`：固定三级域名，由 SSH 环境 ID 的 hash 派生。

```typescript
interface AccessMapping {
  id: string;
  sshEnvironmentId: string;
  label: string;                // 四级域名标签
  envHash: string;              // 固定三级 hash
  domain: string;               // 完整域名：{label}.{envHash}.higooffice.ai
  url: string;                  // https://{domain}
  targetPort: number;
  status: 'active' | 'inactive' | 'error';
  createdAt: string;
}
```

**鉴权规则：**

1. 映射管理 API 仅允许 SSH 环境 owner 操作。
2. 域名访问必须 Cookie 认证，并校验访问用户是否为该映射所属 SSH 环境 owner。
3. 无权限访问返回 404（避免域名枚举）。

---

### 1.4 全局 Skill (Skill)

```typescript
interface Skill {
  id: string;
  name: string;
  description: string;
  version: string;
  isAutoEnabled: boolean;        // 是否自动在新会话中启用
  fileSize: number;              // 文件大小（字节）
  createdAt: string;
  updatedAt: string;
}
```

**说明：** Skill 包格式为 `.zip` 或 `.skill`

---

### 1.5 设置 (Settings)

```typescript
interface Settings {
  general: {
    language: 'zh-CN' | 'en-US';
    theme: 'light' | 'dark' | 'auto';
    autoSave: boolean;
    notifications: boolean;
  };
  model: {
    defaultModel: string;        // 默认模型ID
    temperature: number;         // 0-2
    maxTokens: number;
    streaming: boolean;
  };
  security: {
    sshKeyAuth: boolean;
    autoLock: boolean;
    lockTimeout: number;         // 锁定超时时间（分钟）
  };
}
```

#### 用户全局提示词设置 (UserGlobalPromptSettings)

```typescript
interface UserGlobalPromptSettings {
  content: string;              // 用户级全局提示词全文；未配置时为空字符串
  isConfigured: boolean;        // 是否存在有效配置
  updatedAt?: string;           // 最后更新时间（ISO 8601）
}
```

**说明：**
- 该配置作用于当前用户的所有对话与所有 `contextPath`
- 在上下文构造时，后端会将其拼接进 system prompt
- 适合描述用户特有环境特征、固定目录结构、术语习惯、长期约束
- 不建议填写临时任务目标

---

## 二、接口定义

### 2.1 会话管理

#### 获取会话列表

```http
GET /sessions
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| favorite | boolean | 否 | 筛选收藏状态 |
| limit | number | 否 | 返回数量限制，默认20 |
| offset | number | 否 | 分页偏移量 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "total": 25,
    "sessions": [
      {
        "id": "sess_abc123",
        "title": "项目讨论",
        "createdAt": "2024-03-15T10:00:00Z",
        "updatedAt": "2024-03-15T14:30:00Z",
        "isFavorite": true,
        "sshEnvironmentId": "ssh_env_001",
        "workDirectory": "/home/developer/projects"
      }
    ]
  }
}
```

#### 创建会话

```http
POST /sessions
```

**Request Body:**
```json
{
  "title": "新会话",
  "sshEnvironmentId": "",
  "workDirectory": ""
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "sess_def456",
    "title": "新会话",
    "createdAt": "2024-03-15T15:00:00Z",
    "updatedAt": "2024-03-15T15:00:00Z",
    "isFavorite": false,
    "sshEnvironmentId": null,
    "workDirectory": null
  }
}
```

#### 更新会话

```http
PUT /sessions/{sessionId}
```

**Request Body:**
```json
{
  "title": "修改后的标题",
  "isFavorite": true,
  "sshEnvironmentId": "ssh_env_002",
  "workDirectory": "/home/developer/new_project"
}
```

**Response:** `204 No Content`

#### 删除会话

```http
DELETE /sessions/{sessionId}
```

**Response:** `204 No Content`

#### 切换收藏状态

```http
PUT /sessions/{sessionId}/favorite
```

**Request Body:**
```json
{
  "isFavorite": true
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "sess_abc123",
    "isFavorite": true
  }
}
```

#### 获取/发送消息

```http
POST /sessions/{sessionId}/messages
```

**Request Body:**
```json
{
  "content": "消息内容",
  "images": ["base64_image_data"],
  "afterSeq": 59,
  "limit": 20,
  "contextPath": "/",
  "clientContext": {
    "timezone": "Asia/Shanghai",
    "localTimeIso": "2026-04-07T10:49:21+08:00",
    "utcOffsetMinutes": 480,
    "locale": "zh-CN",
    "languages": ["zh-CN", "en-US"],
    "location": {
      "latitude": 31.2304,
      "longitude": 121.4737,
      "accuracyMeters": 120,
      "capturedAtIso": "2026-04-07T10:49:20+08:00"
    }
  }
}
```

**请求参数说明：**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| content | string | 否 | 消息内容，提供则发送消息并获取新消息；发送消息时与 `beforeSeq` 互斥 |
| images | string[] | 否 | 图片Base64数组，发送消息时可选；与 `beforeSeq` 互斥 |
| afterSeq | number \| string | 否 | 查询起点，返回 seq > afterSeq 的**最早** limit 条（向新翻页）；**特殊值 `'before_head'` 表示从最开始查询**；与 `beforeSeq` 互斥 |
| beforeSeq | number \| string | 否 | 查询起点，返回 seq < beforeSeq 的**最新** limit 条（向旧翻页）；**特殊值 `'after_tail'` 表示查询最新消息**；与 `afterSeq` 互斥；发送消息时不可使用 |
| limit | number | 否 | 返回消息数量限制，默认 20，最大 100 |
| contextPath | string | 否 | 目标上下文路径，默认 "/"（主上下文） |
| clientContext | object | 否 | 客户端环境上下文，仅在发送消息时生效，用于模型推理增强，不参与消息展示 |

**clientContext 字段说明（发送消息可选）：**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| timezone | string | 否 | IANA 时区，如 `Asia/Shanghai` |
| localTimeIso | string | 否 | 客户端本地时间（ISO 8601） |
| utcOffsetMinutes | number | 否 | UTC 偏移分钟数，如 `480` |
| locale | string | 否 | 首选语言，如 `zh-CN` |
| languages | string[] | 否 | 语言偏好列表 |
| location | object | 否 | 位置数据（仅在前端获得授权后发送） |
| location.latitude | number | 否 | 纬度 |
| location.longitude | number | 否 | 经度 |
| location.accuracyMeters | number | 否 | 定位精度（米） |
| location.capturedAtIso | string | 否 | 位置采集时间（ISO 8601） |

**contextPath 通配规则：**

| 格式 | 匹配范围 | 示例 |
|------|----------|------|
| `/` | 仅主上下文 | 匹配 `context_path: "/"` |
| `/sub-agent-001` | 仅该子上下文 | 匹配 `context_path: "/sub-agent-001"` |
| `/*` | 所有上下文 | 匹配 `/`、`/sub-agent-001`、`/sub-agent-001/sub-agent-002` 等 |
| `/sub-agent-001/*` | 该路径及其子上下文 | 匹配 `/sub-agent-001`、`/sub-agent-001/sub-agent-002` 等 |

**使用场景说明：**

| 场景 | 参数组合 | 查询范围 | 校验要求 |
|------|----------|----------|----------|
| **首次加载（获取最新）** | `beforeSeq='after_tail'` | 查询最新消息，取**最新** `limit` 条 | 无 |
| **向新翻页** | `afterSeq` | seq > afterSeq，取**最早** `limit` 条（向新翻页看更新的消息） | 无 |
| **向旧翻页** | `beforeSeq` | seq < beforeSeq，取**最新** `limit` 条（向旧翻页看更旧的消息） | 无 |
| **首次加载（从头开始）** | `afterSeq='before_head'` | 查询最早消息，取**最早** `limit` 条 | 无 |
| **发送消息** | `content` + `afterSeq` | seq > `afterSeq`（发送后产生的新消息） | `afterSeq` 必须等于 session.latestSeq |

**说明：**
- `afterSeq`：查询**在此序号之后**的消息（seq > afterSeq），返回**最早**的 limit 条（向新翻页）
- `beforeSeq`：查询**在此序号之前**的消息（seq < beforeSeq），返回**最新**的 limit 条（向旧翻页）
- **特殊值 `'before_head'`**：`afterSeq='before_head'` 表示从最开始查询（获取最早的 `limit` 条消息）
- **特殊值 `'after_tail'`**：`beforeSeq='after_tail'` 表示查询最新消息（获取最新的 `limit` 条消息）
- 发送消息时，`afterSeq` 必须严格等于服务器端 session 的 latestSeq，否则返回 SEQ_OUTDATED 错误
- `afterSeq` 与 `beforeSeq` 互斥，不能同时提供
- `clientContext` 仅在发送消息（有 `content`）时参与模型上下文构建；仅获取历史消息时会被忽略
- `clientContext` 不写入 `usermsg`，也不会在消息列表中回显

**Success Response:**
```json
{
  "code": 0,
  "data": {
    "latestSeq": 3,
    "latestFocus": {
      "seq": 12,
      "focus": "{\"version\":1,\"type\":\"mapped_app\",\"uri\":\"https://www.higo.world/app\",\"title\":\"应用页面\",\"createdAt\":\"2026-04-20T10:00:00.000Z\"}"
    },
    "title": "会话标题",
    "messages": [
      {
        "seq": 1,
        "contextPath": "/",
        "usermsg": "你好",
        "status": "completed",
        "stopReason": "stop",
        "createdAt": "2024-03-15T10:00:00Z",
        "sections": [
          {
            "subSeq": 1,
            "type": "reasoning",
            "completed": true,
            "reasoning": "让我思考一下..."
          },
          {
            "subSeq": 2,
            "type": "content",
            "completed": true,
            "content": "你好！有什么可以帮你的？"
          }
        ],
        "lastStreamingChunkIndex": 8
      },
      {
        "seq": 2,
        "contextPath": "/",
        "usermsg": "今天天气怎么样？",
        "status": "completed",
        "stopReason": "stop",
        "createdAt": "2024-03-15T10:01:00Z",
        "sections": [
          {
            "subSeq": 1,
            "type": "tool",
            "completed": true,
            "toolname": "get_weather",
            "toolargs": "{ \"city\": \"北京\" }",
            "toolrsp": "{ \"temperature\": \"25°C\", \"weather\": \"晴\" }",
            "tool_execution_state": "completed"
          },
          {
            "subSeq": 2,
            "type": "reasoning",
            "completed": true,
            "reasoning": "根据天气数据..."
          },
          {
            "subSeq": 3,
            "type": "content",
            "completed": true,
            "content": "北京今天气温 25°C，天气晴朗。"
          }
        ],
        "lastStreamingChunkIndex": 28
      },
      {
        "seq": 3,
        "contextPath": "/",
        "usermsg": "帮我写个脚本",
        "status": "generating",
        "createdAt": "2024-03-15T10:02:00Z",
        "sections": [
          {
            "subSeq": 1,
            "type": "reasoning",
            "completed": false,
            "reasoning": "思考过程..."
          },
          {
            "subSeq": 2,
            "type": "content",
            "completed": false,
            "content": "部分回复内容"
          }
        ],
        "lastStreamingChunkIndex": 42
      }
    ],
    "hasMore": true
  }
}
```

**消息字段说明（Relay 记录）：**
| 字段 | 类型 | 说明 |
|------|------|------|
| seq | number | 消息序号（对话轮次序号） |
| contextPath | string | 所属上下文路径 |
| usermsg | string | 用户消息内容 |
| status | string | 助手响应状态：`generating` 或 `completed` |
| stopReason | string | 消息结束原因（可选）：`stop`（正常结束）、`length`（长度超限）、`error`（出错） |
| error | string | 错误详情（可选，stopReason='error' 时记录具体错误信息） |
| createdAt | string | 创建时间 |
| sections | array | Section 片段列表（助手响应的可呈现片段） |
| lastStreamingChunkIndex | number | 当前流式输出的最新 chunk 索引 |

**data 字段说明：**
| 字段 | 类型 | 说明 |
|------|------|------|
| latestSeq | number | 会话中最新消息序号 |
| latestFocus | object | 会话最近一次聚焦快照（不受本次分页 messages 范围限制） |
| title | string | 会话最新标题（可能因首消息总结而变化） |
| messages | array | 消息列表 |
| hasMore | boolean | 当前翻页方向是否还有更多记录 |

**latestFocus 字段说明：**
| 字段 | 类型 | 说明 |
|------|------|------|
| seq | number | 最近一次聚焦写入所在的消息序号 |
| focus | string | 聚焦对象 JSON 字符串（与消息字段 `focus` 的编码格式一致） |

**Section 字段说明：**
| 字段 | 类型 | 说明 |
|------|------|------|
| subSeq | number | 子序号 |
| type | string | Section 类型：`reasoning`、`content`、`tool` |
| completed | boolean | 是否已闭合（完成）：`true` 表示 section 内容已完整（如 tool section 参数已接收完且工具已执行完成），`false` 表示 section 尚未完整（如还在流式生成中、参数未接收完或工具未执行完） |
| reasoning | string | 思考内容（仅 `type='reasoning'` 时有效） |
| content | string | 输出内容（仅 `type='content'` 时有效） |
| toolname | string | 工具名称（仅 `type='tool'` 时有效） |
| toolargs | string | 工具参数字符串（仅 `type='tool'` 时有效） |
| toolrsp | string | 工具最终结果快照（仅 `type='tool'` 时有效，不包含中间流式输出） |
| tool_execution_state | string | 工具执行状态（仅 `type='tool'` 时有效）：`wait`（等待执行）、`running`（执行中）、`error`（执行失败）、`completed`（执行完成）。对于交互式工具，`running` 状态会持续保持直到用户主动结束输入或工具自行完成 |

**Section 字段约束：**
- `reasoning` 和 `content` 必须一起出现
- `toolname`、`toolargs` 必须一起出现
- `toolrsp` 在工具执行完成时可选返回（作为最终结果快照）

**Error Response:**
```json
{
  "code": 1,
  "data": {
    "latestSeq": 62,
    "error": "SEQ_OUTDATED",
    "message": "前端消息序号落后，请先获取最新历史消息"
  }
}
```

**错误码说明：**
| 错误码 | 说明 | 触发场景 |
|--------|------|----------|
| SEQ_OUTDATED | 客户端序号落后 | 发送消息时 `afterSeq` 不等于服务器端该会话的最新消息序号，需同步历史消息后重试 |
| CONTEXT_BUSY | 上下文忙碌 | contextPath 级别唯一约束冲突，该上下文已有其他请求在处理 |

**流程说明：**

1. **仅获取历史（无 content）**：查询 messages 表和 sections 表，根据 `afterSeq` 和 `beforeSeq` 参数返回对应范围的消息
2. **发送消息（有 content）**：
   - 校验 `afterSeq` 必须等于 session.latestSeq，否则返回 SEQ_OUTDATED 错误
   - 尝试写入 messages 表（乐观锁 INSERT）
    - 若请求携带 `clientContext`：在调用模型时会先注入一条“环境信息 user 消息”，再拼接真实用户输入 user 消息（两者都参与 buildMessages）
    - 环境信息仅用于模型推理，不会持久化到 `usermsg`，也不会出现在前端消息展示中
   - 成功：启动 Handler 处理，返回 seq > `afterSeq` 的新消息（包含刚发送的消息）
   - 失败：返回 SEQ_OUTDATED 或 CONTEXT_BUSY 错误

详见 `message_state.md` 中的 API 流程图。

#### 获取消息流式补充内容（SSE）

```http
GET /sessions/{sessionId}/streaming
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| context_path | string | 是 | 上下文路径 |
| seq | number | 是 | Message 记录序号 |

**Headers:**
| Header | 类型 | 必填 | 说明 |
|--------|------|------|------|
| Last-Event-ID | string(number) | 是 | SSE 标准续传头，表示客户端“最后已消费的事件 ID”；服务端应返回 `id > Last-Event-ID` 的后续事件；仅在从头拉取时传 `-1` |

**协议变更（Breaking Change）：**
- 本接口不再接受 `chunk_index` 查询参数作为续传游标。
- 客户端必须在每次请求中携带 `Last-Event-ID`（取值由已消费进度决定，不是固定值）。

**设计原则（重要）：**
- 此接口仅承载 message/section 主流。
- tool 的中间输出不再通过此接口推送。
- tool section 的 `toolrsp` 仅在工具结束时作为最终结果快照写回（通常通过 `update` 事件体现）。

**Success Response (SSE Stream):**

```
# 1. 创建 reasoning section
event: create
id: 0
data: {"subSeq": 1, "type": "reasoning", "completed": false, "reasoning": ""}

# 2. reasoning 增量
event: append
id: 1
data: {"subSeq": 1, "reasoning": "让我思考一下..."}

# 3. reasoning 完成
event: update
id: 2
data: {"subSeq": 1, "completed": true}

# 4. 创建 tool section（仅参数与状态，不含工具输出流）
event: create
id: 3
data: {"subSeq": 2, "type": "tool", "completed": false, "toolname": "ssh_execute", "toolargs": "{\"command\":\"node calc.js\"}", "tool_execution_state": "wait"}

# 5. 工具进入运行态
event: update
id: 4
data: {"subSeq": 2, "tool_execution_state": "running"}

# 6. 工具完成：只回传最终快照（非中间流）
event: update
id: 5
data: {"subSeq": 2, "completed": true, "tool_execution_state": "completed", "toolrsp": "{\"exit_code\":0,\"stdout\":\"done\"}"}

# 7. content section
event: create
id: 6
data: {"subSeq": 3, "type": "content", "completed": false, "content": ""}

event: append
id: 7
data: {"subSeq": 3, "content": "已完成执行。"}

event: update
id: 8
data: {"subSeq": 3, "completed": true}

event: done
id: 9
data: {"stopReason": "stop|length|error"}
```

**SSE 事件类型说明：**

| 事件类型 | 类别 | 触发时机 | 数据格式 |
|----------|------|----------|----------|
| `create` | 消息相关 | 创建新的 section | `{"subSeq": number, "type": "reasoning\|content\|tool", "completed": boolean, ...}` |
| `append` | 消息相关 | 追加内容到 section | `{"subSeq": number, "reasoning?": string, "content?": string, "toolargs?": string}` |
| `update` | 消息相关 | 更新 section 状态 | `{"subSeq": number, "completed?": boolean, "toolrsp?": string, "tool_execution_state?": string}` |
| `title` | 非消息 | 首消息标题总结完成（仅主上下文第一条消息） | `{"title": string}` |
| `done` | 非消息 | 流式响应结束 | `{}` |
| `error` | 非消息 | 发生错误 | `{"error": string}` |

**说明：**
1. `tool_execution_state` 与 `completed` 独立。
2. `toolrsp` 只表示最终结果快照，不代表中间输出。
3. 工具执行中间输出请使用“工具独立交互流 SSE”。
4. 每个 SSE 事件必须携带 `id`，其值等于当前事件的 `chunkIndex`。
5. 客户端重连时使用 `Last-Event-ID`，服务端只回放更大的事件 ID，避免重复消费。
6. 请求若未携带 `Last-Event-ID` 或携带非法值（小于 `-1` / 非整数），服务端返回 400。

**Error Response:**
```json
{
  "code": 1,
  "message": "消息已完成"
}
```

**错误场景**：
| 场景 | 说明 |
|------|------|
| status=completed | 消息已完成，无流式内容 |
| status=generating 且 Handler 不存在 | Handler 已结束，无流式内容 |

---

#### 停止流式输出

```http
POST /sessions/{sessionId}/stop-streaming
```

**Request Body:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| context_path | string | 是 | 上下文路径 |
| seq | number | 是 | 消息序号 |

**Request Example:**
```json
{
  "context_path": "/",
  "seq": 3
}
```

**Success Response:**
```json
{
  "code": 0,
  "data": {
    "success": true,
    "message": "流式输出已停止"
  }
}
```

**Error Response (Handler 不存在或已完成):**
```json
{
  "code": 0,
  "data": {
    "success": false,
    "message": "Handler not found or already completed"
  }
}
```

**实现机制：**
1. 根据 `sessionId` + `context_path` + `seq` 定位到对应的流 Handler
2. 立即切断对模型的请求（如果还在等待模型响应）
3. 将缓冲区现有内容合并写入数据库：
   - 若最后一个 section 是 `streaming=true`，则将其更新为 `streaming=false`
   - 否则创建一个新的 section（`streaming=false`）存储缓冲区剩余内容
4. 向所有订阅者发送 `done` 事件
5. 释放上下文锁，允许后续消息发送
6. 延迟清理 Handler 实例（5秒后删除）

**注意：**
- 即使 Handler 不存在，接口返回的 `code` 仍为 0（业务成功），通过 `data.success` 标识实际结果
- 客户端在调用此接口后，应等待 SSE 连接的 `done` 事件确认流已结束
- 被中断的消息，其 `status` 会变为 `completed`，`lastStreamingChunkIndex` 指向最终 chunk

---

#### 获取工具独立交互流（SSE）

用于订阅指定工具调用的实时输出，独立于 `/sessions/{sessionId}/streaming`。

```http
GET /sessions/{sessionId}/tool-streaming
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| context_path | string | 是 | 上下文路径 |
| seq | number | 是 | 消息序号 |
| sub_seq | number | 是 | Tool Section 子序号 |

**Headers:**
| Header | 类型 | 必填 | 说明 |
|--------|------|------|------|
| Last-Event-ID | string(number) | 是 | SSE 标准续传头，表示客户端“最后已消费的工具流事件 ID”；服务端应返回 `id > Last-Event-ID` 的后续事件；仅在从头拉取时传 `-1` |

**协议变更（Breaking Change）：**
- 本接口不再接受 `event_index` 查询参数作为续传游标。
- 客户端必须在每次请求中携带 `Last-Event-ID`（取值由已消费进度决定，不是固定值）。

**定位规则：**
- 仅使用 `sub_seq` 定位目标 tool section。

**回放规则（Last-Event-ID）：**
- 服务端按 `Last-Event-ID` 精确回放未消费事件（即仅返回 `id > Last-Event-ID` 的事件）。
- 若无法精确回放（例如历史输出已被合并压缩），服务端先发送一个 `update` 事件，告知本次合并覆盖的原始事件区间。
- 在该 `update` 之后，工具输出事件统一使用 `append` 持续推送。
- resize 等控制原语生效后，服务端可发送 `control` 事件回执。

**持久化规则（重要）：**
- `tool-streaming` 中的运行期输出事件（`append`/`update`/`control`/`state`）不入数据库持久化，仅用于内存态流式传输与短期回放。
- 工具执行结束后，仅最终结果快照写入 message section 的 `toolrsp` 字段。

**Success Response (SSE Stream):**

```
event: start
id: 1
data: {"event_index": 1, "subSeq": 2, "toolname": "ssh_execute"}

event: update
id: 2
data: {"event_index": 2, "merge_start_index": 12, "merge_end_index": 35, "stream": "stdout", "chunk": "请输入数字:\n1 + 1 = 2\n"}

event: append
id: 3
data: {"event_index": 3, "stream": "stderr", "chunk": "[warning] ...\n"}

event: state
id: 4
data: {"event_index": 4, "tool_execution_state": "running"}

event: state
id: 5
data: {"event_index": 5, "tool_execution_state": "completed", "exit_code": 0}

event: control
id: 6
data: {"event_index": 6, "op": "resize", "cols": 132, "rows": 40, "source": "server_applied"}

event: done
id: 7
data: {"event_index": 7}
```

**事件类型说明：**

| 事件 | 说明 | 数据 |
|------|------|------|
| `start` | 工具流订阅建立成功 | `{"event_index": number, "subSeq": number, "toolname": string}` |
| `update` | 回放降级通知（历史已合并） | `{"event_index": number, "merge_start_index": number, "merge_end_index": number, "stream": "stdout\|stderr", "chunk": string}` |
| `append` | 工具实时输出分片（含回放后的后续输出） | `{"event_index": number, "stream": "stdout\|stderr", "chunk": string}` |
| `state` | 工具状态变化 | `{"event_index": number, "tool_execution_state": "wait\|running\|error\|completed", "exit_code?": number}` |
| `control` | 控制原语生效回执（如 resize） | `{"event_index": number, "op": "resize", "cols": number, "rows": number, "source": "server_applied"}` |
| `done` | 工具流结束 | `{"event_index": number}` |
| `error` | 流内错误 | `{"event_index": number, "error": string}` |
| `heartbeat` | 保活事件（可选） | `{}` |

**说明：**
- `event_index` 用于断线续传与去重。
- 每个 SSE 事件必须携带 `id`，其值等于 `event_index`。
- 当尚未消费任何工具流事件且需要从头拉取时，使用 `Last-Event-ID: -1`。
- 工具最终结果仍会回写到 message section 的 `toolrsp`。
- 当发生回放降级时，客户端应以 `update.merge_start_index` 到 `update.merge_end_index` 作为已合并消费区间。
- `append` 仅在此接口出现，不再出现在 message SSE 的 tool 输出中。
- 工具运行期流式输出不作为历史记录长期保存，工具执行结束后流实例可被清理。

**Error Response:**
```json
{
  "code": 1,
  "message": "TOOL_STREAM_NOT_FOUND"
}
```

**错误场景：**
| 场景 | 说明 |
|------|------|
| TOOL_STREAM_NOT_FOUND | 未找到对应工具流（工具未启动、已结束且无历史） |
| TOOL_STREAM_UNSUPPORTED | 当前工具不支持独立交互流 |

---

#### 发送工具交互输入

用于给正在执行中的交互式工具发送动态输入（stdin），输入通道独立于 message 机制。

```http
POST /sessions/{sessionId}/tool-input
```

**Request Body:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| contextPath | string | 是 | 上下文路径 |
| seq | number | 是 | 消息序号 |
| subSeq | number | 是 | Tool Section 子序号 |
| input | string \| object | 是 | 输入内容或控制原语 |

**输入原语（ssh_execute）：**
- 文本输入：`input` 为 string，原样写入 stdin。
- resize 控制：`input` 为 object，结构如下：

```json
{
  "op": "resize",
  "cols": 132,
  "rows": 40
}
```

**resize 约束：**
- `cols`、`rows` 必须为正整数。
- 服务端应同步更新 PTY 与 xterm-headless 的尺寸。

**Request Example:**
```json
{
  "contextPath": "/",
  "seq": 5,
  "subSeq": 2,
  "input": "2 + 3 * 4\n"
}
```

**Request Example（resize 控制）:**
```json
{
  "contextPath": "/",
  "seq": 5,
  "subSeq": 2,
  "input": {
    "op": "resize",
    "cols": 132,
    "rows": 40
  }
}
```

**Success Response:**
```json
{
  "code": 0,
  "data": {
    "accepted": true
  }
}
```

**Error Response:**
```json
{
  "code": 1,
  "message": "TOOL_INPUT_UNSUPPORTED"
}
```

**错误场景：**
| 场景 | 说明 |
|------|------|
| TOOL_INPUT_HANDLER_NOT_FOUND | 对应工具执行实例不存在 |
| TOOL_INPUT_UNSUPPORTED | 工具不支持动态输入 |
| TOOL_INPUT_INVALID_PRIMITIVE | 输入原语格式无效 |
| TOOL_INPUT_INVALID_RESIZE | resize 参数非法 |

**实现机制：**
1. 根据 `sessionId + contextPath + seq` 定位会话 Handler。
2. 根据 `subSeq` 定位到目标工具执行控制器。
3. 解析 `input`：string 作为文本输入，object 作为控制原语（当前支持 `op=resize`）。
4. 文本输入写入 stdin；resize 控制同时更新 PTY 与 xterm-headless 尺寸。
5. 输入原语与运行期交互状态不入数据库持久化。
6. 输出经 `/sessions/{sessionId}/tool-streaming` 推送；完成后仅最终快照写入 section `toolrsp`。

#### 获取会话访问映射列表

```http
GET /sessions/{sessionId}/access-mappings
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "environmentId": "ssh_env_001",
    "mappings": [
      {
        "id": "map_001",
        "name": "api-server",
        "subdomain": "api-server.abc123.higooffice.ai",
        "targetPort": 3000,
        "status": "active",
        "isShared": false,
        "createdAt": "2024-03-15T10:00:00Z"
      }
    ]
  }
}
```

#### 创建会话访问映射

```http
POST /sessions/{sessionId}/access-mappings
```

**Request Body:**
```json
{
  "name": "web-server",
  "targetPort": 3000
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "map_001",
    "name": "web-server",
    "subdomain": "web-server.abc123.higooffice.ai",
    "targetPort": 3000,
    "status": "active",
    "isShared": false,
    "createdAt": "2024-03-15T10:00:00Z"
  }
}
```

#### 切换会话访问映射分享状态

```http
PUT /sessions/{sessionId}/access-mappings/{mappingId}/share
```

**Request Body:**
```json
{
  "isShared": true
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "map_001",
    "subdomain": "web-server.abc123.higooffice.ai",
    "isShared": true,
    "shareUrl": "https://web-server.abc123.higooffice.ai"
  }
}
```

#### 删除会话访问映射

```http
DELETE /sessions/{sessionId}/access-mappings/{mappingId}
```

**Response:** `204 No Content`

#### 获取会话文件列表

```http
GET /sessions/{sessionId}/files?path={relativePath}&limit={limit}&offset={offset}
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| path | string | 否 | 相对路径，默认为空（会话根目录） |
| limit | number | 否 | 返回数量限制，默认100 |
| offset | number | 否 | 分页偏移量，默认0 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "path": "src",
    "total": 25,
    "items": [
      {
        "name": "components",
        "type": "directory",
        "modifiedAt": "2024-03-15T10:30:00Z",
        "path": "src/components"
      },
      {
        "name": "main.js",
        "type": "file",
        "size": 2048,
        "modifiedAt": "2024-03-15T09:20:00Z",
        "path": "src/main.js"
      }
    ]
  }
}
```

#### 读取会话文件内容

```http
GET /sessions/{sessionId}/files/content?path={relativePath}
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| path | string | 是 | 文件相对路径 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "name": "main.js",
    "path": "src/main.js",
    "content": "console.log('Hello World');",
    "size": 27,
    "modifiedAt": "2024-03-15T09:20:00Z"
  }
}
```

#### 保存会话文件内容

```http
PUT /sessions/{sessionId}/files/content
```

**Request Body:**
```json
{
  "path": "src/main.js",
  "content": "console.log('Updated');"
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "name": "main.js",
    "path": "src/main.js",
    "size": 25,
    "modifiedAt": "2024-03-15T11:00:00Z"
  }
}
```

#### 上传文件到会话目录

```http
POST /sessions/{sessionId}/files/upload
```

**Request Body (multipart/form-data):**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | 文件内容 |
| path | string | 否 | 目标目录相对路径 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "name": "document.pdf",
    "type": "file",
    "path": "docs/document.pdf",
    "size": 1024567,
    "modifiedAt": "2024-03-15T11:00:00Z"
  }
}
```

#### 上传会话附件

```http
POST /sessions/{sessionId}/attachments
```

**Request Body (multipart/form-data):**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | 文件内容 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "att_001",
    "sessionId": "sess_001",
    "filename": "document.pdf",
    "size": 1024567,
    "mimeType": "application/pdf",
    "url": "https://cdn.higooffice.com/attachments/att_001.pdf",
    "createdAt": "2024-03-15T10:00:00Z"
  }
}
```

#### 获取会话附件列表

```http
GET /sessions/{sessionId}/attachments
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "attachments": [
      {
        "id": "att_001",
        "sessionId": "sess_001",
        "filename": "document.pdf",
        "size": 1024567,
        "mimeType": "application/pdf",
        "url": "https://cdn.higooffice.com/attachments/att_001.pdf",
        "createdAt": "2024-03-15T10:00:00Z"
      }
    ]
  }
}
```

#### 删除会话附件

```http
DELETE /sessions/{sessionId}/attachments/{attachmentId}
```

**Response:** `204 No Content`

#### 获取会话 Skill 列表

```http
GET /sessions/{sessionId}/skills
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "skills": [
      {
        "id": "skill_001",
        "name": "代码审查",
        "description": "自动审查代码质量，提供优化建议",
        "version": "1.0.0",
        "isEnabled": true,
        "isGlobal": true
      },
      {
        "id": "skill_003",
        "name": "自定义工具",
        "description": "会话中上传的自定义 Skill",
        "version": "0.1.0",
        "isEnabled": true,
        "isGlobal": false
      }
    ]
  }
}
```

#### 更新会话 Skill 启用状态

```http
PUT /sessions/{sessionId}/skills/{skillId}/enable
```

**Request Body:**
```json
{
  "isEnabled": true
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "skill_001",
    "isEnabled": true
  }
}
```

#### 会话内上传 Skill

```http
POST /sessions/{sessionId}/skills/upload
```

**Request Body (multipart/form-data):**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | Skill 包文件 |
| name | string | 否 | 自定义名称 |
| description | string | 否 | Skill 描述 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "skill_003",
    "name": "文档生成",
    "description": "根据代码自动生成 API 文档",
    "version": "1.0.0",
    "isEnabled": true,
    "isGlobal": false
  }
}
```

#### 获取会话终端列表

```http
GET /sessions/{sessionId}/terminals
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessionId": "sess_001",
    "terminals": [
      {
        "id": "term_001",
        "name": "终端 #1",
        "status": "running",
        "createdAt": "2024-03-15T10:30:00Z",
        "commandCount": 15
      }
    ]
  }
}
```

#### 获取终端输出

```http
GET /sessions/{sessionId}/terminals/{terminalId}/output
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| lines | number | 否 | 返回最后N行，默认100，最大1000 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "terminalId": "term_001",
    "status": "running",
    "output": "total 32\ndrwxr-xr-x  5 user group  160 Mar 15 10:00 .\n...",
    "lineCount": 50
  }
}
```

#### 关闭会话终端

```http
DELETE /sessions/{sessionId}/terminals/{terminalId}
```

**Response:** `204 No Content`

---

### 2.2 网络环境管理

#### 获取网络环境列表

```http
GET /network-environments
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "environments": [
      {
        "id": "net-1",
        "name": "开发VPC",
        "type": "vpc",
        "description": "开发环境私有网络"
      }
    ]
  }
}
```

---

### 2.3 SSH环境管理

#### 获取SSH环境列表

```http
GET /ssh-environments
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "environments": [
      {
        "id": "ssh_env_001",
        "name": "开发服务器",
        "networkEnvironmentId": "net-1",
        "host": "192.168.1.100",
        "port": 22,
        "username": "developer",
        "authType": "key",
        "status": "connected",
        "createdAt": "2024-03-01T09:00:00Z",
        "updatedAt": "2024-03-15T10:00:00Z"
      }
    ]
  }
}
```

#### 创建SSH环境

```http
POST /ssh-environments
```

**Request Body:**
```json
{
  "name": "测试服务器",
  "networkEnvironmentId": "net-2",
  "host": "192.168.1.101",
  "port": 22,
  "username": "test",
  "authType": "key",
  "authValue": "-----BEGIN OPENSSH PRIVATE KEY-----\n..."
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "ssh_env_002",
    "name": "测试服务器",
    "networkEnvironmentId": "net-2",
    "host": "192.168.1.101",
    "port": 22,
    "username": "test",
    "authType": "key",
    "status": "disconnected",
    "createdAt": "2024-03-15T10:00:00Z",
    "updatedAt": "2024-03-15T10:00:00Z"
  }
}
```

#### 更新SSH环境

```http
PUT /ssh-environments/{envId}
```

**Response:** `204 No Content`

#### 删除SSH环境

```http
DELETE /ssh-environments/{envId}
```

**Response:** `204 No Content`

#### 检查SSH环境健康状态

```http
GET /ssh-environments/{envId}/health
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "ssh_env_001",
    "status": "healthy",
    "latency": 25,
    "lastCheck": "2024-03-15T10:00:00Z",
    "issues": []
  }
}
```

**状态说明：**
- `healthy`：连接正常
- `degraded`：连接存在延迟或其他问题
- `unhealthy`：连接异常
- `disconnected`：未连接（连接不存在或已断开）
- `unknown`：未检测

#### 手动连接SSH环境

用于界面手动触发建立SSH连接（当环境处于断开状态时）。

```http
POST /ssh-environments/{envId}/connect
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "ssh_env_001",
    "status": "CONNECTED",
    "message": "SSH连接已建立"
  }
}
```

**错误响应：**
- `401`：SSH认证失败（数据库中配置的密码/私钥无效）
- `404`：SSH环境不存在
- `409`：连接已存在

#### 断开SSH环境连接

用于界面手动触发断开SSH连接（当环境处于连接状态时）。

```http
POST /ssh-environments/{envId}/disconnect
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "ssh_env_001",
    "status": "DISCONNECTED",
    "message": "SSH连接已断开"
  }
}
```

**错误响应：**
- `404`：SSH环境不存在
- `409`：连接不存在或已断开

#### 强制重启SSH环境

```http
POST /ssh-environments/{envId}/restart
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "ssh_env_001",
    "status": "restarting",
    "message": "SSH环境正在重启中"
  }
}
```

#### 获取SSH环境关联的会话

```http
GET /ssh-environments/{envId}/sessions
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "sessions": [
      {
        "id": "sess_001",
        "title": "后端开发会话",
        "workDirectory": "/home/developer/projects/backend",
        "createdAt": "2024-03-15T09:00:00Z",
        "updatedAt": "2024-03-15T10:30:00Z"
      }
    ]
  }
}
```

#### 获取SSH环境访问映射列表

```http
GET /ssh-environments/{envId}/access-mappings
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "environmentId": "ssh_env_001",
    "mappings": [
      {
        "id": "map_001",
        "sshEnvironmentId": "ssh_env_001",
        "label": "files",
        "envHash": "a1b2c3d4e5",
        "domain": "files.a1b2c3d4e5.higooffice.ai",
        "url": "https://files.a1b2c3d4e5.higooffice.ai",
        "targetPort": 8080,
        "status": "active",
        "createdAt": "2024-03-15T09:00:00Z"
      }
    ]
  }
}
```

#### 创建SSH环境访问映射

```http
POST /ssh-environments/{envId}/access-mappings
```

**Request Body:**
```json
{
  "label": "files",
  "targetPort": 8080
}
```

**字段说明：**

1. `label` 可选；不传时由服务端自动生成。
2. `targetPort` 必填，范围 1-65535。

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "map_001",
    "sshEnvironmentId": "ssh_env_001",
    "label": "files",
    "envHash": "a1b2c3d4e5",
    "domain": "files.a1b2c3d4e5.higooffice.ai",
    "url": "https://files.a1b2c3d4e5.higooffice.ai",
    "targetPort": 8080,
    "status": "active",
    "createdAt": "2024-03-15T10:00:00Z"
  }
}
```

#### 删除SSH环境访问映射

```http
DELETE /ssh-environments/{envId}/access-mappings/{mappingId}
```

**Response:** `204 No Content`

#### 批量探测并刷新访问映射健康状态

```http
POST /ssh-environments/{envId}/access-mappings/health-check
```

说明：

1. 对该 SSH 环境下全部映射执行可用性探测。
2. 探测成功回写 `status=active`，探测失败回写 `status=error`。
3. 返回刷新后的映射列表。

**Response:**
```json
{
  "code": 0,
  "data": {
    "environmentId": "ssh_env_001",
    "mappings": [
      {
        "id": "map_001",
        "sshEnvironmentId": "ssh_env_001",
        "label": "files",
        "envHash": "a1b2c3d4e5",
        "domain": "files.a1b2c3d4e5.higooffice.ai",
        "url": "https://files.a1b2c3d4e5.higooffice.ai",
        "targetPort": 8080,
        "status": "active",
        "createdAt": "2024-03-15T09:00:00Z"
      },
      {
        "id": "map_002",
        "sshEnvironmentId": "ssh_env_001",
        "label": "admin",
        "envHash": "a1b2c3d4e5",
        "domain": "admin.a1b2c3d4e5.higooffice.ai",
        "url": "https://admin.a1b2c3d4e5.higooffice.ai",
        "targetPort": 9090,
        "status": "error",
        "createdAt": "2024-03-15T09:10:00Z"
      }
    ]
  }
}
```

#### 探测并刷新单个访问映射健康状态

```http
POST /ssh-environments/{envId}/access-mappings/{mappingId}/health-check
```

说明：

1. 仅探测指定映射。
2. 探测成功回写 `status=active`，探测失败回写 `status=error`。

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "map_001",
    "sshEnvironmentId": "ssh_env_001",
    "label": "files",
    "envHash": "a1b2c3d4e5",
    "domain": "files.a1b2c3d4e5.higooffice.ai",
    "url": "https://files.a1b2c3d4e5.higooffice.ai",
    "targetPort": 8080,
    "status": "active",
    "createdAt": "2024-03-15T09:00:00Z"
  }
}
```

#### 映射域名访问网关（Cookie认证 + owner鉴权）

```http
ANY https://{label}.{envHash}.higooffice.ai/{*path}
```

**鉴权流程：**

1. 根据 Host 解析 `label + envHash`。
2. 查找有效映射并定位所属 SSH 环境。
3. 按前端同源 Cookie 认证获取当前用户。
4. 校验当前用户是否为 SSH 环境 owner。
5. 通过 SSH 通道反向代理到 `127.0.0.1:{targetPort}`。

**状态码：**

1. `401`：未登录或 Cookie 无效。
2. `404`：映射不存在或无权限。
3. `502`：目标端口服务不可达。

**状态自动回写：**

1. 网关代理成功后，映射状态自动更新为 `active`。
2. 网关代理失败后，映射状态自动更新为 `error`。

#### 兼容说明（旧分享能力）

以下接口已废弃，不再建议使用：

1. `PUT /ssh-environments/{envId}/access-mappings/{mappingId}/share`
2. `isShared` 字段

废弃原因：映射域名必须统一走 Cookie 认证与 owner 鉴权，不再支持匿名分享访问。

#### 预览SSH环境文件

用于通过 SSH 协议读取目标文件内容，支持整体读取、流式读取和按范围读取。

```http
GET /ssh-environments/{envId}/files/{path}
```

**路径说明：**
- `{envId}`: SSH 环境 ID
- `{path}`: 目标文件路径（支持多级目录）
- 路径中的特殊字符必须进行 URL 编码
- 不允许通过路径穿越访问目录外文件（如 `../`）

**读取模式控制：**

| 控制方式 | 说明 | 优先级 |
|------|------|------|
| `Range` 请求头 | 按字节范围读取（部分读取） | 最高 |
| `Accept: text/event-stream` | 流式读取（适合日志/持续输出） | 中 |
| 普通 GET 请求 | 一次性整体读取 | 低 |
| 未指定特殊请求头 | 服务端自动选择最合适的返回方式 | 最低 |

**Request Headers：**

| Header | 必填 | 说明 |
|------|------|------|
| Authorization | 是 | `Bearer {access_token}` |
| Range | 否 | 例如：`bytes=0-65535` |
| Accept | 否 | `text/event-stream` 表示请求流式输出；未指定时按普通文件响应返回 |

**成功响应（文本整体读取示例）：**
```http
HTTP/1.1 200 OK
Content-Type: text/plain; charset=utf-8
Accept-Ranges: bytes

<file-content>
```

**成功响应（部分读取示例）：**
```http
HTTP/1.1 206 Partial Content
Content-Type: text/plain; charset=utf-8
Content-Range: bytes 0-65535/248320
Accept-Ranges: bytes

<partial-content>
```

**成功响应（下载示例）：**
```http
HTTP/1.1 200 OK
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="example.log"

<binary-content>
```

**补充说明：**
- 是否返回附件下载形式由服务端根据文件类型和响应策略决定，客户端通过普通 GET 或 `Accept` 头表达预期即可
- 当提供 `Range` 时，服务端优先返回部分内容；未提供 `Range` 时默认返回完整内容或由服务端降级为更安全的预览方式

**状态码与错误说明：**

| 状态码 | 错误码 | 说明 |
|------|------|------|
| 200 | - | 读取成功（整体读取） |
| 206 | - | 读取成功（部分读取） |
| 401 | UNAUTHORIZED | Token 无效或缺失 |
| 403 | SSH_FORBIDDEN | 无权访问该 SSH 环境或文件 |
| 404 | SSH_FILE_NOT_FOUND | SSH 环境或目标文件不存在 |
| 413 | SSH_FILE_TOO_LARGE | 请求内容过大，超过预览限制 |
| 415 | SSH_FILE_UNSUPPORTED | 文件类型不支持预览 |
| 416 | SSH_INVALID_RANGE | Range 不合法 |
| 504 | SSH_READ_TIMEOUT | 通过 SSH 读取超时 |

**错误响应示例：**
```json
{
  "code": 40301,
  "message": "SSH_FORBIDDEN",
  "data": {
    "envId": "ssh_env_001",
    "path": "/etc/passwd"
  }
}
```

#### 下载SSH环境文件（流式）

用于下载 SSH 环境中的目标文件，服务端通过流式传输返回文件内容，适合大文件下载场景。

```http
GET /ssh-environments/{envId}/download/{path}
```

**路径说明：**
- `{envId}`: SSH 环境 ID
- `{path}`: 目标文件路径（支持多级目录）
- 建议将绝对路径编码后传入，例如 `/home/dev/a.bin` 编码为 `%2Fhome/dev/a.bin`
- 请求 `download/home/dev/a.bin`（缺少前导 `/`）时，服务端会自动兼容为 `/home/dev/a.bin` 再尝试一次

**Request Headers：**

| Header | 必填 | 说明 |
|------|------|------|
| Authorization | 否 | `Bearer {access_token}`（前端 API 请求模式） |
| Cookie | 否 | `access_token=...`（浏览器原生下载模式） |
| Range | 否 | 例如：`bytes=0-1048575`，用于断点续传/分段下载 |

**认证说明：**
- 二选一即可：`Authorization: Bearer` 或 `Cookie(access_token)`。
- 浏览器原生下载（`<a href>` 触发）通常无法附加 `Authorization` 头，应使用同站点 Cookie 认证。

**成功响应（完整下载示例）：**
```http
HTTP/1.1 200 OK
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="test-100mb.bin"
Accept-Ranges: bytes
Content-Length: 104857600

<binary-stream>
```

**成功响应（分段下载示例）：**
```http
HTTP/1.1 206 Partial Content
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="test-100mb.bin"
Accept-Ranges: bytes
Content-Range: bytes 0-1048575/104857600
Content-Length: 1048576

<binary-stream-partial>
```

**状态码与错误说明：**

| 状态码 | 错误码 | 说明 |
|------|------|------|
| 200 | - | 下载成功（完整内容） |
| 206 | - | 下载成功（部分内容） |
| 400 | BAD_REQUEST | 参数错误（如路径非法或目标是目录） |
| 401 | UNAUTHORIZED | Token 无效或缺失 |
| 403 | SSH_FORBIDDEN | 无权访问该 SSH 环境或文件 |
| 404 | SSH_FILE_NOT_FOUND | SSH 环境或目标文件不存在 |
| 416 | REQUESTED_RANGE_NOT_SATISFIABLE | Range 不合法 |

**错误响应示例：**
```json
{
  "code": 40100,
  "message": "Unauthorized"
}
```

#### 上传文件到SSH环境

用于将本地一个或多个文件上传到指定 SSH 环境路径，支持按钮选择与拖拽上传场景。

```http
POST /ssh-environments/{envId}/upload
Content-Type: multipart/form-data
```

**路径说明：**
- `{envId}`: SSH 环境 ID

**Request Headers：**

| Header | 必填 | 说明 |
|------|------|------|
| Authorization | 是 | `Bearer {access_token}` |
| Content-Type | 是 | `multipart/form-data` |

**Form Data 参数：**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| files | file[] | 是 | 要上传的文件列表；通过重复字段名 `files` 传多个文件 |
| path | string | 是 | 目标目录路径，例如 `/home/developer/uploads` |
| overwrite | boolean | 否 | 是否覆盖同名文件，默认 `false` |

**字段顺序要求：**
- `path` 必须在 `files` 字段之前传递。
- 当前实现采用纯流式直传，不会在后端缓存文件等待后续字段。
- 如果请求中先到达 `files`、后到达 `path`，服务端返回 `400`，错误消息为 `SSH_UPLOAD_PATH_REQUIRED_FIRST`。

**请求示例（curl，多文件）：**
```bash
curl -X POST "https://api.higooffice.ai/v1/ssh-environments/ssh_env_001/upload" \
  -H "Authorization: Bearer <access_token>" \
  -F "files=@./README.md" \
  -F "files=@./design.pdf" \
  -F "path=/home/developer/uploads" \
  -F "overwrite=false"
```

**进度说明（单接口方案）：**
- 不新增额外进度接口。
- 前端上传进度使用浏览器请求上传进度事件（例如 XHR `upload.onprogress`）展示。
- 服务端远端写入阶段仅提供粗粒度状态：请求未返回时视为“处理中”，返回后视为“完成”。
- 如果某个文件失败，在同一响应中返回分文件结果。

**成功响应：**
```json
{
  "code": 0,
  "data": {
    "envId": "ssh_env_001",
    "path": "/home/developer/uploads",
    "summary": {
      "total": 2,
      "succeeded": 2,
      "failed": 0,
      "uploadedAt": "2026-04-03T12:00:00Z"
    },
    "files": [
      {
        "name": "README.md",
        "path": "/home/developer/uploads/README.md",
        "size": 3276,
        "contentType": "text/markdown",
        "status": "success"
      },
      {
        "name": "design.pdf",
        "path": "/home/developer/uploads/design.pdf",
        "size": 1024567,
        "contentType": "application/pdf",
        "status": "success"
      }
    ]
  }
}
```

**部分成功响应（示例）：**
```json
{
  "code": 0,
  "data": {
    "envId": "ssh_env_001",
    "path": "/home/developer/uploads",
    "summary": {
      "total": 2,
      "succeeded": 1,
      "failed": 1,
      "uploadedAt": "2026-04-03T12:00:00Z"
    },
    "files": [
      {
        "name": "README.md",
        "path": "/home/developer/uploads/README.md",
        "size": 3276,
        "contentType": "text/markdown",
        "status": "success"
      },
      {
        "name": "design.pdf",
        "path": "/home/developer/uploads/design.pdf",
        "size": 1024567,
        "contentType": "application/pdf",
        "status": "failed",
        "error": "SSH_FILE_EXISTS"
      }
    ]
  }
}
```

**状态码与错误说明：**

| 状态码 | 错误码 | 说明 |
|------|------|------|
| 200 | - | 请求处理完成（可能全成功或部分失败，详见 `data.files[].status`） |
| 400 | SSH_UPLOAD_BAD_REQUEST | 参数错误（缺少文件、路径为空、布尔参数非法） |
| 400 | SSH_UPLOAD_PATH_REQUIRED_FIRST | multipart 字段顺序错误，`path` 必须先于 `files` |
| 401 | UNAUTHORIZED | Token 无效或缺失 |
| 403 | SSH_FORBIDDEN | 无权访问该 SSH 环境或目标路径 |
| 404 | SSH_ENV_NOT_FOUND | SSH 环境不存在 |
| 413 | SSH_UPLOAD_TOO_LARGE | 上传文件超过服务端大小限制 |
| 422 | SSH_INVALID_PATH | 目标路径非法（如路径穿越） |
| 504 | SSH_UPLOAD_TIMEOUT | SSH 上传超时 |

**错误响应示例（请求级失败）：**
```json
{
  "code": 42201,
  "message": "SSH_INVALID_PATH",
  "data": {
    "envId": "ssh_env_001",
    "path": "../../etc"
  }
}
```

---

### 2.4 设置管理

#### 获取设置

```http
GET /settings
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "general": {
      "language": "zh-CN",
      "theme": "light",
      "autoSave": true,
      "notifications": true
    },
    "model": {
      "defaultModel": "gpt-4",
      "temperature": 0.7,
      "maxTokens": 2048,
      "streaming": true
    },
    "security": {
      "sshKeyAuth": true,
      "autoLock": false,
      "lockTimeout": 15
    }
  }
}
```

#### 更新设置

```http
PUT /settings
```

**Request Body:**
```json
{
  "general": {
    "language": "en-US",
    "theme": "dark"
  },
  "model": {
    "temperature": 0.5
  }
}
```

**Response:** `204 No Content`

#### 获取用户全局提示词设置

```http
GET /settings/user-global-prompt
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。",
    "isConfigured": true,
    "updatedAt": "2026-04-16T17:30:00Z"
  }
}
```

#### 更新用户全局提示词设置

```http
PUT /settings/user-global-prompt
```

**Request Body:**
```json
{
  "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。"
}
```

**字段说明：**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| content | string | 是 | 用户级全局提示词全文，建议不超过 8000 字符 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。",
    "isConfigured": true,
    "updatedAt": "2026-04-16T17:30:00Z"
  }
}
```

#### 清空用户全局提示词设置

```http
DELETE /settings/user-global-prompt
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "cleared": true
  }
}
```

**行为说明：**
- 清空后，后续所有对话的上下文构造都不再注入该用户级提示词
- 该操作应幂等；即使原本未配置，也返回成功

---

### 2.5 Skill 管理

#### 获取 Skill 列表

```http
GET /skills
```

**Query Parameters:**
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| search | string | 否 | 搜索关键词（名称或描述） |
| page | number | 否 | 页码，默认1 |
| pageSize | number | 否 | 每页数量，默认10 |
| isAutoEnabled | boolean | 否 | 仅查询自动启用的Skill |
| ids | string | 否 | Skill ID白名单，逗号分隔（如：skill_001,skill_002） |

**说明：**
- `isAutoEnabled=true`：仅返回自动启用的Skill
- `ids` 参数用于白名单过滤，配合 `isAutoEnabled` 使用可实现典型查询场景：
  - 查询所有自动启用的Skill ID列表
  - 将ID放入白名单进行后续操作
  - 用户关闭自动启用过滤时废弃白名单

**自动启用限制：** 最多允许20个Skill设置为自动启用

**Response:**
```json
{
  "code": 0,
  "data": {
    "total": 25,
    "page": 1,
    "pageSize": 10,
    "autoEnabledCount": 15,
    "skills": [
      {
        "id": "skill_001",
        "name": "代码审查",
        "description": "自动审查代码质量，提供优化建议",
        "version": "1.0.0",
        "isAutoEnabled": true,
        "fileSize": 1024000,
        "createdAt": "2024-03-15T10:00:00Z",
        "updatedAt": "2024-03-15T10:00:00Z"
      }
    ]
  }
}
```

#### 上传 Skill

```http
POST /skills/upload
```

**Request Body (multipart/form-data):**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | Skill 包文件 |
| name | string | 否 | 自定义名称 |
| description | string | 否 | Skill 描述 |

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "skill_002",
    "name": "文档生成",
    "description": "根据代码自动生成 API 文档",
    "version": "1.0.0",
    "isAutoEnabled": false,
    "fileSize": 2048000,
    "createdAt": "2024-03-15T10:00:00Z",
    "updatedAt": "2024-03-15T10:00:00Z"
  }
}
```

#### 更新 Skill 自动启用状态

```http
PUT /skills/{skillId}/auto-enable
```

**Request Body:**
```json
{
  "isAutoEnabled": true
}
```

**Response:**
```json
{
  "code": 0,
  "data": {
    "id": "skill_001",
    "isAutoEnabled": true
  }
}
```

#### 删除 Skill

```http
DELETE /skills/{skillId}
```

**Response:** `204 No Content`

---

## 三、错误响应

### 标准错误格式

```json
{
  "code": 10001,
  "message": "错误描述信息"
}
```

### 错误码对照表

| 错误码 | HTTP状态码 | 说明 |
|--------|------------|------|
| 0 | 200 | 成功 |
| 40000 | 400 | 请求参数错误 |
| 40001 | 400 | 会话数量已达上限 |
| 40002 | 400 | 收藏数量已达上限 |
| 40100 | 401 | 未授权 |
| 40300 | 403 | 禁止访问 |
| 40400 | 404 | 资源不存在 |
| 40900 | 409 | 资源冲突 |
| 42200 | 422 | 请求格式错误 |
| 42900 | 429 | 请求过于频繁 |
| 50000 | 500 | 服务器内部错误 |
| 50001 | 500 | AI服务暂时不可用 |
| 50002 | 500 | SSH连接失败 |

---

## 四、消息同步机制

### 核心规则

1. **消息序号格式**
   - 消息序号：数字，如 `1`, `2`, `3`
   - Section 子序号：数字，如 `1`, `2`, `3`

2. **序号统一偏序约束（重要）**
   - 单个 session 内，所有 contextPath 的消息序号是**统一递增**的，不会因 contextPath 不同而重置
   - 示例：`contextPath="/"` 的消息序号为 `1, 3`，`contextPath="/sub-agent"` 的消息序号为 `2, 4`
   - 客户端的 `afterSeq` 是 session 级别的，不需要按 contextPath 分别记录

3. **消息结构**
   - 用户消息：`role=user`，包含 `content` 字段，无 `sections`
   - 助手消息：`role=assistant`，包含 `sections` 数组，每个 section 是一个可呈现片段

4. **客户端同步逻辑**
   - **首次加载**：不传 `beforeSeq`，传 `afterSeq` 为当前已知最新序号，获取最新消息
   - **向上翻页**：传 `beforeSeq` 为当前加载消息中最小 seq，`afterSeq` 不变，获取更早消息
   - **发送消息**：必须传 `afterSeq` 且等于服务器 latestSeq，返回 seq > `afterSeq` 的新消息
   - 收到响应后更新本地 `latestSeq`

5. **上下文路径 (contextPath)**
   - 每条消息都属于一个上下文，通过 `contextPath` 标识
   - 主上下文路径为 `/`
   - 子代理/子任务使用独立上下文，如 `/sub-agent-001`

6. **latestSeq 更新机制**
   - 响应中的 `latestSeq` 为 session 内最后一个完整消息的序号
   - **忽略 contextPath 过滤条件**，客户端可获取全局最新进度
   - 客户端应在收到响应后更新本地已同步的最新序号

### 消息展示规则

1. 按 `seq` 数值升序排列
2. 助手消息的 `sections` 数组按 `subSeq` 排序后依次展示
3. `streaming=true` 的 section 表示 Handler 还在处理，可通过流式补充 API 获取实时内容
4. `streaming=false` 的 section 表示该片段已完成

### 分割点机制

Handler 处理流式响应时，根据分割点写入 sections 表：

| 分割点类型 | 说明 | streaming 值 |
|------------|------|--------------|
| reasoning + content 完整组合 | 思考内容与输出内容组合完成 | true |
| toolcall 完整组合 | 工具调用参数与状态组合完成（中间输出走独立工具流） | true |
| done（最终分割点） | 大模型流式响应结束 | false |

**分割点判断逻辑**：
- 遇到分割点时，将缓冲区内容组合完成后写入 sections 表
- 非 done 分割点：`streaming=true`，Handler 继续处理
- done 分割点：`streaming=false`，Handler 处理完成
- message 的 `status` 和 `lastStreamingChunkIndex` 由 sections 计算，无需额外更新 messages 表

详见 `message_state.md` 中的 API 流程图。
