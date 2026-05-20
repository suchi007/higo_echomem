# 连接对象机制实施计划

## 阶段划分

1. 后端数据层
- 新增连接对象实体表与工具绑定表、工具定义表、工具调用结果表。
- 新增数据库迁移，覆盖 sqlite/mysql。

2. 后端接口层
- 新增 `connected-objects` 模块。
- 实现 `upsert/heartbeat/unregister/list/discovery/tool-guide/tool-call/tools/call-result/events` 最小 API。
- 工具注册实现 schema 归一化与去重 key 计算。

3. 前端接入层
- API 类型与服务新增 connected object 相关定义。
- 右侧栏新增“连接对象”Tab 与基础列表展示。

4. 验证与联调
- 后端 build。
- 前端 build。
- 检查关键路径无 TS 错误。

## 本轮实施结果

1. 已完成：后端数据层与迁移文件。
2. 已完成：后端 `connected-objects` 模块与控制器服务。
3. 已完成：前端 API 类型/服务与右侧栏对象 Tab。
4. 待验证：本地构建与错误检查（下一步执行）。

## 关键文件

1. `dev/backend/src/modules/connected-object/*`
2. `dev/backend/src/database/migrations/1745900000000-AddConnectedObjects.ts`
3. `dev/backend/src/app.module.ts`
4. `dev/backend/src/config/data-source.ts`
5. `dev/frontend/src/api/services/connectedObjectService.ts`
6. `dev/frontend/src/api/types.ts`
7. `dev/frontend/src/components/RightSidebar.tsx`
8. `dev/frontend/src/types/index.ts`
