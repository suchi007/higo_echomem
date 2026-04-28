# 综合架构总览

## 1. 一句话架构定义
这是一个以“会话上下文”为核心，以“分片流式输出”为传输模型，以“工具执行闭环”为能力扩展的全栈 AI 应用。

## 2. 文本化架构图
- 前端（React）
  - 页面壳层（HomePage）
  - 会话交互内核（SessionPage + hooks）
  - API 客户端（自动刷新、统一错误）
- 后端（Nest）
  - 鉴权与配置（Auth/Settings）
  - 会话编排（Session 模块）
  - 模型适配（AiService）
  - SSH 与端口映射（Ssh 模块）
- 数据层（TypeORM）
  - Session / Message / Section
  - User / RefreshToken / InviteCode
  - SshEnvironment / AccessMapping / NetworkEnvironment
- 运行层（restserver.sh）
  - 进程编排、端口占用处理、日志与 PID 管理

## 3. 架构优势
- 对流式和工具中间态支持完整（section 模型）
- 支持 contextPath 多上下文并发
- 工具体系可扩展，执行与展示分离
- 前端会话页通过 hook 拆分，复杂交互可维护

## 4. 架构复杂度与风险
- Session 模块职责很重，后续可考虑进一步分域
- 事件驱动链路较多，需保持事件契约一致
- AI/工具/SSH 多系统耦合，排障依赖统一日志与序号定位

## 5. 推荐阅读顺序
1) 01-overview-and-topology.md
2) 02-backend-architecture.md
3) 07-api-surface-code.md
4) 08-module-dependency-matrix.md
5) 06-core-flows.md
6) 09-sequence-diagrams.md
7) 10-conceptual-architecture-customer.md
8) 11-module-relationship-developer.md
9) 03-frontend-architecture.md
10) 04-data-model-and-persistence.md
11) 05-runtime-and-deployment.md

## 6. 本目录边界
- 本目录只描述“代码已实现”的架构事实。
- 未落地到代码的设计方案不纳入结论。