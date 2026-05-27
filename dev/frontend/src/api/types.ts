/**
 * API 相关类型定义
 * 对应 design/backend/api.md 中的数据模型
 */

// ==================== 会话 (Session) ====================

export interface Session {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  isFavorite: boolean
  sshEnvironmentId?: string
  workDirectory?: string
}

// ==================== 消息 (Message) ====================

export interface Section {
  subSeq: number
  type: 'reasoning' | 'content' | 'tool'
  completed?: boolean
  reasoning?: string
  content?: string
  toolname?: string
  toolCallId?: string
  toolargs?: string  // JSON 字符串
  argsReady?: boolean
  toolrsp?: string   // JSON 字符串
  viewState?: string // JSON 字符串
  viewStateEventId?: number
  toolExecutionState?: 'wait' | 'running' | 'completed' | 'error'
  error?: string
}

export interface Message {
  seq: number
  contextPath: string
  usermsg: string
  focus?: string
  status: 'generating' | 'completed'
  stopReason?: 'stop' | 'length' | 'error'
  error?: string
  createdAt: string
  sections: Section[]
  lastStreamingChunkIndex: number
}

export interface LatestFocusSnapshot {
  focus?: string
  seq?: number
}

// ==================== 会话 Skill ====================

export interface SessionSkill {
  id: string
  name: string
  description: string
  version: string
  isEnabled: boolean
  isGlobal: boolean
}

// ==================== 全局 Skill ====================

export interface Skill {
  id: string
  name: string
  description: string
  version: string
  isAutoEnabled: boolean
  fileSize: number
  createdAt: string
  updatedAt: string
}

// ==================== 网络环境 ====================

export interface NetworkEnvironment {
  id: string
  name: string
  type: 'vpc' | 'public'
  description?: string
  createdAt: string
  updatedAt: string
}

// ==================== SSH 环境 ====================

export interface SSHEnvironment {
  id: string
  name: string
  isDefault: boolean
  networkEnvironmentId?: string | null
  host: string
  port: number
  username: string
  authType: 'password' | 'key'
  status: 'healthy' | 'disconnected' | 'reconnecting' | 'dead' | 'fault'
  lastConnectSuccessAt?: string | null
  lastActiveAt?: string | null
  lastCheckAt?: string | null
  reconnectState?: 'idle' | 'reconnecting' | 'dead'
  reconnectStartedAt?: string | null
  reconnectingDurationSeconds?: number
  reconnectFailureCount?: number
  reconnectNextAttemptAt?: string | null
  reconnectLastError?: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateSSHEnvironmentRequest {
  name: string
  networkEnvironmentId: string
  host: string
  port: number
  username: string
  authType: 'password' | 'key'
  authValue: string
}

export interface UpdateSSHEnvironmentRequest {
  name?: string
  isDefault?: boolean
  networkEnvironmentId?: string
  host?: string
  port?: number
  username?: string
  authType?: 'password' | 'key'
  authValue?: string
}

export interface HealthCheckResponse {
  id: string
  status: 'healthy' | 'unhealthy' | 'disconnected' | 'degraded' | 'unknown' | 'reconnecting' | 'dead' | 'fault'
  latency?: number
  lastCheck?: string
  issues?: string[]
  message?: string
}

export interface ConnectResponse {
  id: string
  status: string
  message: string
}

export interface RestartResponse {
  id: string
  status: string
  message: string
}

export interface SSHUploadFileResult {
  name: string
  path: string
  size: number
  contentType: string
  status: 'success' | 'failed'
  error?: string
}

export interface SSHUploadResponse {
  envId: string
  path: string
  summary: {
    total: number
    succeeded: number
    failed: number
    uploadedAt: string
  }
  files: SSHUploadFileResult[]
}

export interface AccessMapping {
  id: string
  sshEnvironmentId: string
  label: string
  envHash: string
  domain: string
  url: string
  targetPort: number
  status: 'active' | 'inactive' | 'error'
  createdAt: string
}

export interface CreateAccessMappingRequest {
  label?: string
  targetPort: number
}

// ==================== 用户全局提示词 ====================

export interface UserGlobalPromptSettings {
  content: string
  isConfigured: boolean
  updatedAt?: string
}

// ==================== API 响应 ====================

export interface ApiResponse<T> {
  code: number
  data: T
  message?: string
}

// 消息列表响应
export interface MessagesResponse {
  latestSeq: number
  latestContextSeq?: number
  latestFocus?: LatestFocusSnapshot
  title?: string  // 会话最新标题（首消息总结后更新）
  messages: Message[]
  hasMore: boolean  // 当前翻页方向是否还有更多消息
}

// 会话列表响应
export interface SessionsResponse {
  total: number
  sessions: Session[]
}

// 错误响应
export interface ErrorResponse {
  code: number
  data?: {
    latestSeq?: number
    latestContextSeq?: number
    error?: 'SEQ_OUTDATED' | 'CONTEXT_SEQ_OUTDATED' | 'CONTEXT_BUSY'
    message?: string
  }
  message: string
}

// ==================== 请求参数 ====================

export interface SendMessageRequest {
  content?: string
  images?: string[]
  /** 当前消息的连接对象 ID（用于连接对象工具的默认对象解析） */
  currentConnectedObjectId?: string
  /**
   * 向新翻页/发送消息时使用
   * - 传入数字：获取比该 seq 更新的消息（不包含该 seq）
   * - 传入 'before_head'：获取最新 limit 条（首次加载推荐）
   */
  afterSeq?: number | 'before_head'
  /**
   * 向旧翻页时使用
   * - 传入数字：获取比该 seq 更旧的消息（不包含该 seq）
   * - 传入 'after_tail'：获取最新消息（发送消息场景推荐）
   */
  beforeSeq?: number | 'after_tail'
  /** 返回消息数量限制，默认 20 */
  limit?: number
  /** 客户端环境上下文，仅用于模型推理增强，不参与消息展示 */
  clientContext?: ClientContext
}

export interface ClientContext {
  timezone?: string
  localTimeIso?: string
  utcOffsetMinutes?: number
  locale?: string
  languages?: string[]
  location?: {
    latitude?: number
    longitude?: number
    accuracyMeters?: number
    capturedAtIso?: string
  }
}

export interface CreateSessionRequest {
  title: string
  sshEnvironmentId?: string
  workDirectory?: string
}

export interface SessionContextPathItem {
  contextPath: string
  parentContextPath?: string
  latestSeq?: number
  latestMessageCreatedAt?: string
  latestStopReason?: 'stop' | 'length' | 'error'
  latestError?: string
  hasRunningHandler?: boolean
}

export interface SessionContextPathsResponse {
  items: SessionContextPathItem[]
  defaultContextPath: string
}

export interface SessionMemoryEngineConfig {
  sessionId: string
  enabled: boolean
  endpoint: string
  lastTestStatus: 'unknown' | 'success' | 'error'
  lastTestMessage: string | null
  lastTestedAt: string | null
}

export interface UpdateSessionMemoryEngineRequest {
  enabled?: boolean
  endpoint?: string
}

export interface TestSessionMemoryEngineRequest {
  endpoint: string
}

export interface TestSessionMemoryEngineResponse {
  ok: boolean
  summary: string
  latencyMs: number
  engine?: {
    name?: string
    version?: string
  }
}

export interface SessionMemoryEngineErrorLog {
  occurredAt: string
  operation: 'test' | 'transform' | 'result' | 'memory_query'
  endpoint: string
  message: string
  sessionId: string
  contextPath?: string
  roundId?: string
  seq?: number
  subSeq?: number
  statusCode?: number
}

export interface SessionMemoryEngineErrorLogsResponse {
  items: SessionMemoryEngineErrorLog[]
}

export interface SessionMemoryEngineCallLog {
  occurredAt: string
  operation: 'test' | 'transform' | 'result' | 'memory_query'
  outcome: 'success' | 'error' | 'skipped'
  endpoint: string
  message: string
  sessionId: string
  contextPath?: string
  roundId?: string
  seq?: number
  subSeq?: number
  statusCode?: number
}

export interface SessionMemoryEngineCallLogsResponse {
  items: SessionMemoryEngineCallLog[]
}

export interface PrimaryModelLastRequestPreview {
  occurredAt: string
  sessionId: string
  contextPath: string
  seq: number
  turnIndex: number
  request: {
    model: string
    messages: unknown[]
    temperature: number
    max_tokens: number
    stream: true
    tools?: unknown[]
    tool_choice?: 'auto'
  }
}

export interface PrimaryModelLastRequestPreviewResponse {
  found: boolean
  contextPath: string
  item?: PrimaryModelLastRequestPreview
}

// ==================== 连接对象 (Connected Object) ====================

export interface ConnectedObject {
  id: string
  objectType: string
  objectIdempotencyKey: string
  displayName: string
  metadata?: Record<string, unknown> | null
  state: 'online' | 'stale' | 'offline_pending_cleanup'
  lastHeartbeatAt?: string
  staleAt?: string
  cleanupAt?: string
  createdAt?: string
  updatedAt?: string
}

export interface ConnectedObjectsResponse {
  items: ConnectedObject[]
}

export interface UpsertConnectedObjectRequest {
  objectType: string
  objectIdempotencyKey: string
  displayName?: string
  /** 连接对象可执行能力的一句话说明，建议不超过 150 字 */
  operationSummary?: string
  metadata?: Record<string, unknown>
}

export interface UpsertConnectedObjectResponse extends ConnectedObject {
  mode: 'existing' | 'created'
}

export interface RegisterConnectedObjectToolRequest {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
}

export interface ConnectedObjectToolGuideResponse {
  object: ConnectedObject
  tools: Array<{
    name: string
    description: string
    inputSchema?: Record<string, unknown> | null
    enabled: boolean
  }>
}

export interface ConnectedObjectToolCallRequest {
  toolName: string
  args: Record<string, unknown>
}

export interface ConnectedObjectToolCallResponse {
  callId: string
  status: 'completed' | 'failed'
  toolName: string
  object: ConnectedObject
  result?: unknown
  errorMessage?: string | null
}

export interface ReportConnectedObjectToolResultRequest {
  callId: string
  ok: boolean
  result?: unknown
  error?: {
    message?: string
  }
  errorMessage?: string
}

export interface UpdateSessionRequest {
  title?: string
  isFavorite?: boolean
  sshEnvironmentId?: string
  workDirectory?: string
}
