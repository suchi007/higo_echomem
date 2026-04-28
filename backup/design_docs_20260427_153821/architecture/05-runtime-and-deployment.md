# 运行与部署架构

## 1. 标准启停入口
项目约定统一通过脚本启停：
- dev/script/restserver.sh

脚本能力：
- start/stop/restart/status
- db:init/db:migrate/db:backup/db:restore/db:reset
- 工作目录可切换（默认项目 data 目录）

## 2. 进程与端口
按脚本定义：
- backend: 31020
- frontend: 31010
- test-server: 31021

健康判定基于端口监听，不依赖单一 PID（考虑 npx/ts-node 进程替换）。

## 3. 运行目录结构
脚本会保证以下目录存在：
- data/backend/logs
- data/frontend/logs
- data/backend/uploads
- data/backend/sessions
- data/backend/skills
- data/database
- data/pids

## 4. 环境变量关键点
后端启动强校验：
- AI_MODEL_CONTEXT_WINDOW 必须为正数，否则进程退出

常见关键配置：
- PORT
- DB_TYPE/DB_DATABASE 或 MySQL 连接
- AI_PROVIDER/AI_API_URL/AI_MODEL
- CORS_ORIGIN
- AUTH_COOKIE_DOMAIN
- AI_MODEL_REASONING_CONTENT_FEEDBACK

## 5. 网关与跨域
main.ts 配置：
- 全局前缀 /v1
- CORS 可由 CORS_ORIGIN 覆盖
- AccessMappingGatewayMiddleware 挂在原生层，覆盖普通路由外的映射域访问与 upgrade

## 6. 文档与调试
- Swagger: /api-docs
- 日志目录由 LOG_DIR 与脚本目录共同约束
- SSE 与工具流错误会写入 message.stopReason/error

## 7. 运维建议
- 所有重启统一走 restserver.sh，避免进程漂移
- 线上切换 AI 模型参数后必须重启 backend
- 对 context 相关问题，优先看 Message/Section 与日志中的 seq/subSeq/chunkIndex