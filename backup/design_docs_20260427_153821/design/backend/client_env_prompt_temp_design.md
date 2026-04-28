# 消息发送携带客户端环境上下文设计（临时）

## 1. 背景

当前模型可见的上下文主要来自服务端运行环境与会话历史。

在用户询问“现在时间”“本地语言”“所在时区”等问题时，模型缺少客户端环境信息，容易默认使用服务器信息，导致回答与用户真实环境不一致。

目标是在不改变聊天展示语义的前提下，让模型在每次用户发消息时都能拿到一段客户端环境信息。

---

## 2. 目标与非目标

### 2.1 目标

1. 扩展发送消息接口，在请求体携带客户端环境信息。
2. 在构建模型输入消息时，为当前轮用户输入增加一个“环境说明 user 消息”。
3. 给模型形成两个连续 user 消息：
   1. 第一个 user：客户端环境信息（仅参与模型推理）。
   2. 第二个 user：用户真实输入内容（现有展示逻辑不变）。
4. 环境信息不在聊天区展示，不污染消息历史返回结构。

### 2.2 非目标

1. 本期不做长期环境画像，不跨轮持久化环境信息。
2. 本期不强依赖地理位置；位置仅在前端获得授权时可选携带。
3. 本期不改动 section 流式协议与 tool-streaming 协议。

---

## 3. 接口设计

### 3.1 Send Message 请求新增字段

在发送消息接口请求体新增可选字段 clientContext。

建议结构：

- clientContext.timezone: string
- clientContext.localTimeIso: string
- clientContext.utcOffsetMinutes: number
- clientContext.locale: string
- clientContext.languages: string[]
- clientContext.location: object（可选，需前端授权）
  - location.latitude: number
  - location.longitude: number
  - location.accuracyMeters: number
  - location.capturedAtIso: string

说明：

1. 字段全部可选，后端做宽松校验。
2. 若未提供 clientContext，保持现有行为。
3. location 仅在前端确认授权后发送。

### 3.2 前端采集建议

默认采集（无需额外权限）：

1. timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
2. locale: navigator.language
3. languages: navigator.languages
4. utcOffsetMinutes: new Date().getTimezoneOffset() * -1
5. localTimeIso: new Date().toISOString()

可选采集（需要用户授权）：

1. location（经纬度与精度）

---

## 4. 模型消息拼装规则

### 4.1 核心规则

当前轮发送模型前，构造如下顺序：

1. 历史消息（现有 buildMessages 结果）
2. 当前轮环境 user 消息（新增）
3. 当前轮真实用户 user 消息（现有 usermsg 内容）

即模型最终看到两个连续 user 消息，环境在前，真实输入在后。

### 4.2 环境 user 消息模板

建议模板（纯文本）：

客户端环境信息（仅用于理解用户上下文）：
- 时区: {timezone}
- 本地时间(ISO): {localTimeIso}
- UTC偏移(分钟): {utcOffsetMinutes}
- 语言偏好: {locale} / {languages}
- 位置: {location摘要，若未授权则省略}

请基于以上客户端环境回答后续用户问题；若环境字段缺失，不要臆测。

说明：

1. 不建议将该段写入 system role，避免改变全局指令优先级。
2. 使用 user role 即可满足“当前轮补充上下文”的需求。

### 4.3 只参与模型，不参与展示

1. Message 表继续仅保存用户真实输入（content/images）。
2. clientContext 不写入 usermsg 字段，避免前端历史消息展示污染。
3. 前端 getMessages 返回结构保持不变。

---

## 5. 后端改造点

### 5.1 DTO 与 Controller

文件：

1. dev/service/backend/src/modules/session/dto/send-message.dto.ts
2. dev/service/backend/src/modules/session/message.controller.ts

改动：

1. SendMessageDto 增加 clientContext 可选字段。
2. message.controller 在 startHandler 调用时透传 clientContext。

### 5.2 AiHandler 透传与组装

文件：

1. dev/service/backend/src/modules/session/ai-handler.service.ts

改动建议：

1. startHandler 增加 clientContext 参数，并挂到 handler 实例。
2. buildMessages 增加可选参数 currentTurnClientContext。
3. 在模型请求前插入环境 user 消息。

实现策略（二选一，推荐策略 A）：

1. 策略 A（推荐）：buildMessages 返回后，在 processAiStream 中将环境消息插入到最后一个 user 消息之前。
2. 策略 B：buildMessages 内识别当前 seq，仅对当前轮插入环境消息。

策略 A 优点：

1. 对历史重建逻辑侵入更小。
2. 不依赖额外 seq 判断分支。

---

## 6. 前端改造点

文件：

1. dev/service/frontend/src/api/types.ts
2. dev/service/frontend/src/pages/features/SessionPage.tsx

改动：

1. SendMessageRequest 增加 clientContext 可选字段。
2. 发送消息时组装 clientContext 并随请求提交。
3. 若位置权限未授权，仅发送基础环境字段。

---

## 7. 安全与隐私

1. location 必须显式授权后才发送。
2. 建议默认不落库 clientContext，减少敏感信息驻留。
3. 日志中避免打印完整 location 与 userAgent 明细。
4. 对输入做长度限制与字段白名单，避免注入型噪声。

建议限制：

1. timezone/locale 单字段长度上限 64。
2. languages 数组长度上限 10。
3. location 保留 4 位小数（可选），降低精度暴露。

---

## 8. 兼容性与回退

1. 新字段为可选，旧前端不受影响。
2. 后端若未收到 clientContext，维持当前行为。
3. 出现异常时可直接禁用环境消息注入逻辑，不影响主流程。

---

## 9. 验证方案

### 9.1 功能验证

1. 用户提问“看时间/今天几号/我的本地时间”，回答应与客户端时区一致。
2. 不授权位置时，请求体不包含 location。
3. 聊天页面展示仍只显示用户真实输入，不出现环境提示文本。

### 9.2 回归验证

1. 普通对话无感知回归。
2. 流式 create/append/update/done 事件不受影响。
3. tool-streaming 与 tool-input 不受影响。

---

## 10. 分阶段落地建议

1. Phase 1（最小可用）：仅接入 timezone/locale/localTimeIso/utcOffsetMinutes。
2. Phase 2：增加 languages。
3. Phase 3：可选接入 location（带前端授权开关与后端脱敏策略）。
