# 前端 Cookie 化认证改造清单（仅前端）

## 0. 约束确认

1. 后端 JWT 认证不改。
2. 后端 CORS 不改。
3. 下载方案不改。
4. 本次仅做前端 token 存储切换。

---

## 1. Phase A（双读双写）

### 1.1 新建 Cookie 工具模块

1. 新建 src/api/cookie-auth.ts。
2. 实现 getCookie。
3. 实现 setCookie（支持 maxAge、sameSite、secure、path）。
4. 实现 removeCookie。
5. 实现 getAccessTokenFromCookie。
6. 实现 getRefreshTokenFromCookie。
7. 实现 clearAuthCookies。

验收：

1. 能在浏览器开发者工具看到 access_token 与 refresh_token。

### 1.2 改造 config.ts

1. setAuthToken 改为写 Cookie + localStorage。
2. getAuthToken 改为 Cookie 优先，localStorage 兜底。
3. removeAuthToken 改为删 Cookie + 清 localStorage。

验收：

1. 老用户（仅 localStorage 有 token）仍可无感登录。

### 1.3 改造 client.ts

1. Authorization 头 token 来源切到 getAuthToken（已 Cookie 优先）。
2. refresh 流程读取 refresh_token 的 Cookie 值。
3. 刷新成功后更新 Cookie（并保留 localStorage 双写）。

验收：

1. access 过期后自动刷新仍可成功。

### 1.4 改造 authService.ts

1. login 成功后持久化路径使用新的 config API。
2. logout 清理 Cookie 与 localStorage。

验收：

1. 登录后 Cookie 存在。
2. 登出后 Cookie 与 localStorage 都清空。

### 1.5 改造 AuthContext.tsx

1. 初始化登录态逻辑保持不变，但依赖新的 token 来源。
2. 保持 tokenRefreshed / logout 事件逻辑不变。

验收：

1. 刷新页面后 isLoggedIn 与 user 恢复正常。

---

## 2. Phase B（Cookie 单读单写）

1. config.ts 去掉 localStorage 兜底读取。
2. setAuthToken/removeAuthToken 去掉 localStorage 写入。
3. AuthContext 初始化仅依据 Cookie 路径。

验收：

1. localStorage 无 token 时系统仍可正常运行。

---

## 3. Phase C（清理）

1. 删除 localStorage token 相关遗留工具函数。
2. 删除仅服务于兼容窗口的分支代码。
3. 更新 README 与开发说明。

验收：

1. 全局检索无旧 token key 的业务依赖。

---

## 4. 回归测试矩阵

### 4.1 认证相关

1. 登录成功。
2. 刷新页面保持登录。
3. access 过期自动刷新。
4. refresh 过期自动登出。
5. 手动删除 cookie 后回到未登录。

### 4.2 业务链路

1. 会话列表加载正常。
2. 发送消息、流式响应正常。
3. SSH 环境列表与上传流程正常。

---

## 5. 发布与回滚

### 发布前

1. 先发 Phase A（双读双写）。
2. 观察 1 个版本周期。

### 回滚策略

1. 如出现大面积登录态异常，立刻切回 localStorage 优先读取。
2. 保留 cookie 写入，避免二次迁移成本。
