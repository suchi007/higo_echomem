# SSE Last-Event-ID 改造实施设计与计划

## 1. 目标

1. 主消息流与工具流统一使用标准 SSE `id` + `Last-Event-ID` 续传。
2. 在网关断连场景下做到“不丢事件、可重连、幂等消费”。
3. 不保留 `chunk_index/event_index` 双轨兼容（破坏性升级）。

## 2. 核心协议

1. 主消息流：`id = chunkIndex`。
2. 工具流：`id = eventIndex`。
3. 服务端回放规则：仅返回 `id > Last-Event-ID`。
4. `Last-Event-ID` 必填。
5. 从头拉取时使用 `Last-Event-ID: -1`。
6. 常规续传时使用“最后已消费事件 id”，不是固定值。

## 3. 客户端取值决策表

| 场景 | Last-Event-ID 取值 |
|---|---|
| 主流从头拉取（无已消费事件） | `-1` |
| 主流常规续传 | `lastStreamingChunkIndex` |
| 工具流从头拉取（无已消费事件） | `-1` |
| 工具流常规续传 | `lastSeenEventId` |
| 断线重连 | 本地最后已应用的 `id` |

## 4. 后端改造

文件：`dev/service/backend/src/modules/session/message.controller.ts`

1. 删除 `chunk_index` 参数解析。
2. 读取并校验 `Last-Event-ID`（整数且 `>= -1`）。
3. 计算 `fromChunkIndex = lastEventId + 1`。
4. 输出 SSE 时写入 `id: chunk.chunkIndex`。
5. 缺失/非法返回 400：`MISSING_LAST_EVENT_ID` / `INVALID_LAST_EVENT_ID`。

文件：`dev/service/backend/src/modules/session/session.controller.ts`

1. 删除 `event_index` 参数解析。
2. 读取并校验 `Last-Event-ID`（整数且 `>= -1`）。
3. 计算 `fromEventIndex = lastEventId + 1`。
4. 输出 SSE 时写入 `id: event.eventIndex`。
5. 缺失/非法返回 400：`MISSING_LAST_EVENT_ID` / `INVALID_LAST_EVENT_ID`。

## 5. 前端改造

文件：`dev/service/frontend/src/api/client.ts`

1. `requestSSE` 必须接收并注入 `Last-Event-ID`。
2. 解析原始 SSE `id:` 并更新本地 `lastSeenId`。
3. 仅收到 `event: done` 才走正常完成；EOF 但无 done 走错误重连路径。

文件：`dev/service/frontend/src/api/services/messageService.ts`

1. 主流和工具流都维护 `lastSeenId`。
2. 异常断连时按指数退避重连，并携带最新 `Last-Event-ID`。
3. 幂等过滤：`id <= lastAppliedId` 直接丢弃。

## 6. 实施计划

### Phase A：协议与后端

1. 两个 SSE 接口切换为 `Last-Event-ID`。
2. SSE 帧输出补齐 `id`。
3. 文档同步更新。

验收：

1. 不再接受 `chunk_index/event_index`。
2. 缺失或非法 `Last-Event-ID` 返回 400。

### Phase B：前端接入

1. requestSSE 接入 `Last-Event-ID` 与 `id` 解析。
2. 主流/工具流重连与幂等去重落地。

验收：

1. 断线后可自动续流。
2. 无重复渲染、无事件跳号。

### Phase C：压测与发布

1. 长连接压测（30-60 分钟）。
2. 验证网关超时下稳定重连。

验收：

1. 重连成功率 > 99%。
2. 事件重复消费率接近 0。

## 7. 风险与控制

1. EOF 误判完成。
控制：仅 `done` 才结束。

2. `Last-Event-ID` 取值错误导致重复/漏事件。
控制：统一 `fromIndex = lastEventId + 1`，并做幂等过滤。

3. 网关频繁断连造成重连风暴。
控制：指数退避 + 抖动 + 重试上限。

4. 回放窗口不足导致缺口。
控制：缺口时返回显式错误并触发全量恢复路径。
