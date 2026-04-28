# Section 状态转换规则

## 多内容处理规则

如果 AI 回应的事件中同时携带多个内容（reasoning/tool/content），按照 **reasoning → tool → content** 的到达顺序进行理解和处理。

**处理顺序优先级**：
1. 先处理 reasoning（如果有）
2. 再处理 tool（如果有）
3. 最后处理 content（如果有）

**多 tool 处理**：如果一个 AI 回应的事件携带多个 tool_calls，按 **index 属性升序** 拆解处理。

**示例**：一个事件同时包含 reasoning 和 content
```
AI 事件: {reasoning: "让我想想", content: "答案是42"}

处理步骤:
1. 当前为 reasoning(F)，追加 "让我想想"
2. 切换到 content: 闭合 reasoning(T)，创建 content(F)
3. 追加 "答案是42" 到 content
```

**示例**：一个事件同时包含多个 tool_calls
```
AI 事件: {tool_calls: [{index: 1, id: "call_002", ...}, {index: 0, id: "call_001", ...}]}

处理步骤:
1. 按 index 排序: [0, 1]
2. 先处理 index=0 (call_001)
3. 再处理 index=1 (call_002)
```

## Tool 等待机制

### 核心原则

当发起 tool_call 后，必须维护一个 **pendingTools Map**（key 为 tool_call_id，value 为 tool section 信息），用于跟踪未完成的工具调用。

**规则**：
1. **收到 tool_call 片段**：创建/更新 tool section (completed=false)，将 tool_call_id 加入 pendingTools Map
2. **工具执行完成**：收到 tool 结果后，从 pendingTools Map 中移除对应 tool_call_id，更新 tool section (completed=true)
3. **状态切换检查**：在从 tool 切换到 reasoning/content 之前，必须检查 pendingTools Map 是否为空
4. **不为空时**：继续等待后续流式消息，直到所有 tool 都有结果

### 状态流转（带等待机制）

```
收到 tool_call 片段
        │
        ▼
创建 tool(F)，加入 pendingTools[tool_call_id]
        │
        ▼
收到 tool 结果
        │
        ▼
从 pendingTools 移除 tool_call_id
更新 tool(T) - 添加 toolrsp
        │
        ▼
pendingTools 为空？ ──否──► 继续等待
        │
       是
        ▼
恢复之前的 section 类型(F)
```

### 多工具并发场景

```
AI 同时调用两个工具:

收到 tool_call-1 (id=call_001)  
        │
        ▼
创建 tool-1(F)，pendingTools = {call_001: section}
        │
        ▼
收到 tool_call-2 (id=call_002)
        │
        ▼
创建 tool-2(F)，pendingTools = {call_001: section, call_002: section}
        │
        ▼
收到 tool 结果 (call_001)
        │
        ▼
更新 tool-1(T)，pendingTools = {call_002: section}
        │
        ▼
收到 tool 结果 (call_002)
        │
        ▼
更新 tool-2(T)，pendingTools = {}
        │
        ▼
所有工具完成，恢复 reasoning/content(F)
```

### 异常处理

| 场景 | 处理方式 |
|------|---------|
| 收到 done 时 pendingTools 不为空 | 强制闭合所有未完成的 tool，标记为异常状态 |
| 链接异常时 pendingTools 不为空 | 保存已完成的 tool，未完成的 tool 标记为中断 |
| 收到 error 时 pendingTools 不为空 | 同上，保存状态后结束 |

## Section 状态转换表

### 1. 启动

| 时机点 | 当前状态 | 转换到 | 操作 | 说明 |
|--------|---------|--------|------|------|
| 收到 reasoning | - | reasoning | 创建 reasoning (completed=false)，追加内容 | 启动后收到reasoning |
| 收到 content | - | content | 创建 content (completed=false)，追加内容 | 启动后收到content |
| 收到 tool_call 片段 | - | tool | 参数不完整：创建 tool (completed=false)，累积 toolname/toolargs；参数完整：执行工具 → 更新 tool (completed=true) | 启动后收到tool_call |
| 收到 AI 的 done | - | - | 无需操作 | 空流结束 |
| 链接异常结束 | - | - | 无需操作 | 未开始已结束 |
| 收到 AI 的 error | - | - | 无需操作 | 未开始已异常 |

### 2. 当前状态为 reasoning

| 时机点 | 当前状态 | 转换到 | 操作 | 说明 |
|--------|---------|--------|------|------|
| 收到 reasoning | reasoning | reasoning | 更新当前 reasoning | 累积内容 |
| 收到 content | reasoning | content | 闭合 reasoning → 创建 content | 标准转换 |
| 收到 tool_call 片段 | reasoning | tool | 闭合 reasoning → 创建 tool(F) | reasoning 中发起工具调用 |
| 收到 AI 的 done | reasoning | - | 闭合 reasoning | 流正常结束 |
| 链接异常结束 | reasoning | - | 闭合 reasoning | 保存已有内容 |
| 收到 AI 的 error | reasoning | - | 闭合 reasoning | 保存已有内容 |

### 3. 当前状态为 content

| 时机点 | 当前状态 | 转换到 | 操作 | 说明 |
|--------|---------|--------|------|------|
| 收到 reasoning | content | reasoning | 闭合 content → 创建 reasoning | content→reasoning 回退 |
| 收到 content | content | content | 更新当前 content | 累积内容 |
| 收到 tool_call 片段 | content | tool | 闭合 content → 创建 tool(F) | content 中发起工具调用 |
| 收到 AI 的 done | content | - | 闭合 content | 流正常结束 |
| 链接异常结束 | content | - | 闭合 content | 保存已有内容 |
| 收到 AI 的 error | content | - | 闭合 content | 保存已有内容 |

### 4. 当前状态为 tool

| 时机点 | 当前状态 | 转换到 | 操作 | 说明 |
|--------|---------|--------|------|------|
| 收到 reasoning | tool | reasoning | 闭合 tool → 创建 reasoning | tool 后还有 reasoning |
| 收到 content | tool | content | 闭合 tool → 创建 content | tool 后直接 content |
| 收到 tool_call 片段 | tool | tool | 创建新的 tool(F) | tool 后继续 tool_call |
| 收到 tool 结果 | tool | tool | 更新当前 tool(T) - 添加 toolrsp | 工具执行完成 |
| 收到 AI 的 done | tool | - | 无需操作 | tool 已 completed 或强制闭合 |
| 链接异常结束 | tool | - | 无需操作 | 保存状态 |
| 收到 AI 的 error | tool | - | 无需操作 | 保存状态 |

## Section 类型说明

| 类型 | 字段 | completed 时机 | 说明 |
|------|------|----------------|------|
| reasoning | reasoning | 转换到 content/tool 或结束时 | AI 思考过程 |
| content | content | 转换到 reasoning/tool 或结束时 | AI 回复内容 |
| tool | toolname, toolargs, toolrsp | 拿到 tool 结果时 (completed=true) | 完整工具调用（含请求和结果） |

## 关键区分

```
AI 流式输出 tool_call 片段:
┌─────────────────────────────────────────────────────────┐
│ chunk1: tool_calls=[{index:0, function:{name:"get_weather│
│ chunk2: tool_calls=[{index:0, function:{arguments:"{"city│  
│ chunk3: tool_calls=[{index:0, function:{arguments:": "北京│
└─────────────────────────────────────────────────────────┘
          ↓
   创建 tool section (completed=false)
   字段: toolname="get_weather", toolargs="{city: "北京"}"

工具执行完成拿到结果:
          ↓
   更新 tool section (completed=true)
   字段: toolname, toolargs, toolrsp={temperature: "25°C"}
```

## 状态流转示例

```
场景: 思考 → 调用工具 → 继续思考 → 给出结论

timing              sections (subSeq: type completed)
────────────────────────────────────────────────────────────
启动                [1:reasoning F]
收到 reasoning      [1:reasoning F] "让我查一下..."
收到 tool_call 片段 [1:reasoning T] "让我查一下..."  ← 闭合
                    [2:tool F] toolname="get_weather"
收到 tool_call 片段 [2:tool F] args="{city:'北京'}"
工具执行完成        [2:tool T] toolrsp={...}       ← 更新为完成
收到 reasoning      [2:tool T]
                    [3:reasoning F] "根据天气..."
收到 content        [3:reasoning T]                  ← 闭合
                    [4:content F] "北京今天25度..."
收到 AI done        [4:content T]                    ← 闭合
```
