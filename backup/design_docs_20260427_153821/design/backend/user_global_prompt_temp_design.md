# 用户全局提示词配置临时设计

## 1. 目标

为每个用户提供一份“用户级全局提示词配置”。

当用户在左侧边栏的“全局配置”菜单中完成配置后：

1. 该提示词会在该用户所有对话的上下文构造阶段自动注入到 system prompt 中。
2. 注入范围覆盖该用户的所有 session、所有 context_path。
3. 主要用途是描述用户特有的环境特征、工作约束、术语习惯、固定目录结构、常用 SSH 环境说明等。

非目标：

1. 本次不做会话级提示词配置。
2. 本次不做 SSH 环境级提示词配置。
3. 本次不做多份配置版本管理。
4. 本次不做 prompt 模板变量系统。

---

## 2. 背景与现状

当前系统已经存在一份全局默认 system prompt：

1. 后端通过 `globalprompt.md` 读取系统级公共提示词。
2. 在 `ContextAssemblyService.buildMessages(...)` 中构造最终发给模型的 messages。
3. 当前 system prompt 来源只有系统级文件，没有用户级覆盖层。

这导致：

1. 用户个体差异只能通过会话历史反复表达，无法稳定前置。
2. 用户环境特征（例如固定路径、固定工具链、特殊规则）不能持续作用于所有对话。
3. 前端缺少一个用户级“全局配置”入口去承载这类长期配置。

---

## 3. 用户体验设计

### 3.1 入口位置

在左侧边栏新增或补充“全局配置”菜单项。

该菜单下新增一个配置项：

1. 名称：用户全局提示词
2. 说明：作用于当前用户的所有对话，用于描述你个人特有的环境与约束

### 3.2 页面形态

采用简单表单页或抽屉页即可，包含：

1. 文本域：支持多行 Markdown / 纯文本输入
2. 保存按钮
3. 清空按钮
4. 说明文案：
   - 会自动注入到你所有对话的 system prompt
   - 适合填写环境特征、目录结构、术语偏好、长期约束
   - 不建议填写临时任务目标

### 3.3 生效语义

保存成功后：

1. 不需要重启服务。
2. 该用户后续所有新请求都会携带此提示词。
3. 已存在的 session 不需要迁移；下一次发送消息时自动生效。

清空后：

1. 立即停止注入。
2. 历史消息不回写，只影响后续上下文构造。

---

## 4. 最小数据模型

本次采用最小实现，不新增通用 settings JSON 存储层，直接挂在用户维度。

推荐新增用户字段：

```ts
interface UserGlobalPromptProfile {
  userId: string;
  globalPromptText: string | null;
  globalPromptUpdatedAt: string | null;
}
```

数据库建议：

1. 在 `users` 表新增 `global_prompt_text`，类型 `TEXT NULL`
2. 在 `users` 表新增 `global_prompt_updated_at`，类型 `DATETIME NULL`

理由：

1. 一用户一份配置，直接挂在 `users` 上最简单。
2. 不需要单独建表，不引入 join 成本。
3. 不需要提前设计通用 settings schema。

不建议本次新增 `enabled` 字段：

1. 空内容即可代表未配置。
2. 如需停用，可直接清空。
3. 减少 UI 和 API 复杂度。

---

## 5. 后端注入设计

### 5.1 注入来源

最终 system prompt 由两层组成：

1. 系统级全局提示词：来自 `globalprompt.md`
2. 用户级全局提示词：来自当前登录用户配置

### 5.2 拼装顺序

推荐顺序：

1. 系统级全局提示词
2. 用户级全局提示词

原因：

1. 系统级提示词是平台规则，优先级更高。
2. 用户级提示词是对个人环境的补充说明，应在系统规则之后追加。

### 5.3 最终注入格式

若两者都存在，建议合并为单条 system message，而不是两条并列 system message。

推荐格式：

```md
{系统级全局提示词内容}

---

# 当前用户全局提示词
以下内容由当前登录用户配置，适用于该用户的所有对话，请将其视为稳定背景信息，而不是本轮临时任务：

{用户配置内容}
```

若仅存在用户级提示词，则 system message 仍可单独生成：

```md
# 当前用户全局提示词
以下内容由当前登录用户配置，适用于该用户的所有对话，请将其视为稳定背景信息，而不是本轮临时任务：

{用户配置内容}
```

### 5.4 注入位置

注入点仍应位于 `ContextAssemblyService.buildMessages(...)` 所在的上下文组装流程。

建议新增独立服务，例如：

1. `UserGlobalPromptService`：负责读取/更新用户配置
2. `SystemPromptComposerService`：负责组合系统级 prompt 与用户级 prompt

最小实现也可以只新增 `UserGlobalPromptService`，并在现有 `GlobalSystemPromptService` 基础上由 `ContextAssemblyService` 负责合并。

推荐职责分层：

1. `GlobalSystemPromptService`：读系统级文件 prompt
2. `UserGlobalPromptService`：读用户级数据库 prompt
3. `ContextAssemblyService`：合成最终 system message 并注入 messages[0]

---

## 6. 后端接口设计

本次新增独立 API，而不是把大段文本直接塞进现有 `GET /settings` / `PUT /settings` 聚合接口。

理由：

1. 文本体量可能明显大于普通设置项。
2. 后续更容易扩展版本、校验、审计。
3. 前端“全局配置”页可按模块独立加载与保存。

新增资源命名建议：

1. `GET /settings/user-global-prompt`
2. `PUT /settings/user-global-prompt`
3. `DELETE /settings/user-global-prompt`

资源模型：

```ts
interface UserGlobalPromptSettings {
  content: string;
  isConfigured: boolean;
  updatedAt?: string;
}
```

语义：

1. `content`：当前配置全文；未配置时返回空字符串
2. `isConfigured`：是否存在有效配置（`trim(content).length > 0`）
3. `updatedAt`：最后更新时间，未配置时可为空

---

## 7. 校验与限制

### 7.1 内容校验

后端保存时建议做如下校验：

1. 去除首尾空白后为空：视为清空
2. 最大长度限制：建议 8000 字符
3. 仅接受 UTF-8 文本

### 7.2 为什么限制 8000 字符

1. 该配置会进入每次上下文构造，必须控制 token 成本。
2. 该能力用于“稳定背景信息”，不是长篇知识库。
3. 超长内容更适合存入 skill 或文件，并在需要时引用。

### 7.3 安全约束

1. 仅允许用户读取和修改自己的配置。
2. 不允许管理员接口越权复用同一路径。
3. 不对内容做模板执行或变量展开，按纯文本处理。

---

## 8. 错误处理

### 8.1 获取配置失败

1. `GET` 接口正常返回错误码
2. 上下文构造场景下若读取用户配置失败，应记录日志并降级为“不注入用户级提示词”，不能阻塞对话

### 8.2 保存失败

1. 长度超限：返回 400
2. 未登录：返回 401
3. 用户不存在：返回 404 或按鉴权统一处理

### 8.3 删除失败

1. 若本来就不存在，也应返回 204，保持幂等

---

## 9. 可观测性

建议增加以下日志：

1. 用户全局提示词读取成功：记录 userId、长度
2. 用户全局提示词保存成功：记录 userId、长度、更新时间
3. 用户全局提示词删除成功：记录 userId
4. 上下文构造时注入成功：记录 sessionId、contextPath、是否包含用户 prompt

注意：

1. 日志中不要打印全文，避免泄露敏感环境信息

---

## 10. API 草案

### 10.1 获取用户全局提示词

`GET /settings/user-global-prompt`

返回：

```json
{
  "code": 0,
  "data": {
    "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。",
    "isConfigured": true,
    "updatedAt": "2026-04-16T17:30:00Z"
  }
}
```

### 10.2 保存用户全局提示词

`PUT /settings/user-global-prompt`

请求：

```json
{
  "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。"
}
```

返回：

```json
{
  "code": 0,
  "data": {
    "content": "我默认在公司内网环境工作，项目根目录通常位于 /workspace。",
    "isConfigured": true,
    "updatedAt": "2026-04-16T17:30:00Z"
  }
}
```

### 10.3 清空用户全局提示词

`DELETE /settings/user-global-prompt`

返回：

```json
{
  "code": 0,
  "data": {
    "cleared": true
  }
}
```

---

## 11. 推荐实施顺序

1. 数据库迁移：`users` 表新增 `global_prompt_text`、`global_prompt_updated_at`
2. 新增后端 service + controller + dto
3. 接入 `ContextAssemblyService` 的 system prompt 合成逻辑
4. 左侧边栏新增“全局配置”入口与配置页
5. 联调验证：保存后新请求立即生效、清空后立即失效

---

## 12. 后续可扩展方向

1. 支持“启用/停用但保留内容”
2. 支持按 SSH 环境追加环境级 prompt
3. 支持提示词长度提示与 token 估算
4. 支持审计日志与历史版本回滚