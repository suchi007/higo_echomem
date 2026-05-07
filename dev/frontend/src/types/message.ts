/**
 * 消息相关类型定义
 * 对齐 design/backend/api.md 中的 Section 数据模型
 */

import type { Section } from '../api/types'

export type FocusResourceType = 'ssh_file' | 'mapped_app' | 'url'

export interface MessageFocus {
  version: 1
  type: FocusResourceType
  uri: string
  title?: string
  note?: string
  createdAt: string
}

/**
 * 工具执行状态（对应 api.md 中的 tool_execution_state）
 */
export type ToolExecutionState = 'wait' | 'running' | 'completed' | 'error'

/**
 * 工具执行信息
 */
export interface ToolExecution {
  /** 工具唯一标识（使用 subSeq） */
  subSeq: number
  /** 工具名称 */
  name: string
  /** 本次工具调用目的摘要 */
  purpose?: string
  /** 是否已成功解析出 purpose */
  purposeReady?: boolean
  /** 执行状态 */
  status: ToolExecutionState
  /** 工具参数（解析后的完整对象） */
  parameters?: object
  /** 工具入参流式原始字符串（用于流式显示） */
  streamingArgs?: string
  /** 工具参数是否已完整可用 */
  argsReady?: boolean
  /** 工具返回结果 */
  result?: object
  /** 流式输出内容（工具执行过程中的实时输出） */
  streamOutput?: string
  /** 执行耗时(ms) */
  duration?: number
  /** 错误信息 */
  error?: string
  /** section 完成状态（用于流式工具卡片状态同步） */
  completed?: boolean
  /** 开始时间戳 */
  timestamp: number
}

/**
 * 前端展示用的消息片段
 */
export type MessageFragment =
  | { type: 'reasoning'; subSeq: number; content: string; completed?: boolean }
  | { type: 'content'; subSeq: number; content: string; completed?: boolean }
  | { type: 'tool'; subSeq: number; tool: ToolExecution }

/**
 * 前端展示用的消息格式
 */
export interface DisplayMessage {
  /** 消息 ID（格式：role-seq） */
  id: string
  /** 消息角色 */
  role: 'user' | 'assistant'
  /** 时间戳 */
  timestamp: number
  /** 是否正在流式输出 */
  isStreaming?: boolean
  /** 按顺序排列的消息片段 */
  fragments: MessageFragment[]
  /** 原始 sections 数据（用于调试或扩展） */
  sections?: Section[]
  /** 当前消息聚焦资源 */
  focus?: MessageFocus
  /** 流式响应结束原因 */
  stopReason?: 'stop' | 'length' | 'error'
  /** 流式响应错误详情 */
  error?: string
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  const normalized = value.trim()
  return normalized || undefined
}

export function coerceMessageFocus(value: unknown): MessageFocus | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }

  const parsed = value as Record<string, unknown>
  const type = parsed.type
  const uri = normalizeOptionalText(parsed.uri)
  const createdAt = normalizeOptionalText(parsed.createdAt)

  if ((type !== 'ssh_file' && type !== 'mapped_app' && type !== 'url') || !uri || !createdAt) {
    return undefined
  }

  return {
    version: 1,
    type,
    uri,
    title: normalizeOptionalText(parsed.title),
    note: normalizeOptionalText(parsed.note),
    createdAt,
  }
}

export function parseMessageFocus(rawFocus?: string): MessageFocus | undefined {
  if (!rawFocus) {
    return undefined
  }

  try {
    return coerceMessageFocus(JSON.parse(rawFocus))
  } catch {
    return undefined
  }
}

export function getMessageFocusKey(focus?: MessageFocus): string | undefined {
  if (!focus) {
    return undefined
  }

  return `${focus.type}|${focus.uri}|${focus.title || ''}|${focus.note || ''}`
}

export function getMessageCopyMarkdown(message: DisplayMessage): string {
  const content = message.fragments
    .filter((fragment): fragment is Extract<MessageFragment, { type: 'content' }> => fragment.type === 'content')
    .map((fragment) => fragment.content)
    .join('\n')
    .trim()

  return content
}

function normalizePurpose(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  const normalized = value.trim()
  if (!normalized) {
    return undefined
  }

  return normalized
}

export function extractPurposeFromToolArgsStream(toolargs?: string): string | undefined {
  if (!toolargs) {
    return undefined
  }

  const keyMatch = toolargs.match(/"purpose"\s*:\s*"/)
  if (!keyMatch || keyMatch.index === undefined) {
    return undefined
  }

  let cursor = keyMatch.index + keyMatch[0].length
  let escaped = false
  let value = ''

  while (cursor < toolargs.length) {
    const char = toolargs[cursor]

    if (escaped) {
      switch (char) {
        case 'n':
          value += '\n'
          break
        case 'r':
          value += '\r'
          break
        case 't':
          value += '\t'
          break
        case '"':
        case '\\':
        case '/':
          value += char
          break
        default:
          value += char
      }
      escaped = false
      cursor += 1
      continue
    }

    if (char === '\\') {
      escaped = true
      cursor += 1
      continue
    }

    if (char === '"') {
      return normalizePurpose(value)
    }

    value += char
    cursor += 1
  }

  return undefined
}

export function getToolPurpose(parameters?: object, streamingArgs?: string): string | undefined {
  const fromParams = normalizePurpose((parameters as Record<string, unknown> | undefined)?.purpose)
  if (fromParams) {
    return fromParams
  }

  return extractPurposeFromToolArgsStream(streamingArgs)
}

export function canShowPurposeTitle(input: {
  purpose?: string
  argsReady?: boolean
  parameters?: object
  completed?: boolean
  status?: ToolExecutionState
}): boolean {
  return Boolean(input.purpose)
}

function parseViewStateContent(viewState?: string): string | undefined {
  if (!viewState) {
    return undefined
  }

  try {
    const parsed = JSON.parse(viewState) as { content?: unknown }
    return typeof parsed.content === 'string' ? parsed.content : undefined
  } catch {
    return undefined
  }
}

/**
 * 将 API Section 转换为前端 ToolExecution
 */
export function sectionToToolExecution(section: Section): ToolExecution | null {
  if (section.type !== 'tool' || !section.toolname) {
    return null
  }
  
  // 解析 JSON 字符串为对象
  let parameters: object | undefined
  let result: object | undefined
  
  try {
    if (section.toolargs) {
      parameters = JSON.parse(section.toolargs)
    }
  } catch {
    // 解析失败保持 undefined
  }
  
  try {
    if (section.toolrsp) {
      result = JSON.parse(section.toolrsp)
    }
  } catch {
    // 解析失败保持 undefined
  }

  const resultError =
    result && typeof result === 'object' && typeof (result as Record<string, unknown>).error === 'string'
      ? (result as Record<string, unknown>).error as string
      : undefined
  
  // 优先使用 toolExecutionState，如果没有则根据 toolrsp 推断
  const state = section.toolExecutionState || (section.toolrsp ? 'completed' : 'wait')
  const streamingArgs = section.toolargs || undefined
  const purpose = getToolPurpose(parameters, streamingArgs)
  const purposeReady = canShowPurposeTitle({
    purpose,
    argsReady: section.argsReady,
    parameters,
    completed: section.completed,
    status: mapToolExecutionState(state),
  })
  const snapshotOutput = parseViewStateContent(section.viewState)
  
  return {
    subSeq: section.subSeq,
    name: section.toolname,
    purpose,
    purposeReady,
    status: mapToolExecutionState(state),
    parameters,
    streamingArgs,  // 保留原始字符串用于流式显示
    argsReady: section.argsReady,
    result,
    streamOutput: snapshotOutput,
    completed: section.completed,  // 保存 completed 状态
    error: section.error || resultError,
    timestamp: Date.now(),
  }
}

/**
 * 映射工具执行状态
 */
function mapToolExecutionState(state: string): ToolExecutionState {
  const stateMap: Record<string, ToolExecutionState> = {
    'wait': 'wait',
    'running': 'running',
    'completed': 'completed',
    'error': 'error',
  }
  return stateMap[state] || 'wait'
}

/**
 * 将 sections 转换为 MessageFragment 数组，并返回 sectionsMap 映射和自动展开信息
 */
export function sectionsToFragments(sections?: Section[]): {
  fragments: MessageFragment[]
  sectionsMap: Map<number, { type: 'reasoning' | 'content' | 'tool', fragmentIndex: number }>
  hasThinking: boolean  // 是否有 thinking 卡片（reasoning 或 tool）
  hasContent: boolean   // 是否有 content 片段
} {
  if (!sections || sections.length === 0) {
    return { fragments: [], sectionsMap: new Map(), hasThinking: false, hasContent: false }
  }
  
  const fragments: MessageFragment[] = []
  const sectionsMap = new Map<number, { type: 'reasoning' | 'content' | 'tool', fragmentIndex: number }>()
  let hasThinking = false
  let hasContent = false
  
  for (const section of sections) {
    const fragmentIndex = fragments.length
    
    if (section.type === 'reasoning') {
      // 即使 reasoning 为空也要创建 fragment
      fragments.push({ 
        type: 'reasoning', 
        subSeq: section.subSeq,
        content: section.reasoning || '',
        completed: section.completed 
      })
      sectionsMap.set(section.subSeq, { type: 'reasoning', fragmentIndex })
      hasThinking = true
      
    } else if (section.type === 'content') {
      // 即使 content 为空也要创建 fragment
      fragments.push({ 
        type: 'content', 
        subSeq: section.subSeq,
        content: section.content || '',
        completed: section.completed 
      })
      sectionsMap.set(section.subSeq, { type: 'content', fragmentIndex })
      hasContent = true
      
    } else if (section.type === 'tool' && section.toolname) {
      const tool = sectionToToolExecution(section)
      if (tool) {
        fragments.push({ 
          type: 'tool', 
          subSeq: section.subSeq,
          tool 
        })
        sectionsMap.set(section.subSeq, { type: 'tool', fragmentIndex })
        hasThinking = true
      }
    }
  }
  
  return { fragments, sectionsMap, hasThinking, hasContent }
}

/**
 * 将 API Message 转换为前端展示格式
 */
export function apiMessageToDisplay(
  msg: import('../api/types').Message
): { messages: DisplayMessage[]; sectionsMap: Map<number, { type: 'reasoning' | 'content' | 'tool', fragmentIndex: number }> } {
  const result: DisplayMessage[] = []
  const sectionsMap = new Map<number, { type: 'reasoning' | 'content' | 'tool', fragmentIndex: number }>()
  const baseTime = new Date(msg.createdAt).getTime()

  // 用户消息
  result.push({
    id: `user-${msg.seq}`,
    role: 'user',
    timestamp: baseTime,
    fragments: [{ type: 'content', subSeq: 0, content: msg.usermsg }],
  })

  // 助手消息（如果有 sections 或正在生成中）
  if (msg.sections && msg.sections.length > 0 || msg.status === 'generating') {
    const convertResult = msg.sections ? sectionsToFragments(msg.sections) : { fragments: [], sectionsMap: new Map() }
    // 合并 sectionsMap
    convertResult.sectionsMap.forEach((value, key) => {
      sectionsMap.set(key, value)
    })
    
    result.push({
      id: `assistant-${msg.seq}`,
      role: 'assistant',
      timestamp: baseTime + 1000,
      isStreaming: msg.status === 'generating',
      fragments: convertResult.fragments,
      sections: msg.sections,
      focus: parseMessageFocus(msg.focus),
      stopReason: msg.stopReason,
      error: msg.error,
    })
  }

  return { messages: result, sectionsMap }
}
