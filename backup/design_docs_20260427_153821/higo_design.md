# HIGO 简要实现说明

## 1. 项目定位

HIGO 是一个会话驱动的 AI 协作系统，核心能力包括：

1. 会话与消息管理。
2. 流式 AI 响应（SSE）。
3. 工具调用与 SSH 远程执行。
4. 前端聊天界面与多页面业务入口。

工程采用前后端分离，使用统一脚本管理服务生命周期。

---

## 2. 总体结构

仓库主要由以下部分组成：

1. `dev/service/backend`：NestJS 后端。
2. `dev/service/frontend`：React + Vite 前端。
3. `dev/script/restserver.sh`：统一启动/停止/重启脚本。
4. `data`：运行态数据与日志（backend/frontend/database/pids）。
5. `design`：设计文档与重构说明。

---

## 3. 后端实现（NestJS）

### 3.1 入口与全局配置

1. 应用入口：`src/main.ts`
2. 根模块：`src/app.module.ts`
3. 全局能力：
- 路由前缀 `v1`
- CORS
- ValidationPipe
- Swagger

### 3.2 核心业务模块

1. Auth 模块：登录、注册、JWT 刷新。
2. Session 模块：会话、消息、流式处理、工具编排。
3. AI 模块：封装模型调用（流式/非流式）。
4. SSH 模块：SSH 环境与文件预览、连接池能力。

### 3.3 会话与流式主链路

主链路由 Session 模块承载：

1. 前端发送消息到消息接口。
2. `AiHandlerService` 构建消息历史并调用 `AiService`。
3. 通过 SSE 推送 create/append/update/done 等事件。
4. `MessageService` 负责消息与 sections 落库。
5. Tool Executor 处理工具调用（含 SSH 工具）。

### 3.4 全局 System Prompt

当前已支持全局 system 片段注入：

1. 由 `GlobalSystemPromptService` 负责加载与缓存。
2. 在 `AiHandlerService.buildMessages(...)` 前置插入 system message。
3. `globalprompt.md` 位置与 `.env` 定位逻辑对齐（通过运行时注入的 env 绝对路径推导）。
4. 文件缺失时静默降级，不阻断请求。

---

## 4. 前端实现（React + Vite）

### 4.1 路由与页面

1. 应用入口路由在 `src/App.tsx`。
2. 主要页面：Welcome/Login/Register/Home。
3. 聊天主页面：`src/pages/features/SessionPage.tsx`。

### 4.2 API 分层

1. `src/api/client.ts`：统一请求、鉴权头、401 刷新。
2. `src/api/services/*`：按领域封装 API。
3. 前端 API 基础前缀固定同源 `/api`，通过 Vite 代理到后端 `/v1`。

### 4.3 聊天与链接处理

1. 聊天内容渲染组件在 `src/components/chat/ContentBlock.tsx`。
2. 针对 SSH 文件链接：
- 受控 fetch（携带 Bearer）
- 预览判定（文本/图片/PDF/仅下载）
- 预览弹窗与外链安全确认弹窗
3. 采用模块化拆分，避免把业务逻辑堆进单一渲染组件。

---

## 5. 运行与运维

### 5.1 启停方式

必须使用：`dev/script/restserver.sh`

该脚本负责：

1. 后端、前端、测试服务统一启停。
2. 端口冲突清理。
3. 工作目录与日志目录准备。
4. 运行时环境变量加载。

### 5.2 数据与日志目录

默认工作目录为 `data`，包含：

1. `data/backend/logs`：后端日志。
2. `data/frontend/logs`：前端日志。
3. `data/database`：数据库文件/备份。
4. `data/pids`：进程 PID 文件。

---

## 6. 当前实现特点

1. 会话消息模型清晰，支持上下文路径（含子代理语义）。
2. SSE 流式事件与数据库 sections 一致化。
3. 工具调用链路完整，支持交互式工具输入。
4. SSH 文件访问已支持认证与预览/下载分流。
5. 全局 system prompt 已落地，具备低侵入与安全降级特性。

---

## 7. 建议后续方向

1. 增加全局 prompt 的集成测试与路径可观测性测试。
2. 对工具与流式链路补充更细粒度的异常监控。
3. 完善前端链接处理的自动化测试（预览、下载、外链确认）。
4. 将关键架构约束（同源 API、统一启停脚本）固化到 CI 检查。
