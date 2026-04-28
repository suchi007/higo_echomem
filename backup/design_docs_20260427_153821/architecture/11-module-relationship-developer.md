# 面向开发者的模块关系图

目标读者：后端/前端开发、架构与测试工程师。

说明：该图强调代码模块的依赖与调用方向，便于改造评估。

## 1. 后端模块关系图（Nest 模块级）
```mermaid
flowchart TB
  App[AppModule]
  Auth[AuthModule]
  Session[SessionModule]
  AI[AiModule]
  SSH[SshModule]
  Settings[SettingsModule]

  App --> Auth
  App --> Session
  App --> AI
  App --> SSH
  App --> Settings

  Session --> AI
  Session --> SSH
  Session --> Settings

  Auth --> DB[(TypeORM)]
  Session --> DB
  SSH --> DB
  Settings --> DB
```

## 2. 后端关键服务关系（会话主链路）
```mermaid
flowchart LR
  MC[MessageController] --> AHS[AiHandlerService]
  MC --> MS[MessageService]
  AHS --> CAS[ContextAssemblyService]
  AHS --> AIS[AiService]
  AHS --> STR[SessionTurnStreamRunner]
  STR --> TTC[SessionTurnToolCallService]
  TTC --> TEX[ToolExecutorService]
  TEX --> TRS[ToolResultSettlementService]
  TRS --> TMA[ToolMessageAssemblerService]
  TMA --> AIS
```

## 3. 前端模块关系图（页面与数据流）
```mermaid
flowchart TB
  Main[main.tsx] --> App[App.tsx]
  App --> Home[HomePage]
  Home --> SessionPage[SessionPage]

  SessionPage --> Hooks[会话 hooks 组合]
  Hooks --> ApiClient[api/client.ts]
  ApiClient --> Backend[/v1 API]

  SessionPage --> ChatUI[chat components]
  SessionPage --> ToolUI[tool/terminal panels]
  SessionPage --> EventBus[window CustomEvent]
```

## 4. 开发者改造关注点
- 会话主链路改造：优先检查 AiHandlerService、ContextAssemblyService、ToolMessageAssemblerService。
- 工具协议改造：同时回归 ToolExecutor、ToolStreamHub 与前端 tool-stream 处理。
- 鉴权与跨域改造：联动 AuthController、全局 Guard、api/client.ts 的 refresh 与 csrf 逻辑。

## 5. 建议配套阅读
- 先看系统与模块总览：[architecture/01-overview-and-topology.md](architecture/01-overview-and-topology.md)
- 再看后端细节：[architecture/02-backend-architecture.md](architecture/02-backend-architecture.md)
- 对照依赖矩阵：[architecture/08-module-dependency-matrix.md](architecture/08-module-dependency-matrix.md)
- 最后看时序链路：[architecture/09-sequence-diagrams.md](architecture/09-sequence-diagrams.md)