# 前端 Cookie 化认证改造设计（仅前端）

## 1. 目标与边界

### 1.1 目标

将前端认证存储从 localStorage 切换为 Cookie，实现以下效果：

1. 前端不再从 localStorage 读取 accessToken/refreshToken 作为主路径。
2. 前端请求仍通过 Authorization Bearer 与后端交互（后端 JWT 体系不变）。
3. 保持当前自动刷新令牌与 401 重试体验。

### 1.2 本阶段边界（明确不做）

1. 不改后端 JWT 鉴权方式。
2. 不改后端 CORS 策略。
3. 不改下载链路方案。
4. 不引入后端 HttpOnly Cookie 下发。

---

## 2. 现状问题

当前前端认证主链路依赖 localStorage，存在如下问题：

1. 与浏览器原生导航/下载链路割裂，后续统一代理方案复杂。
2. token 存储路径分散（config、client、auth service、context），维护成本高。
3. 迁移到 BFF 或 Cookie 会话时缺少平滑过渡。

---

## 3. 目标架构（前端视角）

浏览器侧认证路径调整为：

1. 登录成功后将 accessToken/refreshToken 写入 Cookie（非 HttpOnly，前端可读）。
2. 请求拦截从 Cookie 读取 accessToken 并设置 Authorization 头。
3. 刷新流程从 Cookie 读取 refreshToken，刷新成功后回写 Cookie。
4. AuthContext 初始化仍按当前用户信息恢复逻辑运行，但 token 来源改为 Cookie。

说明：

1. 此阶段是存储介质切换，不是安全模型升级。
2. 由于仍由前端读取 token，本阶段防 XSS 等级与 localStorage 近似。

---

## 4. Cookie 规范

建议采用以下命名与策略：

1. access_token
2. refresh_token
3. auth_user（可选，存用户摘要，用于初始化体验）

Cookie 属性建议：

1. Path=/
2. SameSite=Lax
3. Secure：生产环境开启，开发环境关闭
4. Max-Age：
   - access_token：与当前 access token 生命周期一致
   - refresh_token：与当前 refresh token 生命周期一致

---

## 5. 迁移策略

采用三阶段渐进迁移，保证可回滚。

### Phase A：兼容双读双写

1. 读取顺序：Cookie 优先，localStorage 兜底。
2. 写入策略：Cookie + localStorage 双写。
3. 目的：兼容老会话，降低发布风险。

### Phase B：Cookie 单读单写

1. 读取策略：仅 Cookie。
2. 写入策略：仅 Cookie。
3. 保留 localStorage 清理逻辑。

### Phase C：清理阶段

1. 删除 localStorage token 相关工具与分支代码。
2. 保留必要的向后兼容迁移脚本（如首次启动清理）。

---

## 6. 代码改造点

### 6.1 新增模块

1. src/api/cookie-auth.ts
   - getCookie
   - setCookie
   - removeCookie
   - getAccessTokenFromCookie
   - getRefreshTokenFromCookie
   - clearAuthCookies

### 6.2 既有文件改造

1. src/api/config.ts
   - token 读写改为调用 cookie-auth。
   - Phase A 期间保留 localStorage 兼容分支。

2. src/api/client.ts
   - Authorization 头 token 来源改为 Cookie。
   - refresh 请求读取 refresh cookie。
   - 刷新成功后回写 cookie。

3. src/api/services/authService.ts
   - login/register/logout 的 token 持久化改为 Cookie 路径。

4. src/contexts/AuthContext.tsx
   - 初始化登录态时读取用户信息来源与 token 判定路径对齐 Cookie。
   - 维持现有事件驱动（tokenRefreshed/logout）不变。

---

## 7. 验证方案

### 7.1 功能验证

1. 登录后刷新页面，保持登录状态。
2. access 过期后自动刷新并重放请求。
3. refresh 失效后正确登出并跳转登录页。
4. 手动清理 Cookie 后，前端状态能正确恢复未登录。

### 7.2 回归验证

1. 消息流式接口可正常访问。
2. 上传工具流程不受影响。
3. 会话列表、SSH 环境列表请求无 401 回归。

---

## 8. 风险与回滚

### 8.1 主要风险

1. Cookie 解析/编码错误导致 token 丢失。
2. 双写阶段数据不一致导致边缘登录态异常。

### 8.2 回滚策略

1. 保留 localStorage 兜底开关（Phase A）。
2. 出现问题时将读取顺序切回 localStorage 优先。
3. 发布窗口内保留旧配置项，避免强制踢出所有用户。

---

## 9. 后续阶段（不在本次）

1. 后端下发 HttpOnly Cookie（安全升级）。
2. CSRF 防护方案落地。
3. CORS 与域策略统一收敛。
4. 下载链路改为原生流式下载。
