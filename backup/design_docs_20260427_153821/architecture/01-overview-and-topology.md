# 系统总览与拓扑（代码基准）

## 1. 系统形态
项目为前后端分离架构：
- 前端: React + Vite（dev/service/frontend）
- 后端: NestJS + TypeORM（dev/service/backend）
- 数据库: SQLite（开发）或 MySQL（生产）

主要入口代码：
- 后端启动: dev/service/backend/src/main.ts
- 后端模块装配: dev/service/backend/src/app.module.ts
- 前端启动: dev/service/frontend/src/main.tsx
- 前端路由: dev/service/frontend/src/App.tsx

## 2. 运行拓扑
按运维脚本的代码事实，默认三进程：
- backend: 31020
- frontend: 31010
- test-server: 31021

来源：dev/script/restserver.sh（help 与服务启动逻辑）。

## 3. 后端逻辑拓扑
AppModule 级别装配了以下业务模块：
- AuthModule
- SessionModule
- AiModule
- SshModule
- SettingsModule

全局能力：
- 全局前缀: /v1
- 全局守卫: JwtAuthGuard + CsrfGuard
- 中间件: AccessMappingGatewayMiddleware（含 upgrade 处理）
- Swagger: /api-docs

## 4. 前端逻辑拓扑
前端根路由：
- /
- /login
- /register
- /home/*（PrivateRoute）

HomePage 是应用壳层：
- 左侧: 会话与功能入口
- 中部: 路由内容（SessionPage/Sandbox/GlobalConfig/Promotion）
- 右侧: 工具与聚焦侧栏

## 5. API 面拓扑（控制器事实）
代码中的 Controller 注解显示主要资源域：
- /auth
- /invite-codes
- /settings
- /ssh-environments
- /sessions
- /sessions/:sessionId/streaming（SSE）
- /sessions/:sessionId/tool-streaming（SSE）

## 6. 核心能力定位
系统本质是“会话驱动 + 流式分片 + 工具编排”的 AI 交互平台：
- 会话与消息: 以 session + seq + context_path 表达对话上下文
- 响应分片: reasoning/content/tool 三类 section
- 工具执行: 在会话流中产生 tool section，并回写结果
- SSH 执行面: 环境、端口映射、文件读写、连接管理