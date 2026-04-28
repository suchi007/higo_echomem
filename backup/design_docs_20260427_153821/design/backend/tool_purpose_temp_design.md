# 工具 purpose 短描述参数设计（临时稿）

## 1. 背景

当前工具卡片标题默认直接显示工具名，例如 `ssh_execute`、`ssh_upload_request`。

这会带来两个问题：

1. 用户第一眼看到的是工具实现名，而不是本次调用的业务目的。
2. 对于参数生成较慢的工具，前端需要等完整 `toolargs` JSON 解析成功后才能知道工具要做什么，反馈过慢。

本设计目标是给每次工具调用增加一个简短、稳定、可优先流式解析的“执行目的”字段 `purpose`，让工具卡片更早显示“它正在干什么”。

---

## 2. 目标

### 2.1 核心目标

1. 每个工具调用都带一个通用基础参数 `purpose`。
2. `purpose` 用于描述“本次调用的目的”，长度不超过 20 个字。
3. 模型在生成工具参数时，应优先最先生成 `purpose`。
4. 前端在 `toolargs` 流式到达时，应尽早解析出 `purpose`，无需等待完整 JSON。
5. 一旦 `purpose` 可用，工具卡片标题立即切换为 `purpose`，工具名降级为弱化辅助信息。

### 2.2 非目标

1. 不改变工具执行结果 `toolrsp` 的结构。
2. 不把 `purpose` 设计成独立数据库字段（本期先不做）。
3. 不要求前端在参数未完整时展示完整 JSON，仅要求尽快提取 `purpose`。
4. 不保证模型 100% 首先输出 `purpose`，但需要通过 schema 和提示尽量强化。

---

## 3. 参数设计

### 3.1 通用基础参数

所有工具 definition 增加统一基础参数：

```typescript
purpose: {
  type: 'string',
  description: '必填。本次调用工具的目的摘要，最多20个字。必须最先生成该字段，再生成其他参数。用于前端工具卡片标题展示。',
  maxLength: 20,
}
```

并加入各工具的 `required`。

### 3.2 参数顺序要求

各工具 schema 的 `properties` 中，`purpose` 放在第一位。

例如：

```typescript
properties: {
  purpose: { ... },
  command: { ... },
  timeout: { ... },
}
```

### 3.3 purpose 语义约束

1. 描述“这次执行要做什么”，不是重复工具名。
2. 尽量使用动宾短语。
3. 不超过 20 个字。
4. 不应包含技术噪声，如 JSON、转义符、路径长串、tool name。

示例：

1. `查看 menu_select.sh`
2. `进入 bash 交互`
3. `列出当前目录文件`
4. `上传部署脚本到服务器`

反例：

1. `ssh_execute`
2. `执行ssh_execute工具查看文件内容`
3. `cat /root/project/scripts/menu_select.sh`

---

## 4. 模型生成约束

### 4.1 schema 强化

对所有工具参数描述统一强调：

1. `purpose` 必填。
2. `purpose` 必须最先生成。
3. 先输出 `purpose`，再输出其他字段。

### 4.2 系统提示强化

建议在工具调用相关系统提示中增加统一约束：

1. 每次调用任何工具时，先生成 `purpose`。
2. `purpose` 用简短自然语言说明当前动作目的。
3. `purpose` 不超过 20 个字。

### 4.3 风险说明

即使 schema 与提示强化，模型仍可能：

1. 不把 `purpose` 放在第一位。
2. 输出过长文本。
3. 先输出其他字段再输出 `purpose`。

因此前端解析与后端校验必须按“尽力而为 + 安全兜底”设计，不能假设模型永远完全遵守。

---

## 5. 后端设计

### 5.1 工具定义层

需要修改工具 definition 注册逻辑，给所有工具 schema 自动注入 `purpose` 基础参数，而不是每个工具手写一遍。

建议位置：

1. Tool definition 注册辅助函数。
2. 或 ToolRegistryService 内统一包装。

目标：

1. 所有工具自动拥有 `purpose`。
2. 所有工具参数描述一致。
3. 避免单个工具遗漏。

### 5.2 执行层处理

工具执行器应将 `purpose` 视为展示元数据，不参与具体执行语义。

例如 `ssh_execute`：

1. `purpose` 保留在 `toolargs` 中。
2. 实际执行时忽略 `purpose`，仅使用 `command`、`timeout` 等业务参数。

### 5.3 后端校验建议

建议增加轻量校验：

1. 若 `purpose` 缺失，记录 warning。
2. 若 `purpose` 长度超过 20，按错误处理或裁剪后记录 warning。
3. 若 `purpose` 为空字符串，按缺失处理。

临时阶段可先采用“warning + 透传”，避免影响现有工具调用成功率。

---

## 6. 前端设计

### 6.1 目标

前端不等待完整 `toolargs` JSON，就能尽早解析出 `purpose`。

### 6.2 当前现状

当前 `toolargs` 是增量字符串，前端在 `SessionPage` 中主要做两件事：

1. 累积 `streamingArgs`
2. 只有在 JSON 完整时再 `JSON.parse`

这意味着：

1. `purpose` 即使已在前几个 chunk 中出现，也不能立即用于 UI。
2. 工具卡片只能先显示工具名。

### 6.3 新增前端状态

建议在 `ToolExecution` 上增加：

```typescript
displayTitle?: string
purpose?: string
purposeReady?: boolean
```

语义：

1. `purpose`：从 toolargs 中提取出的 purpose 文本。
2. `purposeReady`：是否已成功解析出有效 purpose。
3. `displayTitle`：卡片最终显示标题，优先取 `purpose`。

### 6.4 流式解析策略

前端对 `toolargs` chunk 做“专项解析”，不用于完整渲染，只用于尽早提取 `purpose`。

建议实现一个轻量级 top-level JSON key 流式解析器，只做以下事情：

1. 累积原始字符串。
2. 扫描顶层对象中的 key。
3. 一旦识别到完整的 `"purpose": "..."` 值，就立即返回。
4. 不依赖完整 JSON 收尾。

### 6.5 解析器要求

解析器只需支持当前工具参数生成模式：

1. 顶层 JSON object。
2. `purpose` 是字符串。
3. 能处理分块到达、转义引号、中文字符。

不要求：

1. 完整 JSON schema 校验。
2. 所有嵌套结构的通用流式解析。

可以把它理解为“stream json 里的单字段早提取器”。

### 6.6 UI 展示规则

当 `purposeReady=true` 后：

1. 工具卡片主标题显示 `purpose`。
2. 工具名改为弱化展示，如 caption / secondary text。
3. 若 `purpose` 尚未可用，则继续显示工具名。

建议展示层级：

1. 主标题：`purpose`
2. 次级信息：`ssh_execute`
3. 状态信息：running / completed / error

### 6.7 历史消息恢复

历史消息加载时：

1. 若 `toolargs` 已完整，可直接 `JSON.parse` 读取 `purpose`。
2. 若 `toolargs` 不完整但已有字符串，也可尝试走专项提取器。
3. 这样历史消息与实时流式消息表现保持一致。

---

## 7. 事件与状态流

### 7.1 实时流式阶段

1. 后端发送 `create(tool)`，其中 `toolname` 已知，`toolargs` 可能为空。
2. 后端陆续发送 `append(toolargs chunk)`。
3. 前端累积 `streamingArgs`。
4. 前端并行调用 `extractPurposeFromToolArgsStream()`。
5. 一旦提取成功，立即更新工具卡片标题。
6. 等完整 JSON 可解析时，再更新 `parameters`。

### 7.2 历史恢复阶段

1. 前端加载 message sections。
2. tool section 的 `toolargs` 若已完整，直接解析出 `purpose`。
3. 若不完整，则走同一专项提取器。
4. 工具卡片标题直接采用 `purpose`。

---

## 8. 兼容策略

### 8.1 老数据兼容

旧消息没有 `purpose` 时：

1. 不报错。
2. 工具卡片继续显示工具名。
3. 前端展示逻辑按 `purpose ?? tool.name` 回退。

### 8.2 老模型/异常输出兼容

若模型：

1. 没生成 `purpose`
2. 最后才生成 `purpose`
3. 生成了非法字符串

则处理方式：

1. 不中断工具流程。
2. 前端保持工具名标题。
3. 记录监控或日志，用于后续优化提示词。

---

## 9. 建议的数据结构变更

### 9.1 后端

无需新增数据库字段，暂时保持：

1. `purpose` 存在于 `toolargs` JSON 中。
2. `toolrsp` 不新增 purpose 镜像字段。

### 9.2 前端

建议扩展 `ToolExecution`：

```typescript
interface ToolExecution {
  name: string
  purpose?: string
  purposeReady?: boolean
  displayTitle?: string
  ...
}
```

展示时：

```typescript
const title = tool.displayTitle || tool.purpose || tool.name
```

---

## 10. 实施建议

### 10.1 第一阶段

1. 工具 schema 自动注入 `purpose`。
2. 更新提示词描述，强调 `purpose` 先生成。
3. 前端 `ToolExecution` 增加 `purpose/displayTitle`。
4. `SessionPage` 对 `toolargs` append 增加 purpose 专项提取。
5. `ToolCard` 标题切换为 `purpose` 优先。

### 10.2 第二阶段

1. 增加后端 purpose 合法性监控。
2. 统计模型是否按要求优先生成 purpose。
3. 如有必要，再考虑把 purpose 冗余存储为 section 独立字段。

---

## 11. 风险与权衡

### 11.1 风险

1. 模型不稳定时，purpose 可能缺失或顺序不对。
2. 轻量流式解析器若实现不严谨，可能误提取。
3. 若未来工具参数结构更复杂，专项提取器可能需要升级。

### 11.2 权衡

本方案优先选择：

1. 不改数据库 schema。
2. 不等待完整 JSON。
3. 用轻量专项解析换取更早的 UI 反馈。

这是当前阶段最小成本且收益明显的方案。

---

## 12. 验收标准

满足以下条件即认为方案达标：

1. 新生成的任意工具调用都带 `purpose` 参数。
2. `purpose` 在工具参数 schema 中位于第一位。
3. 前端在完整 JSON 结束前即可提取出 `purpose`。
4. 工具卡片标题在流式阶段能尽早切换为 `purpose`。
5. 工具名仍可见，但以弱化样式展示。
6. 历史消息加载后也能正确显示 `purpose` 标题。
7. 缺失 `purpose` 的旧数据仍能正常展示，不报错。
