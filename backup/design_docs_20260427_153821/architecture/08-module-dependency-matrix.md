# 模块依赖矩阵（代码装配视图）

## 1. 顶层模块
来源：dev/service/backend/src/app.module.ts

| 模块 | 作用 | 关键依赖 | 导出能力 |
|---|---|---|---|
| AuthModule | 登录、注册、刷新、邀请码 | TypeORM, JWT | 认证服务 |
| SessionModule | 会话、消息、流式、工具执行 | AiModule, SshModule, SettingsModule | 会话与流服务 |
| AiModule | 模型调用封装 | ConfigService, OpenAI SDK | AiService |
| SshModule | SSH 环境、映射、连接池 | TypeORM, 加密服务 | 连接池/环境服务 |
| SettingsModule | 用户设置（全局提示词等） | TypeORM | 设置服务 |

## 2. SessionModule 内部组件矩阵
来源：dev/service/backend/src/modules/session/session.module.ts

| 组件分组 | 典型类 | 责任 |
|---|---|---|
| 控制器层 | SessionController, MessageController | HTTP/SSE 接口与参数校验 |
| 会话核心 | SessionService, MessageService, AiHandlerService | 会话读写、消息写入、主流程编排 |
| 上下文构建 | ContextAssemblyService, SessionMessageContextService, ContextBudgetService | 送模上下文组装与预算裁剪 |
| 单轮流处理 | SessionTurnStreamRunnerService, SessionTurnChunkDispatcherService, SessionTurnToolCallService | chunk 解析、事件分发、tool call 聚合 |
| 工具执行 | ToolExecutorService, ToolExecutionRuntimeService, ToolResultSettlementService | 工具调用、状态推进、结果回写 |
| 工具流 | ToolStreamHubService, ToolStatusEmitterService, ToolOutputCacheService | tool stream 事件与缓存 |

## 3. 前端模块矩阵
来源：
- dev/service/frontend/src/App.tsx
- dev/service/frontend/src/pages/HomePage.tsx
- dev/service/frontend/src/pages/features/SessionPage.tsx

| 层级 | 组件/模块 | 职责 |
|---|---|---|
| 路由层 | App.tsx | 公共/私有路由分发 |
| 壳层 | HomePage.tsx | 三栏布局、会话路由承载、侧栏状态机 |
| 业务页 | SessionPage.tsx | 消息发送、SSE、工具交互、终端上传 |
| API 层 | api/client.ts + services/* | 请求封装、token 刷新、接口分域 |
| UI 组件层 | components/chat/* | 消息区、工具卡、交互面板 |

## 4. 关键耦合点（改造时优先关注）
- SessionModule 同时依赖 AI 与 SSH，任何协议变更都可能影响主链路。
- SessionPage 与 hooks 之间是组合式耦合，改动需保障 hook 契约。
- AccessMappingGatewayMiddleware 处于 raw 层，路由/网关策略改动需要回归 WS upgrade。