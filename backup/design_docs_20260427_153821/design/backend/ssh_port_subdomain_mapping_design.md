# SSH 端口到四级域名映射设计

## 1. 背景与目标

### 1.1 背景
当前系统已有 SSH 环境与访问映射基础能力，但现有模型仍包含以下问题：

1. 映射域名规则不满足“四级域名 + 固定三级 hash”要求。
2. 存在“分享即免认证”语义，与当前用户隔离要求冲突。
3. 缺少“以工具方式创建映射”的完整闭环。
4. SSH 环境管理页尚未形成“按环境管理映射”的明确入口。

### 1.2 目标

1. 支持将 SSH 环境中的本地 HTTP 服务（环境 + 端口）映射到四级域名。
2. 四级域名规则：三级域名固定为 SSH 环境 ID 的 hash，四级域名由映射 label 组成。
3. 通过该域名访问时，必须通过与主前端一致的 Cookie 认证和鉴权。
4. 用户只能访问自己拥有的映射域名，不允许跨用户访问。
5. 映射能力以一个工具对外暴露，工具创建后即可访问。
6. 每个映射绑定 SSH 环境；在 SSH 环境管理中提供“映射管理”入口，可删除映射。

### 1.3 非目标

1. 本期不支持公开免登录分享。
2. 本期不支持非 HTTP 协议（如 TCP 任意转发）。
3. 本期不做跨环境复用同一映射记录。

---

## 2. 名词与域名规则

### 2.1 名词

1. SSH 环境：用户维护的远程连接配置。
2. 端口映射：将 SSH 环境内目标端口暴露为可访问域名。
3. 映射标签 label：四级域名最左侧标签。
4. 环境哈希 envHash：由 sshEnvironmentId 派生的稳定短 hash。

### 2.2 域名格式

统一格式：

`{label}.{envHash}.higooffice.ai`

说明：

1. `higooffice.ai` 为主域（二级域名）。
2. `envHash` 为三级域名，固定来自 `sshEnvironmentId` hash。
3. `label` 为四级域名，可由用户输入或系统自动生成。

### 2.3 envHash 生成策略

建议算法：

1. 输入：`sshEnvironmentId + serverSalt`。
2. 计算：`sha256`。
3. 编码：`base32`（小写）。
4. 截断：前 10 位。

约束：

1. 相同 `sshEnvironmentId` 在同一部署下稳定不变。
2. 不可逆推出原始 ID。

---

## 3. 鉴权与安全设计

### 3.1 认证方式

映射域名访问必须复用主站 Cookie 认证链路：

1. 读取与主前端一致的认证 Cookie（同主域）。
2. 完成登录态校验（含过期、刷新策略）。
3. 认证失败返回 401（页面场景可跳转登录页）。

### 3.2 授权方式

授权规则：

1. 根据 Host 解析 `label` 与 `envHash`。
2. 查找活跃映射记录。
3. 取映射所属 SSH 环境 ownerUserId。
4. `ownerUserId` 必须等于当前登录用户 ID。

处理策略：

1. 不存在映射或无权限统一返回 404（避免枚举探测）。
2. 已认证但无权限不泄露目标环境信息。

### 3.3 代理与转发安全

1. 仅允许 HTTP/HTTPS 上行转发。
2. 仅允许访问已登记 `targetPort`。
3. 增加标准转发头：`X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto`。
4. 可选附加内部审计头：`X-Higo-User-Id`、`X-Higo-Env-Id`（仅内部使用）。
5. 支持 WebSocket Upgrade，用于 dev server/HMR。

### 3.4 Cookie 域建议

1. Cookie Domain：`.higooffice.ai`。
2. Secure：true。
3. HttpOnly：true（access token 若走 Cookie）。
4. SameSite：优先 Lax；若跨站嵌入场景再评估 None + CSRF 防护。

---

## 4. 数据模型设计

## 4.1 access_mappings 字段调整

建议保留现有表并扩展字段：

1. `label`：四级域名标签（新增）。
2. `env_hash`：三级 hash（新增）。
3. `domain`：完整访问域名（新增，冗余便于查询与展示）。
4. `owner_user_id`：映射所有者（新增，写入时冗余 owner）。
5. `is_shared`：废弃（保留兼容期，不再使用）。

现有关键字段沿用：

1. `ssh_environment_id`
2. `target_port`
3. `status`
4. `created_at`

### 4.2 索引与约束

1. `UNIQUE(domain)`
2. `UNIQUE(ssh_environment_id, label)`
3. `INDEX(owner_user_id, status)`
4. `INDEX(env_hash, label)`
5. `CHECK(target_port BETWEEN 1 AND 65535)`

### 4.3 状态机

`status` 枚举：

1. `active`：可访问。
2. `inactive`：已停用，不转发。
3. `error`：健康检查失败或目标不可达（可选）。

---

## 5. 后端架构设计

### 5.1 组件拆分

新增/改造组件：

1. `AccessMappingService`：映射增删查、label/domain 生成与冲突检测。
2. `AccessMappingGatewayResolver`：按 Host 解析映射。
3. `MappedHttpProxyController`（或网关中间件）：认证、授权、反向代理。
4. `AccessMappingPolicyService`：统一 owner 校验与权限决策。

### 5.2 请求链路

域名访问链路：

1. 用户访问 `https://{label}.{envHash}.higooffice.ai/path`。
2. 网关解析 Host -> 找映射。
3. 走 Cookie 认证拿 userId。
4. 授权校验 owner。
5. 通过 SSH 连接池转发至 `127.0.0.1:{targetPort}`（在目标 SSH 环境内）。
6. 返回上游响应。

### 5.3 失败场景

1. 映射不存在：404
2. 未登录：401
3. 无权限：404
4. 环境连接不可用：502
5. 目标端口无服务：502

---

## 6. 工具设计

### 6.1 工具名

`ssh_create_port_mapping`

### 6.2 输入参数

1. `ssh_environment_id`（必填）
2. `target_port`（必填）
3. `label`（可选，不填则自动生成）
4. `purpose`（可选，供模型解释用途）

### 6.3 输出参数

1. `success`
2. `mapping_id`
3. `ssh_environment_id`
4. `target_port`
5. `label`
6. `env_hash`
7. `domain`
8. `url`（`https://{domain}`）
9. `status`

### 6.4 行为约束

1. 工具只允许给当前用户拥有的 SSH 环境创建映射。
2. 创建成功后立即返回可访问 URL。
3. 若 `(ssh_environment_id, label)` 已存在且为 active，返回已存在结果（幂等）。
4. 若 label 冲突，返回可读错误并建议候选 label。

---

## 7. API 设计（概要）

### 7.1 SSH 环境映射管理 API

1. `GET /ssh-environments/{envId}/access-mappings`
2. `POST /ssh-environments/{envId}/access-mappings`
3. `DELETE /ssh-environments/{envId}/access-mappings/{mappingId}`

说明：

1. 全部接口要求用户已登录。
2. 全部接口要求 env 为当前用户所有。
3. 不再提供 share/unshare 能力。

### 7.2 映射域名访问网关

1. `ANY https://{label}.{envHash}.higooffice.ai/{*path}`
2. 使用 Cookie 认证 + owner 鉴权后反向代理。

---

## 8. 前端交互设计

### 8.1 SSH 环境页改造

在 SSH 环境卡片增加“映射管理”按钮：

1. 点击弹出映射管理对话框。
2. 列表展示：label、domain、targetPort、status、createdAt。
3. 支持创建映射。
4. 支持删除映射。
5. 支持复制 URL/新窗口打开。

### 8.2 表单约束

1. `targetPort`：1-65535。
2. `label`：`[a-z0-9-]`，长度 2-32，不可首尾 `-`。
3. 自动展示最终域名预览：`{label}.{envHash}.higooffice.ai`。

---

## 9. 兼容性与迁移

### 9.1 兼容策略

1. 保留旧 `isShared` 字段，但接口不再暴露/使用。
2. 旧 subdomain 记录在迁移时转换为新 `label + env_hash + domain`。
3. 旧分享链接统一失效（返回 404/410，按产品策略定）。

### 9.2 数据迁移步骤

1. 新增字段：`label/env_hash/domain/owner_user_id`。
2. 按历史数据回填 `owner_user_id`（来自 ssh_environment.owner_user_id）。
3. 从历史 subdomain 解析 label（无法解析则生成 fallback label）。
4. 回填 env_hash 与 domain。
5. 建立唯一索引。
6. 下线 share 接口。

---

## 10. 可观测性

### 10.1 指标

1. `mapping_proxy_requests_total`
2. `mapping_proxy_4xx_total`
3. `mapping_proxy_5xx_total`
4. `mapping_proxy_latency_ms`
5. `mapping_active_count`

### 10.2 审计日志

1. 创建映射：userId/envId/port/domain
2. 删除映射：userId/mappingId
3. 域名访问：userId/domain/status/latency

---

## 11. 测试清单

1. 同用户创建映射并通过域名访问成功。
2. 非 owner 访问他人域名返回 404。
3. 未登录访问返回 401。
4. 删除映射后域名访问返回 404。
5. WebSocket 服务映射可用。
6. 并发创建相同 label 时仅一个成功。
7. 工具创建映射后 URL 可立即访问。

---

## 12. 风险与缓解

1. DNS/证书泛域名配置错误导致不可访问。
   缓解：发布前做环境检查脚本与健康探测。
2. Cookie 跨子域策略不一致导致登录态丢失。
   缓解：统一 Domain 与 SameSite 策略并回归测试。
3. SSH 转发链路抖动导致 502。
   缓解：连接池重试 + 明确错误页提示。
