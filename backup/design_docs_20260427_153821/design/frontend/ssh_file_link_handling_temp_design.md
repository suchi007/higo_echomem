# SSH 文件链接处理临时设计稿

## 1. 目标与范围

本设计用于规范聊天消息中的链接点击行为，重点处理以下两类链接：

1. SSH 文件链接：`/ssh-environments/{envId}/files/{path}`（允许存在统一 API 前缀）
2. 其他普通链接（站内或站外）

路径匹配补充：

1. 系统使用单一同源 API 前缀：`/api`。
2. 识别规则应基于 URL pathname 的后缀结构，而不是硬编码固定前缀值。

目标行为：

1. 点击 SSH 文件链接后，先进行受控请求（带 Bearer）。
2. 若可预览：弹出预览窗，且预览窗内提供下载按钮。
3. 若不可预览：不打开预览，仅提供下载入口。
4. 对其他类型链接：提示用户判断安全性，用户确认后可新窗口打开。

非目标：

1. 不在本次中改造后端协议。
2. 不在本次中引入全局权限系统重构。
3. 不在本次中支持视频在线播放等复杂媒体能力。

---

## 2. 设计原则

1. 开闭原则：新增文件预览类型时，不修改主流程，仅新增策略实现。
2. 单一职责：渲染层、交互编排层、文件访问层、预览策略层、弹窗展示层分离。
3. 控制文件体积：避免将复杂逻辑继续堆积在单个聊天渲染文件中。
4. 可回退：关键流程失败时，统一降级到下载或取消，不破坏聊天主流程。
5. 协议一致性：必须复用现有鉴权与刷新机制，避免出现新链路认证行为分叉。

---

## 3. 现状与问题

当前聊天正文渲染组件中，Markdown 链接可直接触发浏览器导航。对于 SSH 文件链接，这会绕过前端受控 API 请求路径，导致认证头无法按预期参与导航请求，容易产生 401。

另外，链接行为目前与渲染逻辑耦合度较高，不利于持续扩展（如新增 MIME 预览策略、外链风险策略等）。

---

## 4. 总体架构

### 4.1 分层

1. 渲染层（Chat Markdown Renderer）
- 职责：只负责渲染内容和抛出链接点击事件。
- 不负责：文件请求、MIME 判断、下载逻辑。

2. 交互编排层（Link Action Orchestrator）
- 职责：接收点击事件，识别链接类型，路由到 SSH 文件流程或外链安全流程。

3. 文件访问层（SSH File Access Service）
- 职责：通过受控 fetch 获取文件响应头和内容（Blob/文本片段）。
- 复用现有 token 注入机制，不直接使用浏览器导航。
- 预览请求优先使用 `Range` 小片段读取，避免大文件一次性拉取。

4. 预览决策层（Preview Strategy Registry）
- 职责：根据 Content-Type、Content-Disposition、文件大小等判断是否可预览。
- 通过策略注册实现可扩展。

5. 展示层（Dialog Components）
- 职责：展示预览弹窗、外链安全确认弹窗、下载提示。

### 4.2 关键收益

1. 业务逻辑与渲染解耦，避免聊天组件持续膨胀。
2. 新增预览格式时仅添加策略文件，主流程稳定。
3. 可统一处理错误码并提供一致用户反馈。

---

## 5. 模块拆分建议

以下为建议新增文件（临时命名，可按项目规范微调）：

1. `dev/service/frontend/src/features/link-handler/types.ts`
- 定义链接分类、预览结果、弹窗状态等类型。

2. `dev/service/frontend/src/features/link-handler/urlClassifier.ts`
- 实现链接分类：
  - `ssh-file`
  - `external-link`
  - `other`

3. `dev/service/frontend/src/features/link-handler/sshPathParser.ts`
- 解析 `/ssh-environments/{envId}/files/{path}`（兼容统一前缀与完整 URL）。
- 负责安全解码 path（保留层级斜杠语义，避免双重解码）。

4. `dev/service/frontend/src/features/link-handler/previewStrategies.ts`
- 定义 PreviewStrategy 接口与策略注册表。
- 内置策略：文本、图片、PDF（可选）、fallback 下载。

5. `dev/service/frontend/src/features/link-handler/linkOrchestrator.ts`
- 实现主编排流程。
- 输入：点击事件、href。
- 输出：UI 动作（打开预览、仅下载、弹安全提示）。

6. `dev/service/frontend/src/features/link-handler/useLinkHandler.ts`
- React Hook，封装状态机与回调，给页面/组件使用。

7. `dev/service/frontend/src/components/link-dialogs/FilePreviewDialog.tsx`
- 文件预览弹窗，带下载按钮。

8. `dev/service/frontend/src/components/link-dialogs/ExternalLinkSafetyDialog.tsx`
- 外链安全确认弹窗。

9. `dev/service/frontend/src/api/clientRaw.ts`（或扩展现有 client）
- 提供原始响应请求能力（Response/Blob）。
- 必须复用 `client.ts` 现有 token 注入与 401 刷新逻辑，不新增独立认证分支。

10. `dev/service/frontend/src/api/services/sshFileService.ts`
- 暴露 SSH 文件受控访问方法，供编排层调用。

---

## 6. 数据契约（前端内部）

### 6.1 链接类型

```ts
export type LinkKind = 'ssh-file' | 'external-link' | 'other'
```

### 6.2 SSH 文件标识

```ts
export interface SSHFileTarget {
  envId: string
  path: string
  originalHref: string
}
```

### 6.3 文件元信息

```ts
export interface FileMeta {
  contentType: string
  contentLength?: number
  contentDisposition?: string
  fileName?: string
}
```

### 6.4 预览决策结果

```ts
export type PreviewDecision =
  | { type: 'preview-text' }
  | { type: 'preview-image' }
  | { type: 'preview-pdf' }
  | { type: 'download-only'; reason: string }
```

---

## 7. 关键流程

### 7.1 SSH 文件链接点击流程

1. 捕获链接点击。
2. `urlClassifier` 识别为 `ssh-file`。
3. 阻止默认跳转。
4. 先调用 `sshFileService.fetchPreviewProbe(...)`（带 `Range`）获取响应头与小片段内容。
5. `previewStrategies` 给出 `PreviewDecision`。
6. 根据决策执行：
- 可预览：打开 `FilePreviewDialog`，并提供下载按钮。
- 仅下载：展示明确下载动作（按钮），不自动发起下载。

说明：

1. 最终下载动作使用 `sshFileService.downloadFile(...)` 拉取完整内容。
2. 文本预览建议先展示探测片段，必要时再按需追加读取。

### 7.2 其他链接点击流程

1. 识别为 `external-link` 或 `other`。
2. 弹出 `ExternalLinkSafetyDialog`。
3. 用户确认后执行 `window.open(url, '_blank', 'noopener,noreferrer')`。

---

## 8. 预览判定规则（V1）

### 8.1 可预览 MIME（白名单）

1. `text/*`
2. `application/json`
3. `application/xml`
4. `image/*`
5. `application/pdf`（可选，若前端 PDF 体验可接受）

### 8.2 强制下载条件

1. 响应头包含 `Content-Disposition: attachment`。
2. `Content-Type` 不在白名单中。
3. 文件大小超过预览阈值（建议 8MB，可配置）。
4. 后端返回不支持预览相关错误（如 415）。
5. 探测请求无法获得稳定 MIME 信息，且扩展名/签名判断也不满足预览条件。

---

## 9. 错误与降级策略

1. 401：提示登录状态失效，触发统一登录恢复流程。
2. 403：提示无权限访问该文件。
3. 404：提示文件不存在或路径失效。
4. 413/415：提示不支持预览，提供下载选项。
5. 网络异常：展示重试入口，不阻塞聊天页面其他操作。

补充：

1. 对 401 场景，不应继续触发下载提示，应优先进入登录恢复路径。
2. 对 403/404 场景，不应展示“可下载”动作，避免误导用户重复失败。

---

## 10. 对现有文件的改动边界

1. `dev/service/frontend/src/components/chat/ContentBlock.tsx`
- 仅保留渲染与事件接入。
- 增加最小化调用：将链接点击委托给 `useLinkHandler` 返回的处理函数。
- 不引入大量业务分支。

2. `dev/service/frontend/src/api/client.ts`
- 可选择最小扩展原始请求能力，或新增独立 `clientRaw.ts`。
- 避免在此混入预览决策逻辑。

3. `dev/service/frontend/src/api/services/sshEnvironmentService.ts`
- 保持 SSH 环境管理职责。
- 文件读取建议放新服务 `sshFileService.ts`，避免语义混杂。

---

## 11. 状态机建议

```text
idle
  -> loading-ssh
    -> preview-ready
    -> download-only
    -> error

idle
  -> external-confirm
    -> idle (cancel)
    -> idle (confirmed-opened)
```

说明：

1. `loading-ssh` 仅用于 SSH 文件受控请求阶段。
2. `external-confirm` 与 SSH 流程解耦，便于后续叠加域名白名单策略。

---

## 12. 测试建议

1. 单元测试
- `urlClassifier`：覆盖相对路径、绝对路径、非法路径。
- `previewStrategies`：覆盖 MIME、大小阈值、attachment 优先级。

2. 组件测试
- 点击 SSH 链接后，正确进入预览或下载分支。
- 点击外链后，必须先出现安全弹窗。

3. 集成测试
- 模拟 401/403/404/415，验证用户提示与降级路径。

---

## 13. 里程碑拆分（建议）

1. M1（最小可用）
- 链接分类 + SSH 受控下载 + 外链安全确认。

2. M2（预览能力）
- 文本/图片预览弹窗 + 下载按钮。

3. M3（增强）
- PDF 预览、文件名解析优化、域名白名单。

---

## 14. 待确认项

1. 预览大小阈值默认值（建议 8MB）。
2. PDF 是否纳入 V1。
3. 不可预览场景是否自动触发下载，还是先给用户确认。
4. 外链安全提示是否加入域名信誉文案或白名单跳过。

---

## 15. 临时结论

本稿建议通过“链接编排层 + 预览策略层 + 独立弹窗组件”完成本次需求，既满足 SSH 文件链接的安全可控访问，也确保未来扩展时遵循开闭原则，避免单一文件持续膨胀。
