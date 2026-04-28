# 数据模型与持久化

## 1. 会话域核心实体
核心三实体：
- Session
- Message
- Section

关系：
- Session 1:N Message
- Message 1:N Section
- Section 通过 (session_id, context_path, parent_seq, sub_seq) 定位分片

## 2. Message 语义
Message 表示“一个对话轮次”，关键键包括：
- seq: 轮次序号
- contextPath: 上下文路径（支持主/子上下文）
- usermsg: 用户输入
- stopReason/error: 流结束归因

扩展字段：
- target: 当前目标快照
- focus: 聚焦快照

## 3. Section 语义
Section 是“助手输出的分片单元”，类型三态：
- reasoning
- content
- tool

工具分片包含：
- toolname/toolCallId/toolargs/toolrsp
- argsReady
- toolExecutionState
- viewState/viewStateEventId

同时包含记忆压缩相关字段：
- memorySummaryText
- memoryRangeFrom/To
- memoryPrevSummary*
- memoryRevision/memorySource

## 4. 认证与用户域
Auth 模块实体：
- User
- RefreshToken
- InviteCode

这意味着系统支持：
- 多用户隔离
- refresh token 会话续期
- 邀请码分发机制

## 5. SSH 域实体
SSH 模块实体：
- SshEnvironment
- AccessMapping
- NetworkEnvironment

能力侧重：
- 环境资源管理
- 域名映射到目标端口
- 网络环境归属

## 6. 存储配置与迁移策略
database.config.ts 体现双模式：
- sqlite: 开发友好，代码里默认同步开启
- mysql: 生产常用，synchronize=false，走 migration

迁移由 src/database/migrations 下版本化文件维护。

## 7. 数据层架构特征总结
- 会话链路采用“消息+分片”模型，天然适配流式与工具中间态
- context_path 作为会话分支主键一部分，是多上下文能力基石
- 迁移数量较多，说明数据模型在快速演进