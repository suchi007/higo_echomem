/**
 * 消息服务
 * 封装消息相关的 API 调用
 * 对齐 design/backend/api.md 中的流式事件格式
 */

import { post } from '../client'
import { requestSSE } from '../client'
import type {
  MessagesResponse,
  SendMessageRequest,
} from '../types'

function encodeContextPath(contextPath: string): string {
  return encodeURIComponent(contextPath || '/')
}

/**
 * 获取/发送消息
 * - 仅获取历史：不提供 content
 * - 发送消息：提供 content
 * 
 * 翻页规则：
 * - afterSeq 向新翻页（获取更新的消息）
 * - beforeSeq 向旧翻页（获取更旧的消息）
 * - 两者互斥，只能传一个
 */
export function getOrSendMessages(
  sessionId: string,
  contextPath: string,
  data: SendMessageRequest
): Promise<MessagesResponse> {
  return post<MessagesResponse>(
    `/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/messages`,
    data,
  )
}

/**
 * 获取最新消息（用于首次加载或刷新）
 * @param sessionId 会话 ID
 * @param limit 返回消息数量限制
 * @returns MessagesResponse
 */
export function getLatestMessages(
  sessionId: string,
  contextPath: string = '/',
  limit: number = 20
): Promise<MessagesResponse> {
  return post<MessagesResponse>(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/messages`, {
    beforeSeq: 'after_tail',
    limit,
  })
}

/**
 * 获取历史消息（向旧翻页）
 * @param sessionId 会话 ID
 * @param beforeSeq 获取比该 seq 更旧的消息
 * @param limit 返回消息数量限制
 * @returns MessagesResponse
 */
export function getOlderMessages(
  sessionId: string,
  contextPath: string,
  beforeSeq: number,
  limit: number = 20
): Promise<MessagesResponse> {
  return post<MessagesResponse>(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/messages`, {
    beforeSeq,
    limit,
  })
}

/**
 * 获取新消息（向新翻页）
 * @param sessionId 会话 ID
 * @param afterSeq 获取比该 seq 更新的消息
 * @param limit 返回消息数量限制
 * @returns MessagesResponse
 */
export function getNewerMessages(
  sessionId: string,
  contextPath: string,
  afterSeq: number,
  limit: number = 20
): Promise<MessagesResponse> {
  return post<MessagesResponse>(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/messages`, {
    afterSeq,
    limit,
  })
}

/**
 * SSE 流式事件类型（对齐后端 api.md）
 */
export interface CreateEvent {
  subSeq: number
  type: 'reasoning' | 'content' | 'tool'
  completed: false
  reasoning?: string
  content?: string
  toolname?: string
  tool_call_id?: string
  toolargs?: string
  argsReady?: boolean
  tool_execution_state?: 'wait' | 'running' | 'error' | 'completed'
}

export interface AppendEvent {
  subSeq: number
  reasoning?: string
  content?: string
  toolargs?: string
  toolrsp?: string
}

export interface UpdateEvent {
  subSeq: number
  completed?: boolean
  toolargs?: string
  argsReady?: boolean
  tool_call_id?: string
  toolrsp?: string
  tool_execution_state?: 'wait' | 'running' | 'error' | 'completed'
  error?: string
}

export interface TitleEvent {
  title: string
}

export interface DoneEvent {
  // 空对象
}

export interface ErrorEvent {
  error: string
}

export interface ToolStreamStartEvent {
  event_index: number
  sub_seq: number
  tool_name?: string
}

export interface ToolStreamUpdateEvent {
  event_index: number
  sub_seq: number
  merge_start_index?: number
  merge_end_index?: number
  stream?: 'stdout' | 'stderr'
  chunk?: string
  view_snapshot?: {
    version: 1
    mime: 'text/plain' | 'text/x-ansi' | 'application/json'
    content: string
    meta?: Record<string, unknown>
  }
}

export interface ToolStreamAppendEvent {
  event_index: number
  sub_seq: number
  stream: 'stdout' | 'stderr'
  chunk: string
}

export interface ToolStreamStateEvent {
  event_index: number
  sub_seq: number
  state: 'wait' | 'running' | 'error' | 'completed'
  view_snapshot?: {
    version: 1
    mime: 'text/plain' | 'text/x-ansi' | 'application/json'
    content: string
    meta?: Record<string, unknown>
  }
}

export interface ToolStreamInvokeEvent {
  event_index: number
  sub_seq: number
  call_id: string
  tool_name: string
  args: unknown
  meta?: Record<string, unknown>
}

export interface ToolStreamControlEvent {
  event_index: number
  sub_seq: number
  op: 'resize'
  cols: number
  rows: number
  source: 'server_applied'
}

export interface ToolStreamDoneEvent {
  event_index: number
  sub_seq: number
  state?: 'completed' | 'error'
}

export interface ToolStreamErrorEvent {
  event_index: number
  sub_seq: number
  error: string
}

export interface ToolStreamingOptions {
  onStart?: (event: ToolStreamStartEvent) => void
  onUpdate?: (event: ToolStreamUpdateEvent) => void
  onAppend?: (event: ToolStreamAppendEvent) => void
  onInvoke?: (event: ToolStreamInvokeEvent) => void
  onState?: (event: ToolStreamStateEvent) => void
  onControl?: (event: ToolStreamControlEvent) => void
  onDone?: (event?: ToolStreamDoneEvent) => void
  onError?: (error: Error | ToolStreamErrorEvent) => void
  shouldContinue?: () => boolean
}

/**
 * 流式事件联合类型（直接使用解析后的数据，不再包装在 data 中）
 */
export type StreamingEvent = CreateEvent | AppendEvent | UpdateEvent | TitleEvent | DoneEvent | ErrorEvent

/**
 * 工具执行状态
 */
export interface ToolExecution {
  /** 工具唯一标识（使用 subSeq） */
  id: string
  /** 工具名称 */
  name: string
  /** 执行状态 */
  status: 'wait' | 'running' | 'completed' | 'error'
  /** 工具参数 */
  parameters?: object
  /** 工具返回结果 */
  result?: object
  /** 执行耗时(ms) */
  duration?: number
  /** 错误信息 */
  error?: string
  /** 开始时间戳 */
  timestamp: number
}

/**
 * 流式消息选项（对齐新的 SSE 事件格式）
 */
export interface StreamingOptions {
  /** 创建 section */
  onCreate?: (event: CreateEvent) => void
  /** 追加 section 内容 */
  onAppend?: (event: AppendEvent) => void
  /** 更新 section 状态 */
  onUpdate?: (event: UpdateEvent) => void
  /** 标题总结完成（仅主上下文第一条消息） */
  onTitle?: (title: string) => void
  /** 流式响应结束 */
  onDone?: (stopReason?: 'stop' | 'length' | 'error') => void
  /** 发生错误 */
  onError?: (error: Error) => void
}

/**
 * 获取流式补充内容 (SSE)
 * @param sessionId 会话 ID
 * @param contextPath 上下文路径
 * @param seq 消息序号
 * @param lastEventId 最后已消费的事件 ID（从头拉取时传 -1）
 * @param options 回调选项
 * @returns 取消函数
 */
export function streamMessages(
  sessionId: string,
  contextPath: string,
  seq: number,
  lastEventId: number,
  options: StreamingOptions
): () => void {
  return requestSSE(
    `/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/streaming`,
    {
      seq,
    },
    {
      lastEventId,
      onMessage: (data: unknown) => {
        const event = data as StreamingEvent

        // 处理 title 事件
        if ('title' in event && event.title) {
          if (options.onTitle) {
            options.onTitle(event.title as string)
          }
          return
        }

        // 处理消息相关事件（通过 eventType 字段判断，由 client.ts 添加）
        const eventType = (event as { eventType?: string }).eventType
        if (eventType === 'create' && options.onCreate) {
          options.onCreate(event as CreateEvent)
          return
        }

        if (eventType === 'append' && options.onAppend) {
          options.onAppend(event as AppendEvent)
          return
        }

        if (eventType === 'update' && options.onUpdate) {
          options.onUpdate(event as UpdateEvent)
          return
        }
      },
      onError: options.onError,
      onDone: options.onDone,
      maxRetries: 4,
      retryBaseDelayMs: 600,
      retryMaxDelayMs: 6000,
      retryJitterRatio: 0.35,
    }
  )
}

/**
 * 停止流式输出
 * @param sessionId 会话 ID
 * @param contextPath 上下文路径
 * @param seq 消息序号
 * @returns 停止结果
 */
export function stopStreaming(
  sessionId: string,
  contextPath: string,
  seq: number
): Promise<{ code: number; data?: { success: boolean; message?: string } }> {
  return post(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/stop-streaming`, {
    seq,
  })
}

/**
 * 发送交互式工具输入
 * 用于向正在运行的交互式工具（如 python3、bash）发送输入
 * 
 * @param sessionId 会话 ID
 * @param contextPath 上下文路径
 * @param seq 消息序号
 * @param subSeq 工具 subSeq
 * @param input 输入内容
 * @returns 发送结果
 */
export function sendInteractiveInput(
  sessionId: string,
  contextPath: string,
  seq: number,
  subSeq: number,
  input: unknown
): Promise<{ success?: boolean; accepted?: boolean }> {
  return post(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/interactive/input`, {
    seq,
    subSeq,
    input,
  })
}

export function sendToolInput(
  sessionId: string,
  contextPath: string,
  seq: number,
  subSeq: number,
  input: unknown
): Promise<{ accepted: boolean }> {
  return post(`/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/tool-input`, {
    seq,
    subSeq,
    input,
  })
}

export function streamTool(
  sessionId: string,
  contextPath: string,
  seq: number,
  subSeq: number,
  lastEventId: number,
  options: ToolStreamingOptions,
): () => void {
  return requestSSE(
    `/sessions/${sessionId}/context-paths/${encodeContextPath(contextPath)}/tool-streaming`,
    {
      seq,
      sub_seq: subSeq,
    },
    {
      lastEventId,
      onMessage: (data: unknown) => {
        const event = data as Record<string, unknown> & { eventType?: string }
        const eventType = event.eventType

        if (eventType === 'start' && options.onStart) {
          options.onStart(event as unknown as ToolStreamStartEvent)
          return
        }

        if (eventType === 'update' && options.onUpdate) {
          options.onUpdate(event as unknown as ToolStreamUpdateEvent)
          return
        }

        if (eventType === 'append' && options.onAppend) {
          options.onAppend(event as unknown as ToolStreamAppendEvent)
          return
        }

        if (eventType === 'invoke' && options.onInvoke) {
          options.onInvoke(event as unknown as ToolStreamInvokeEvent)
          return
        }

        if (eventType === 'state' && options.onState) {
          options.onState(event as unknown as ToolStreamStateEvent)
          return
        }

        if (eventType === 'control' && options.onControl) {
          options.onControl(event as unknown as ToolStreamControlEvent)
          return
        }

        if (eventType === 'done') {
          options.onDone?.(event as unknown as ToolStreamDoneEvent)
          return
        }

        if (eventType === 'error' && options.onError) {
          options.onError(event as unknown as ToolStreamErrorEvent)
        }
      },
      onError: (error) => options.onError?.(error),
      onDone: () => options.onDone?.(),
      shouldContinue: options.shouldContinue,
      maxRetries: 4,
      retryBaseDelayMs: 600,
      retryMaxDelayMs: 6000,
      retryJitterRatio: 0.35,
    },
  )
}
