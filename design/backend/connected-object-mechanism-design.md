# 连接对象机制与统一 Embed 模式设计（重构版）

## 1. 结论与强约束

本版设计为硬切换方案，直接满足以下约束：

1. 彻底移除老的 embed session 机制，不再保留兼容桥接。
2. 对话页面统一为一套页面，通过 URL 查询参数 embed 识别嵌入模式。
3. 提供独立 Embed SDK（JS + postMessage 协议 + d.ts），由外部容器直接引用。

明确禁止：

1. 不再新增或复用 embedded_session_xxx 专有实体。
2. 不再使用 externalSessionKey 驱动旧 embed session upsert 语义。
3. 不再保留旧命令别名（如 HIGO_SESSION_UPSERT）。

## 2. 统一页面模式

### 2.1 页面入口

统一入口：

1. /home/session

模式识别规则：

1. URL 含 embed=1 或 embed=true 时，进入 embed 模式。
2. 未携带 embed 参数时，进入普通模式。

示例：

1. 普通模式：/home/session
2. Embed 模式：/home/session?embed=1

### 2.2 Embed 模式页面行为

Embed 模式下页面行为与普通模式共享同一业务内核，仅做壳层约束：

1. 隐藏主站导航与非必要装饰层。
2. 禁止跳转到非 embed 允许路由。
3. 输出 postMessage 事件给宿主容器。
4. 输入命令仅通过 SDK 入口注入，避免直接依赖站内全局对象。

### 2.3 会话与身份

1. 会话仍是系统主会话实体，不再区分 embed session 表。
2. 用户身份仍使用统一登录态（Cookie/JWT），Embed 仅改变 UI 壳层与消息通道。
3. 未登录时通过 SDK 事件通知宿主触发登录流程。

## 3. 连接对象机制（唯一外部对象承接机制）

### 3.1 核心模型

1. connected_objects：对象主记录。
2. connected_object_tool_bindings：对象工具绑定。
3. connected_object_tool_call_results：调用结果与状态闭环。

状态：

1. online
2. stale
3. offline_pending_cleanup

幂等约束：

1. uk_user_object_key(user_id, object_type, object_idempotency_key)

### 3.2 生命周期

1. upsert：注册或复用对象。
2. register tool：为对象注册可调用工具。
3. heartbeat：持续保活对象状态。
4. tool-call：发起对象工具调用。
5. call-result：回传工具执行结果。
6. unregister：对象下线与解绑。

## 4. 模型工具暴露策略

只向模型暴露稳定网关工具，不直接注入对象真实工具列表：

1. connected_object_find
2. connected_object_tool_guide
3. connected_object_tool_call

调用链：

1. 先 find 找对象。
2. 再 guide 查工具参数。
3. 最后 tool_call 执行。

## 5. Embed SDK 设计

### 5.1 交付物

1. /sdk/higo-embed.v2.min.js
2. /sdk/higo-embed.v2.d.ts

### 5.2 外部引用方式

```html
<script src="https://www.higo.world/sdk/higo-embed.v2.min.js"></script>
```

### 5.3 SDK 目标

1. 屏蔽 iframe 与 postMessage 细节。
2. 将宿主调用转换为统一协议消息。
3. 提供 typed API 与事件系统。
4. 支持连接对象全生命周期操作。

### 5.4 SDK API（草案）

```ts
interface HigoEmbedCreateOptions {
  container: string | HTMLElement;
  baseUrl: string; // 例如 https://www.higo.world
  pagePath?: string; // 默认 /home/session?embed=1
  auth?: {
    token?: string;
  };
  session?: {
    title?: string;
    metadata?: Record<string, unknown>;
  };
  transport?: {
    timeoutMs?: number;
    maxRetry?: number;
  };
}

interface HigoConnectedObjectRef {
  objectType: string;
  objectIdempotencyKey: string;
}

interface HigoEmbedApp {
  sendMessage(text: string): Promise<void>;
  upsertConnectedObject(payload: {
    objectType: string;
    objectIdempotencyKey: string;
    displayName?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ id: string; mode: 'created' | 'existing' }>;
  heartbeatConnectedObject(payload: {
    objectRef: HigoConnectedObjectRef;
    ts?: number;
  }): Promise<void>;
  unregisterConnectedObject(payload: {
    objectRef: HigoConnectedObjectRef;
  }): Promise<void>;
  registerConnectedObjectTool(payload: {
    objectRef: HigoConnectedObjectRef;
    tool: {
      name: string;
      description: string;
      inputSchema?: Record<string, unknown>;
    };
  }): Promise<void>;
  unregisterConnectedObjectTool(payload: {
    objectRef: HigoConnectedObjectRef;
    toolName: string;
  }): Promise<void>;
  reportConnectedObjectToolResult(payload: {
    objectRef: HigoConnectedObjectRef;
    callId: string;
    ok: boolean;
    result?: unknown;
    errorMessage?: string;
  }): Promise<void>;
  on(event: string, handler: (payload: unknown) => void): () => void;
  destroy(): void;
}
```

## 6. postMessage 协议（v2）

channel：higo-embed
version：2.0

### 6.1 Envelope

```json
{
  "channel": "higo-embed",
  "version": "2.0",
  "type": "HIGO_CONNECTED_OBJECT_UPSERT",
  "requestId": "req_17100001",
  "timestamp": 1710000000000,
  "payload": {}
}
```

### 6.2 Host -> Frame 消息

1. HIGO_EMBED_INIT
2. HIGO_SEND_MESSAGE
3. HIGO_CONNECTED_OBJECT_UPSERT
4. HIGO_CONNECTED_OBJECT_HEARTBEAT
5. HIGO_CONNECTED_OBJECT_UNREGISTER
6. HIGO_CONNECTED_OBJECT_TOOL_REGISTER
7. HIGO_CONNECTED_OBJECT_TOOL_UNREGISTER
8. HIGO_CONNECTED_OBJECT_TOOL_RESULT
9. HIGO_DESTROY

### 6.3 Frame -> Host 消息

1. HIGO_READY
2. HIGO_AUTH_REQUIRED
3. HIGO_SESSION_BOUND
4. HIGO_CONNECTED_OBJECT_BOUND
5. HIGO_CONNECTED_OBJECT_STATUS_CHANGED
6. HIGO_CONNECTED_OBJECT_TOOL_CALL
7. HIGO_ACK
8. HIGO_ERROR

### 6.4 安全约束

1. 严格 origin 白名单校验。
2. requestId 必须唯一，ACK 必须携带 requestId。
3. 超时重试仅对幂等命令启用。
4. 所有 error 统一结构化返回 code/message/detail。

## 7. 后端 API 面

保留并强化 connected-objects API，删除 embed session 专有 API：

1. POST /connected-objects/upsert
2. POST /connected-objects/heartbeat
3. POST /connected-objects/unregister
4. GET /connected-objects
5. GET /connected-objects/discovery
6. GET /connected-objects/:objectId/tool-guide
7. POST /connected-objects/:objectId/tool-call
8. POST /connected-objects/:objectId/tools
9. DELETE /connected-objects/:objectId/tools/:toolName
10. POST /connected-objects/:objectId/tools/call-result
11. GET /connected-objects/:objectId/events

新增页面模式识别支持（前端路由层主导）：

1. /home/session?embed=1

## 8. 前端改造

### 8.1 对话页

1. 普通模式与 embed 模式同页实现。
2. embed 参数驱动布局与能力开关。
3. embed 模式下开放 SDK 通道桥，屏蔽主站无关功能。

### 8.2 SDK 托管

1. 在 public/sdk 发布 higo-embed.v2.min.js 与 higo-embed.v2.d.ts。
2. 版本号通过文件名固定，避免宿主缓存污染。
3. 维护变更日志与最小升级指南。

## 9. d.ts 说明文件要求

必须包含：

1. create 参数完整注释（含 embed 模式默认 pagePath）。
2. 所有 SDK API 入参与返回类型。
3. 全部事件 payload 类型。
4. 错误对象类型（code/message/detail）。
5. 最小可运行示例。

最小示例：

```ts
const app = window.HigoEmbed.create({
  container: '#app',
  baseUrl: 'https://www.higo.world',
  pagePath: '/home/session?embed=1',
});

app.on('HIGO_READY', async () => {
  await app.upsertConnectedObject({
    objectType: 'demo.bubble.center',
    objectIdempotencyKey: 'demo:bubble:001',
    displayName: 'Bubble Center',
  });
});
```

## 10. 迁移与下线计划（无双栈）

### Phase A：切流准备

1. 完成统一页面 embed 参数识别与 SDK v2。
2. 前端只保留 connected object 链路。
3. 验证模型网关三件套可用。

### Phase B：硬切换

1. 删除旧 embed session 控制器、服务、实体、迁移入口。
2. 删除前端旧 embed session 入口与引用。
3. 发布 SDK v2 并冻结旧 SDK。

### Phase C：收尾

1. 清理文档中的 embed session 表述与示例。
2. 清理数据库中废弃表（如 embedded_session_*）。
3. 回归测试：普通模式与 embed 模式同页一致性。

## 11. 验收标准

1. 无任何运行路径依赖 embed session 旧机制。
2. /home/session?embed=1 可完整承载嵌入对话。
3. SDK 可独立完成连接对象注册、工具注册、调用回传。
4. d.ts 能在 TS 项目直接提供完整类型提示。
5. 模型可通过 connected_object_find / guide / call 完成对象工具调用闭环。
