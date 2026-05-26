# Session 记忆引擎插件 Query 工具设计（help/query）

## 1. 背景与目标

当前系统在 session 开启自定义记忆引擎插件后，已经具备以下能力：

1. round 起点调用插件 transform。
2. round 终点回调插件 result。
3. 屏蔽内建记忆压缩工具 memory_summarize_to_section。

本次新增目标：

1. 当 session 开启记忆引擎插件时，屏蔽内建 memory query 工具 memory_query_section。
2. 同时向模型暴露一个“基于插件后端”的记忆查询工具（下称 engine memory query tool）。
3. 该工具仅支持两个 action：help 和 query。
4. help 用于获取插件支持的 query 语法与能力说明。
5. query 用于执行实际查询，并返回结构化结果给模型。

核心原则（强约束）：

1. `memory_query` 的 `query` 内容完全由插件引擎定义。
2. `memory_query` 的 `result` 内容完全由插件引擎定义。
3. 平台仅做最小协议校验与透传，不定义 query/result 的业务 schema。

本设计只覆盖 session 级插件模式，不影响未开启插件的 session。

---

## 2. 当前事实与问题

## 2.1 当前工具可见性

在自定义记忆引擎开启时，当前策略只屏蔽 memory_summarize_to_section，未屏蔽 memory_query_section。

结果是：

1. 模型可能同时看到内建记忆查询和插件记忆策略。
2. 记忆来源混杂，语义不一致（内建查询的是本地 section 结构，插件可能查询外部索引库）。
3. 造成“transform 由插件决定，query 仍走内建”的行为割裂。

## 2.2 需要达成的一致性

当 session 进入插件记忆模式后，记忆读路径也应统一到插件侧，保持“写入/召回策略同源”。

---

## 3. 总体方案

## 3.1 工具替换策略

当 custom memory engine 对当前 session 生效时：

1. 从工具列表移除 memory_query_section。
2. 保持既有策略：移除 memory_summarize_to_section。
3. 额外注入 engine memory query tool（名称建议：memory_query_via_engine）。

当 custom memory engine 不生效时：

1. 保持现状工具集。
2. 不注入 memory_query_via_engine。

## 3.2 新工具动作语义

memory_query_via_engine 提供统一入口，动作分流：

1. action=help：查询插件支持的语法、字段、限制。
2. action=query：提交 query 请求并返回查询结果。

这样模型无需记忆多个函数名，只需在同一工具里切换 action。

---

## 4. 工具定义设计

## 4.1 工具元信息

1. name: memory_query_via_engine
2. group: memory_state
3. description: 使用会话记忆引擎插件执行记忆语法帮助查询与记忆检索。

## 4.2 参数 schema

建议参数：

1. purpose: string, required。
2. action: enum(help, query), required。
3. query: object, optional（action=query 时 required；字段完全由引擎定义）。

后端强校验：

1. action=help 时禁止传 query（或忽略并告警）。
2. action=query 时 query 必须是 JSON 对象。
3. 不对 query 的内部字段和值语义做平台级解释。

## 4.3 返回结构

统一返回：

1. success: boolean
2. action: help | query
3. engine: name/version/capabilities（可选）
4. data: any（完全由引擎定义）
5. nextCursor: string | null（query 分页可选）

---

## 5. 插件协议扩展

## 5.1 endpoint 与 mode

继续复用 session memory engine 单 endpoint：

1. POST {pluginBaseUrl}
2. mode 新增 memory_query

请求体新增 action 字段，取值 help/query。

## 5.2 help 请求示例

```json
{
  "mode": "memory_query",
  "action": "help",
  "protocolVersion": "2026-05-26",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
    "contextPath": "/",
    "userId": "a6f28d74-0bb6-4be1-b138-80d88f2f2fd0"
  },
  "anchor": {
    "seq": 128,
    "subSeq": 0
  },
  "meta": {
    "timezone": "Asia/Shanghai"
  }
}
```

## 5.3 help 响应示例

```json
{
  "ok": true,
  "summary": "memory query help",
  "result": {
    "syntax": {
      "dialect": "mql-v1",
      "examples": [
        "recent(7d) and topic:deploy",
        "ticket=INC-12345"
      ],
      "limits": {
        "maxLimit": 50,
        "maxQueryLength": 4000
      }
    },
    "capabilities": ["query", "cursor", "snippet"]
  },
  "engine": {
    "name": "custom-memory-engine",
    "version": "1.2.0"
  }
}
```

## 5.4 query 请求示例

```json
{
  "mode": "memory_query",
  "action": "query",
  "protocolVersion": "2026-05-26",
  "source": "higo",
  "session": {
    "sessionId": "2bbf7820-76d9-40de-9217-6a0ca097996e",
    "contextPath": "/",
    "userId": "a6f28d74-0bb6-4be1-b138-80d88f2f2fd0"
  },
  "anchor": {
    "seq": 128,
    "subSeq": 3
  },
  "query": {
    "dsl": "recent(14d) and topic:timeout",
    "retrieval": {
      "topK": 5,
      "hybrid": true
    },
    "debug": {
      "trace": false
    }
  }
}
```

## 5.5 query 响应示例

```json
{
  "ok": true,
  "summary": "query ok",
  "result": {
    "entries": [
      {
        "memoryId": "mem_001",
        "relevance": 0.91,
        "payload": {
          "snippet": "上游连接池耗尽导致 timeout...",
          "tags": ["timeout", "pool"]
        }
      }
    ],
    "cursor": "next_cursor_token"
  },
  "engine": {
    "name": "custom-memory-engine",
    "version": "1.2.0"
  }
}
```

约束说明：

1. `query` 的内部结构（字段名/层级/语义）完全由插件定义，平台不做语义校验。
2. `result` 的内部结构（字段名/层级/语义）完全由插件定义，平台按原样透传给模型。
3. 平台仅建议（非强制）插件返回可读的 `summary` 与可分页游标字段，便于模型续查。

## 5.6 失败响应示例

```json
{
  "ok": false,
  "summary": "unsupported action",
  "error": {
    "code": "UNSUPPORTED_ACTION",
    "message": "action=query_help is not supported"
  }
}
```

---

## 6. 后端实现设计

## 6.1 工具策略层改造

在工具策略层新增“替换而非仅过滤”的逻辑：

1. 输入：原始 tools + 当前 session 是否启用 memory engine + endpoint。
2. 输出：
   1. 非插件模式：原始 tools。
   2. 插件模式：删除 memory_summarize_to_section 与 memory_query_section；追加 memory_query_via_engine。

建议将现有 filterToolsForCustomMemoryEngine 升级为：

1. buildToolsForCustomMemoryEngineContext(tools, context)
2. context 里带 endpoint 与能力缓存。

## 6.2 新工具执行器

新增工具执行器 memory-query-via-engine.tool：

1. 从 ToolContext 读取 sessionId/contextPath/seq/subSeq。
2. 读取 session memory engine config 与 endpoint。
3. 构造 mode=memory_query 的请求并调用 SessionMemoryEngineService。
4. 把插件结果归一化为工具结果返回。

执行器约束：

1. 不支持交互输入。
2. 调用超时建议 8000ms。
3. 对插件错误统一包装为 MEMORY_ENGINE_QUERY_FAILED。

## 6.3 SessionMemoryEngineService 扩展

新增方法：

1. queryMemoryByEngine(params)
2. validateMemoryQueryResponse(payload, action)

参数建议：

1. endpoint
2. action
3. session/sessionId/contextPath/userId
4. anchor(seq/subSeq)
5. query（仅 action=query，原样透传）

## 6.4 探测能力增强（可选但推荐）

probe 响应可扩展 capabilities：

1. transform
2. result
3. memory_query_help
4. memory_query

后端可按 capabilities 决定是否注入 memory_query_via_engine，减少运行时失败。

---

## 7. 模型提示与行为约束

为降低误用，建议在系统提示或工具描述中加入约束：

1. 首次使用前先 action=help 获取语法。
2. query 失败时先重试更短 query，再考虑降级策略。
3. 不要把敏感信息直接拼接进 query 文本。

---

## 8. 失败语义与降级策略

## 8.1 action=help 失败

1. 返回工具 error，不中断整轮对话。
2. 模型可提示用户“插件暂不可用”。

## 8.2 action=query 失败

1. 返回工具 error，不中断整轮。
2. 保留失败信息供模型解释。

## 8.3 插件不支持 memory_query mode

建议错误码：

1. MEMORY_ENGINE_QUERY_UNSUPPORTED

建议行为：

1. 本轮工具调用失败。
2. 不自动回退到内建 memory_query_section（避免双语义混用）。

---

## 9. 安全与资源约束

1. query 长度上限 4000。
2. 单次请求超时 8 秒。
3. 平台不解析 query/result 业务字段；建议插件自行限制结果体大小并分页。
4. 请求携带 sessionId/contextPath/userId，插件需做租户隔离校验。

---

## 10. 兼容性与迁移

1. 未启用记忆引擎插件：行为不变。
2. 已启用插件但插件未升级 memory_query：query 工具可见但调用失败（推荐结合 probe capability 减少此类暴露）。
3. 建议发布节奏：
   1. 先上线后端协议与工具注入逻辑（可灰度开关）。
   2. 再推动插件实现 memory_query help/query。

---

## 11. 验收标准

1. 插件模式下，模型看不到 memory_query_section。
2. 插件模式下，模型能看到 memory_query_via_engine。
3. action=help 能返回语法说明。
4. action=query 能返回结构化结果与分页游标。
5. 插件返回非法结构时，后端能识别并返回明确错误。
6. 非插件模式下工具集合与行为无变化。

---

## 12. 待确认项

1. 工具命名是否固定为 memory_query_via_engine，或沿用 memory_query_section 并切换执行后端。
2. help 响应是否允许 markdown 文本，还是仅允许结构化 JSON。
3. 是否强制 probe capability 校验后才注入 query 工具。
4. query 语法是否需要在前端配置页展示“最近 help 快照”。
