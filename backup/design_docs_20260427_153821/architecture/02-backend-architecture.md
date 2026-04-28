# 后端架构（NestJS）

## 1. 分层结构
后端采用典型 Nest 分层：
- Controller: 负责 HTTP/SSE 输入输出与参数校验
- Service: 业务编排与状态机
- Entity/Repository: TypeORM 持久化
- Module: 依赖聚合与导出

关键模块文件：
- app.module.ts
- modules/session/session.module.ts
- modules/ssh/ssh.module.ts
- modules/auth/auth.module.ts

## 2. Session 模块是核心编排层
SessionModule 提供会话链路几乎全部关键能力：
- MessageController: 发消息、拉历史、SSE 流
- SessionController: 会话管理、收藏、工具流与工具输入
- AiHandlerService: 会话级 AI 主状态机
- ContextAssemblyService: 组装送模上下文
- SessionTurn* 服务组: 单轮流处理、tool call 聚合、chunk 分发
- Tool* 服务组: 工具注册、执行、状态结算、stream hub

从依赖上看，SessionModule 同时耦合：
- AiModule（模型调用）
- SshModule（远程执行）
- SettingsModule（配置注入）

## 3. 消息处理入口
MessageController 的 /sessions/:sessionId/messages 具备双语义：
- 无 content: 拉历史
- 有 content: 创建新消息并启动 Handler

并发控制点：
- contextPath 粒度锁（SessionQueueService）
- afterSeq 与 latestContextSeq 校验（上下文乐观锁）

## 4. AI 主链路
AiHandlerService 负责：
1) 创建 handler 实例（buffer、subscribers、chunkHistory）
2) 启动 processAiStream（异步）
3) 按轮处理流（processSingleTurn）
4) 若出现 tool_calls，则执行工具并拼接回消息再继续
5) 成功/错误/终止收敛到 SessionStreamFinalizerService

这是一种“多轮工具循环直到完成或上限”的执行模型。

## 5. 工具子系统
工具执行链路不是单点函数，而是一组可扩展组件：
- ToolRegistryService: 工具定义注册
- ToolExecutorService: 工具调用执行
- ToolExecutionCoordinator/Runtime/SessionState: 执行期状态管理
- ToolStreamHubService: 工具流式事件通道（含终端场景）
- ToolResultSettlementService: 工具结果回写 section

内置工具在 AiHandlerService.onModuleInit 中注册。

## 6. SSH 子系统
SshModule 覆盖 SSH 环境全生命周期：
- 环境资源: SshEnvironmentService
- 访问映射: AccessMappingService
- 连接池: SshConnectionPoolService
- 默认环境制备: UserSshProvisioningService 等

控制器面向两类资源：
- ssh-environments
- ssh-environments/:envId/access-mappings

## 7. 安全与网关
- APP_GUARD: JWT + CSRF 双守卫
- AccessMappingGatewayMiddleware 在 express raw 层拦截，并处理 upgrade
- 统一 ValidationPipe + HttpExceptionFilter

## 8. 当前后端架构特征总结
- 强状态机：消息、section、工具执行都有阶段状态
- 强可恢复：SSE 断点续流依赖 chunk index 与历史缓存
- 高内聚于 Session 模块：优势是集中，代价是复杂度高