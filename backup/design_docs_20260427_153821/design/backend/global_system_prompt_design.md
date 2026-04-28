# 全局 System 片断 Prompt 设计稿

## 1. 目标

为后端引入一个全局默认的 system 片断 prompt。

目标效果：

1. 使用与 `.env` 相同的定位方式解析配置目录，并在该目录下寻找 `globalprompt.md`。
2. 每次 `AiHandlerService` 构建发给大模型的 messages 时，都将该文件内容注入到 system message 中。
3. 该机制对所有会话默认生效，无需数据库配置。
4. 文件不存在、内容为空、读取失败时应优雅降级，不影响正常对话。

非目标：

1. 本次不做 UI 配置入口。
2. 本次不做数据库持久化。
3. 本次不做多租户/用户级 prompt 覆盖。
4. 本次不做 prompt 版本管理。

---

## 2. 当前代码事实

### 2.1 消息构建入口

当前发给大模型的 messages 在以下方法中统一构建：

- `AiHandlerService.buildMessages(...)`
- 文件：`dev/service/backend/src/modules/session/ai-handler.service.ts`

当前逻辑：

1. 读取历史消息。
2. 将历史 user / assistant / tool 消息转换为 OpenAI messages 格式。
3. 返回 `result: any[]`。
4. 在 `processAiStream(...)` 中将该 messages 直接传给 `AiService.chatCompletionStream(...)`。

这说明：

`buildMessages(...)` 是插入全局 system prompt 的最佳位置。

### 2.2 当前没有统一 system message 注入层

当前 `buildMessages(...)` 只构造 user / assistant / tool 消息，没有统一的 system message 生成逻辑。

因此新增能力时，宜抽象为独立服务，而不是把文件读取逻辑直接写进 `AiHandlerService`。

---

## 3. 设计原则

1. 单一职责：prompt 文件读取、缓存、拼接逻辑独立封装。
2. 开闭原则：未来新增 session 级、用户级、环境级 prompt 时，不改 `AiHandlerService` 主体流程。
3. 低侵入：对现有 `buildMessages(...)` 改动最小。
4. 安全降级：文件缺失或读取失败时，只记录日志，不阻断 AI 请求。
5. 可观测：日志中应能判断本次请求是否成功注入了全局 prompt。

---

## 4. 文件定位约定

采用“与 `.env` 同源”的定位策略，不写死 backend 目录。

已知当前配置加载方式（`ConfigModule.forRoot`）：

1. `envFilePath: ['.env', '.env.local']`
2. 解析基准目录为 `process.cwd()`

因此 `globalprompt.md` 定位规则建议为：

1. 启动流程在加载 `.env` 时，显式将该 `.env` 绝对路径注入环境变量（例如 `ENV_FILE_ABSPATH`）。
2. `GlobalSystemPromptService` 直接以 `path.dirname(ENV_FILE_ABSPATH)` 作为配置目录，拼接 `globalprompt.md`。
3. 仅当 `ENV_FILE_ABSPATH` 缺失时，才回退到 `path.resolve(process.cwd(), 'globalprompt.md')`。

说明：

1. 不再为 `globalprompt.md` 单独执行一套 `.env` 搜索逻辑。
2. `globalprompt.md` 与实际生效的 `.env` 始终对齐。

可选扩展（非必需）：

1. 支持 `GLOBAL_SYSTEM_PROMPT_FILE` 显式指定文件路径。
2. 若该变量存在，则优先使用该路径。

---

## 5. 模块设计

建议新增一个独立服务：

- `dev/service/backend/src/modules/session/global-system-prompt.service.ts`

职责：

1. 以“与 `.env` 同源”的方式定位并读取 `globalprompt.md`。
2. 缓存内容。
3. 提供统一接口给 `AiHandlerService` 调用。
4. 在必要时支持按文件 mtime 自动刷新。

### 5.1 服务接口建议

```ts
interface GlobalSystemPromptService {
  getPrompt(): Promise<string | null>
  getSystemMessage(): Promise<{ role: 'system'; content: string } | null>
}
```

说明：

1. `getPrompt()` 返回原始文本。
2. `getSystemMessage()` 返回可直接插入 OpenAI messages 的结构。

---

## 6. 缓存策略

### 6.1 推荐方案：mtime 缓存

服务内部维护：

```ts
interface PromptCache {
  filePath: string
  exists: boolean
  mtimeMs: number
  content: string | null
  loadedAt: number
}
```

读取流程：

1. 若文件不存在：缓存 `exists=false`，返回 `null`。
2. 若文件存在：读取 `stat.mtimeMs`。
3. 若 mtime 未变化：直接返回缓存内容。
4. 若 mtime 变化：重新读取文件并更新缓存。

这样可以兼顾：

1. 平时请求性能。
2. 修改 `globalprompt.md` 后无需重启服务即可生效。

### 6.2 不推荐方案

1. 每次请求都重新读文件：简单但无谓增加 IO。
2. 只在启动时读一次：实现简单，但修改文件后必须重启服务，不利于运营调整。

---

## 7. 注入位置设计

### 7.1 推荐注入点

在 `AiHandlerService.buildMessages(...)` 末尾返回前，将 system message 插入到最前面：

```ts
const systemMessage = await this.globalSystemPromptService.getSystemMessage()
return systemMessage ? [systemMessage, ...result] : result
```

理由：

1. system message 应位于 messages 最前面。
2. 不影响历史消息构建逻辑。
3. 插入顺序清晰，容易测试。

### 7.2 优先级语义

当前 V1 只定义一种 system 来源：全局默认片断。

因此优先级很简单：

1. 全局 system 片断
2. 历史 user / assistant / tool messages

后续若增加 session 级或用户级 system prompt，可扩展为：

1. 全局默认 system
2. 业务上下文 system
3. session 自定义 system
4. 历史消息

V1 暂不实现后 2 类。

---

## 8. 内容格式约定

`globalprompt.md` 作为纯文本/Markdown 内容读取，不做 Markdown 渲染。

注入给模型时直接作为 `content` 字符串。

示例：

```md
你是 HIGO Office 的 AI 助手。

回答时请遵循：
1. 优先给出可执行结论。
2. 涉及文件或命令时尽量准确。
3. 若信息不足，明确指出缺失前提。
```

发送给模型时变成：

```ts
{
  role: 'system',
  content: '<globalprompt.md 原始文本>'
}
```

---

## 9. 错误处理与降级

### 9.1 文件不存在

行为：

1. 记录 debug/info 日志。
2. 返回 `null`。
3. 不阻塞主流程。
4. 日志需打印本次解析到的目标路径，便于排查定位差异。

### 9.2 文件为空

行为：

1. 视为未配置。
2. 返回 `null`。
3. 不插入空 system message。

### 9.3 文件读取失败

行为：

1. 记录 warn/error 日志。
2. 返回 `null`。
3. AI 正常继续，不抛出给用户。

### 9.4 编码异常

默认按 UTF-8 读取。

若读取失败：

1. 记录错误。
2. 降级为无全局 prompt。

---

## 10. 日志建议

在 `GlobalSystemPromptService` 中增加日志：

1. 启动后首次加载是否成功。
2. 文件不存在。
3. 检测到 mtime 变化并重新加载。
4. 本次请求是否注入了 system prompt（debug 级别即可）。

日志示例：

```text
[GlobalSystemPrompt] loaded globalprompt.md (length=328)
[GlobalSystemPrompt] file not found, skip injection
[GlobalSystemPrompt] prompt file changed, reloading
[GlobalSystemPrompt] system prompt injected into messages
```

---

## 11. 代码改动建议

### 11.1 新增文件

1. `dev/service/backend/src/modules/session/global-system-prompt.service.ts`

### 11.2 修改文件

1. `dev/service/backend/src/modules/session/session.module.ts`
- 将 `GlobalSystemPromptService` 注册为 provider。

2. `dev/service/backend/src/modules/session/ai-handler.service.ts`
- 注入 `GlobalSystemPromptService`。
- 在 `buildMessages(...)` 返回前插入 system message。

### 11.3 可选新增文件

1. `<env 文件同目录>/globalprompt.md`
- 提供默认示例内容。
- 若仓库不希望提交默认 prompt，也可只在 `.env.example` 或 README 中说明。

---

## 12. 伪代码

### 12.1 GlobalSystemPromptService

```ts
@Injectable()
export class GlobalSystemPromptService {
  private cache: PromptCache | null = null

  private resolvePromptPath(): string {
    const envAbsPath = process.env.ENV_FILE_ABSPATH
    if (envAbsPath) {
      return path.join(path.dirname(envAbsPath), 'globalprompt.md')
    }
    return path.resolve(process.cwd(), 'globalprompt.md')
  }

  async getPrompt(): Promise<string | null> {
    const filePath = this.resolvePromptPath()
    try {
      const stat = await fs.promises.stat(filePath)
      if (this.cache && this.cache.exists && this.cache.filePath === filePath && this.cache.mtimeMs === stat.mtimeMs) {
        return this.cache.content
      }

      const content = await fs.promises.readFile(filePath, 'utf8')
      const trimmed = content.trim()
      this.cache = {
        filePath,
        exists: true,
        mtimeMs: stat.mtimeMs,
        content: trimmed || null,
        loadedAt: Date.now(),
      }
      return this.cache.content
    } catch (error) {
      this.cache = {
        filePath,
        exists: false,
        mtimeMs: 0,
        content: null,
        loadedAt: Date.now(),
      }
      return null
    }
  }

  async getSystemMessage() {
    const prompt = await this.getPrompt()
    return prompt ? { role: 'system' as const, content: prompt } : null
  }
}
```

### 12.2 AiHandlerService 集成

```ts
private async buildMessages(...) {
  const result = [...historyMessages]
  const systemMessage = await this.globalSystemPromptService.getSystemMessage()
  return systemMessage ? [systemMessage, ...result] : result
}
```

---

## 13. 测试建议

### 13.1 单元测试

1. 文件不存在时返回 `null`。
2. 文件为空时返回 `null`。
3. 文件存在时返回正确内容。
4. mtime 未变化时复用缓存。
5. mtime 变化时重新加载。

### 13.2 集成测试

1. `buildMessages(...)` 返回结果首项为 system message。
2. 删除 `globalprompt.md` 后，messages 不包含 system message。
3. 修改 `globalprompt.md` 后，新请求拿到最新内容。

---

## 14. 风险与注意事项

1. 若 global prompt 写得过长，会挤占上下文窗口。
2. 若内容不稳定，可能影响所有会话行为，应谨慎运维修改。
3. 若未来引入多层 prompt，需要定义合并顺序，避免 system 指令冲突。

建议：

1. 控制 `globalprompt.md` 在几百字到一两千字内。
2. 用明确、稳定、平台级规则，不放会频繁变化的业务指令。

---

## 15. 推荐结论

V1 推荐方案：

1. 新增 `GlobalSystemPromptService`。
2. 通过与 `.env` 同源的定位机制解析 `globalprompt.md`。
3. 使用 mtime 缓存。
4. 在 `AiHandlerService.buildMessages(...)` 返回前插入首个 system message。
5. 文件不存在或读取失败时静默降级。

这个方案对当前代码侵入最小，结构清晰，并且为后续扩展 session/user 级 prompt 预留了良好边界。
