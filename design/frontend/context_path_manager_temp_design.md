# Session Context Path 管理器临时设计文档（评审稿）

## 1. 目标

在右侧栏新增一个 Tab，用来管理当前 session 下的多个 `context_path`，并允许用户切换“当前对话页面展示的是该 session 的哪一个 context_path”。

这个能力要解决的不是“切换 session”，而是：

1. 同一个 session 内已经存在多个上下文路径。
2. 当前前端默认只展示根路径 `/` 的消息历史。
3. 用户无法显式看到有哪些子 context_path，也无法在 UI 中切换查看。

设计目标：

1. 右侧栏新增 `context` Tab，展示当前 session 的 context_path 列表；对用户的界面文案统一叫“上下文”。
2. 用户点击某个 context_path 后，SessionPage 切换为该路径的历史消息视图。
3. 切换后，后续历史加载、继续流式、工具交互，都以“当前选中的 context_path”为准。
4. 首期不改变 session 的概念，不新增多窗口会话视图，只做“单页单路径切换”。

---

## 2. 当前现状与问题

## 2.1 右侧栏结构现状

当前 `RightSidebar` 仅支持以下 tab：

1. `user`
2. `files`
3. `terminal`
4. `mapping`
5. `focus`

当前 `RightPanelTab` 类型定义为：

```ts
type RightPanelTab = 'user' | 'files' | 'terminal' | 'mapping' | 'focus'
```

所以从前端结构上看，增加一个新的右栏 tab 是自然扩展，而不是架构冲突。

## 2.2 SessionPage 对 context_path 的实际使用现状

当前前端并不是“完全不支持 context_path”，而是“只在消息流/历史链路里把它当参数使用，但没有可见管理入口”。

已存在能力：

1. `Message.contextPath` 已存在于前端 API 类型里。
2. 已有消息流能力可按 `context_path` 维度工作。
3. 停止流、工具输入、交互输入等能力都与 `context_path` 强关联。
4. `useSessionSendMessage` / `useSessionHistory` / `SessionPage.startStreaming` 在流式恢复时已具备按消息 `contextPath` 分流的基础。

核心缺口：

1. `getLatestMessages`、`getOlderMessages`、`getNewerMessages` 当前把 `contextPath` 写死为 `/`。
2. 前端没有“当前活跃 context_path”状态。
3. 前端没有“列出当前 session 下全部 context_path”的数据来源。
4. 右侧栏没有任何 context_path 管理或切换 UI。

所以问题不是后端完全没有 context_path 机制，而是前端只消费了根路径视图。

---

## 3. 设计结论

## 3.1 总体方案

新增一个右侧栏 tab：`context`。

它承担两个职责：

1. 展示当前 session 的 context_path 树/列表。
2. 作为 SessionPage 的“当前展示路径切换器”。

切换逻辑：

1. 用户点击某个 context_path。
2. SessionPage 更新 `activeContextPath`。
3. 当前消息列表清空并按新的 `activeContextPath` 重新加载历史。
4. 之后所有分页、续流、停止、工具输入都优先使用该 `activeContextPath`。

## 3.2 首期建议

首期不要把它做成复杂树控件，而是做成“树形感知的列表”。

即：

1. 数据结构支持父子路径。
2. UI 先用缩进列表表示层级。
3. 选中某一项即切换当前 SessionPage 视图。

这样可以先把核心能力打通，再决定是否要做展开/折叠树、路径搜索、状态徽标等增强。

---

## 4. 前端交互设计

## 4.1 新增 Tab

扩展 `RightPanelTab`：

```ts
type RightPanelTab = 'user' | 'files' | 'terminal' | 'mapping' | 'focus' | 'context'
```

右栏中新增一个“上下文”图标 tab。

标题建议：

1. Tab 标题：`上下文`
2. 面板标题：`上下文`
3. 内部枚举值、状态值、组件命名继续使用 `context` / `ContextPath`，避免与现有代码命名体系脱节

## 4.2 Context 管理器面板

建议拆出新组件：`ContextPathPanel`。

面板内容分三块：

1. 当前路径区
2. 路径列表区
3. 路径说明区

### 4.2.1 当前路径区

展示：

1. 当前 session id（可选，低强调）
2. 当前活跃路径 `activeContextPath`
3. 当前路径是否为根路径 `/`

### 4.2.2 路径列表区

每一项至少展示：

1. `context_path` 文本
2. 是否当前选中
3. 最近消息时间或最近 seq（若后端能提供）
4. 可选状态：`running` / `idle`

交互：

1. 点击项：切换当前展示路径
2. 若点击当前已选路径：不重复刷新
3. 切换后自动关闭 loading 中断旧流并发起新路径历史加载

### 4.2.3 路径说明区

用于解释：

1. `/` 是根上下文
2. 子路径一般由子代理或显式上下文切分产生
3. 当前页面只展示一个路径的消息

---

## 5. SessionPage 状态改造

## 5.1 新增状态

在 `SessionPage` 中新增：

```ts
const [activeContextPath, setActiveContextPath] = useState('/')
```

它表示“当前页面正在展示哪个 context_path 的消息”。

这个状态不是附属信息，而是消息加载与流式请求的一级输入。

## 5.2 状态影响范围

以下改造需要分两层完成：

1. 先改造消息 API 封装层：把 `context_path` 从 body/query 参数迁移到 REST 路径层级
2. 再由 `SessionPage` 的 `activeContextPath` 统一驱动这些 REST 资源接口

因此以下逻辑最终都应以 `activeContextPath` 为输入：

1. 首次历史加载
2. 向旧翻页
3. 向新翻页
4. startStreaming
5. stopStreaming
6. tool-input / interactive-input
7. 继续生成 / 继续流式恢复

## 5.3 切换路径时的行为

当 `activeContextPath` 变化时：

1. 取消当前未完成的 SSE
2. 清理当前页面的流式状态
3. 清理当前消息列表
4. 重置分页状态
5. 加载目标路径的最新消息

这样用户看到的是“当前路径的一致视图”，而不是把不同 context_path 的消息混在同一个列表里。

---

## 6. 数据来源设计

这是本方案的关键点。

## 6.1 当前 API 能做什么

当前前端消息接口可以：

1. 按 `contextPath` 拉取消息
2. 按 `contextPath` 建立 SSE
3. 按 `contextPath` 停止流
4. 按 `contextPath` 发送工具输入

当前 API 不能直接做的事：

1. 列出某个 session 下有哪些 `context_path`
2. 返回各路径的最近活跃状态摘要
3. 让历史拉取/流式/工具输入链路统一走 context-path 资源层级（而不是在 body/query 中传 `contextPath`）

## 6.2 设计结论

因此首期要新增后端接口，专门给前端提供 context_path 管理器数据。

建议新增接口：

```http
GET /sessions/:sessionId/context-paths
```

并明确 context-path 资源层级规范（强关联接口统一采用）：

```http
POST /sessions/:sessionId/context-paths/:contextPath/messages
GET  /sessions/:sessionId/context-paths/:contextPath/messages
GET  /sessions/:sessionId/context-paths/:contextPath/messages/stream
POST /sessions/:sessionId/context-paths/:contextPath/messages/stop
POST /sessions/:sessionId/context-paths/:contextPath/tool-input
POST /sessions/:sessionId/context-paths/:contextPath/interactive-input
```

说明：

1. `:contextPath` 为 URL 编码后的完整路径值（例如 `/planner/research` 编码为 `%2Fplanner%2Fresearch`）
2. `beforeSeq`、`afterSeq`、`limit` 等分页参数可以继续使用 query，但 `context_path` 不允许再出现在 body/query
3. 旧接口中通过 body/query 传 `contextPath` 的方式仅作为兼容期过渡，不再作为目标设计

返回建议：

```ts
interface SessionContextPathItem {
  contextPath: string
  parentContextPath?: string
  latestSeq?: number
  latestMessageCreatedAt?: string
  hasRunningHandler?: boolean
}

interface SessionContextPathsResponse {
  items: SessionContextPathItem[]
  defaultContextPath: string // 首期固定 '/'
}
```

为什么不建议首期纯前端推断：

1. 当前前端默认只加载 `/` 的消息，拿不到其他路径历史。
2. 即使从工具结果里能看到部分子路径，也是不完整样本。
3. 管理器的核心价值就是“看全量路径”，不能建立在局部推断上。

---

## 7. 路径列表的展示结构

虽然首期 UI 可以是缩进列表，但数据层应遵循路径树语义。

示例：

```text
/
  /planner
  /planner/research
  /planner/research/fetcher
  /ops
```

前端结构建议：

```ts
interface ContextPathNode {
  contextPath: string
  depth: number
  parentContextPath?: string
  latestSeq?: number
  latestMessageCreatedAt?: string
  hasRunningHandler?: boolean
}
```

首期可不真正构树，只要按 `contextPath` 排序并计算 `depth` 即可完成视觉缩进。

---

## 8. 与现有右栏其它 Tab 的关系

## 8.1 与 focus tab 的关系

`focus` 是“当前路径里某条消息的聚焦资源”；
`context` 是“当前 session 下路径级导航器”。

两者层级不同，不冲突：

1. `context` 负责选路径
2. `focus` 负责看当前路径下消息的焦点资源

## 8.2 与 terminal tab 的关系

`terminal` 反映的是工具流式输出；
`context` 切换后，terminal 只应展示当前路径下当前活动工具的相关交互。

因此切换 `activeContextPath` 时，建议同步清理当前工具流桥接状态，避免把旧路径的运行工具显示在新路径页面上。

---

## 9. 路由与 URL 策略

首期建议把 `activeContextPath` 放进前端路由 path 层级，不再放 query。

示例：

```text
/home/session/:sessionId/context-paths/%2Fplanner%2Fresearch
```

理由：

1. `context_path` 是 session 下的强关联资源，应体现在资源层级。
2. 路由 path 天然表达“当前正在浏览哪个 context-path 资源”。
3. 与后端 REST 层级保持一致，降低前后端语义偏差。

SessionPage 初始化时：

1. 优先读取路由 path 中的 `:contextPath`
2. 若无，则默认 `/`
3. 若 path 中的值不在接口返回的 context_path 列表内，则回退到默认路径，并修正 URL path

切换路径时：

1. 更新本地状态
2. 同步更新 URL path
3. 切换 session 时进入该 session 默认 context-path 路径，避免沿用上一个 session 的 context-path

---

## 10. 首期范围与非目标

## 10.1 首期范围

1. 右栏新增 `context` tab
2. 新增 `ContextPathPanel`
3. SessionPage 新增 `activeContextPath`
4. 历史与流式请求改为使用 `activeContextPath`
5. 新增后端接口列出 session 下全部 context_path
6. URL path 支持路径恢复

## 10.2 非目标

1. 不在首期支持同时并排查看多个 context_path
2. 不在首期支持重命名/删除 context_path
3. 不在首期支持跨路径拖拽、合并、迁移
4. 不在首期支持路径级搜索
5. 不在首期支持路径级未读计数

---

## 11. 风险与判断

## 11.1 最大风险

风险不是 UI，而是“路径清单数据源”。

如果没有独立的 `context-paths` 接口，前端做出来的管理器只能展示“已碰巧加载到的路径”，会误导用户。

## 11.2 设计判断

因此本需求更适合定义为：

1. 前端右栏交互改造
2. SessionPage 上下文路径状态化
3. 后端补一条 session 级 context_path 列表接口

三者缺一不可。

---

## 12. 建议实施顺序

1. 后端新增 `GET /sessions/:sessionId/context-paths`
2. 前端扩展 `RightPanelTab` 与 `RightSidebar`
3. 新增 `ContextPathPanel`
4. `SessionPage` 引入 `activeContextPath`
5. 历史/流式/工具输入链路改为读取 `activeContextPath`
6. 增加 URL query 同步
7. 最后再补样式细节与状态徽标

---

## 13. 评审问题

这份方案评审时建议先确认三点：

1. `context_path` 管理器是否只做“查看 + 切换”，不承担创建/编辑职责？
2. 首期是否接受新增后端接口，而不是纯前端推断？
3. `activeContextPath` 是否需要持久化到 URL query，而不只是内存态？
3. `activeContextPath` 是否需要持久化到 URL path，而不只是内存态？
