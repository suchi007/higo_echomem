# 前端架构（React + Vite）

## 1. 启动与根容器
前端主入口：dev/service/frontend/src/main.tsx
- BrowserRouter
- AuthProvider
- MUI ThemeProvider + CssBaseline

路由入口：dev/service/frontend/src/App.tsx
- 公共页: /, /login, /register
- 私有区: /home/*（PrivateRoute）

## 2. Home 壳层布局
HomePage 是业务壳层，负责三栏协同：
- LeftSidebar: 会话列表、功能入口
- 中间内容区: SessionPage/Sandbox/GlobalConfig/Promotion
- RightSidebar: 用户/文件/终端/映射/聚焦

布局具备响应式状态机：
- 左栏 persistent/temporary 切换
- 右栏 closed/level1/level2 三态

## 3. SessionPage 是复杂交互核心
SessionPage 通过 hooks 组合完成“会话页内核”：
- 历史与发送: useSessionHistory/useSessionSendMessage
- SSE 分片处理: useSessionStreamSections
- 工具流桥接: useToolStreamBridge
- 终端交互: useInteractiveTerminalTool/useTerminalToolInputActions
- 上传交互: useUploadToolInteraction
- 滚动与视图稳定: useMessageListScroll

这体现了“编排组件 + 细粒度 hook”的结构。

## 4. 前端 API 层
api/client.ts 提供统一请求能力：
- 统一 base URL 与 headers
- cookie 凭证请求
- CSRF header 注入
- 401 自动刷新与并发刷新锁
- 统一 ApiError

业务接口再分层到 services 目录（session/message/ssh/settings 等）。

## 5. 页面与组件边界
页面层：
- 功能页面负责业务编排与路由参数

组件层：
- chat 目录负责消息渲染与交互片段
- common 目录负责通用 UI/交互容器

状态流：
- AuthContext 负责登录态
- 页面内局部状态 + 事件总线（window CustomEvent）协同

## 6. 前端架构特征总结
- 优点: hooks 拆分细，交互链条可测试、可替换
- 风险: 事件驱动较多，跨组件事件可能增加隐式耦合
- 适配性: 对流式响应、工具卡、终端卡等复杂 UI 支持良好