import { memo, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  Box,
  Paper,
  TextField,
  IconButton,
  Typography,
  CircularProgress,
  Button,
  Tooltip,
  Chip,
} from '@mui/material'
import ArrowUpward from '@mui/icons-material/ArrowUpward'
import AttachFile from '@mui/icons-material/AttachFile'
import Add from '@mui/icons-material/Add'
import Build from '@mui/icons-material/Build'
import FileUpload from '@mui/icons-material/FileUpload'
import InfoOutlined from '@mui/icons-material/InfoOutlined'
import KeyboardArrowLeft from '@mui/icons-material/KeyboardArrowLeft'
import KeyboardArrowRight from '@mui/icons-material/KeyboardArrowRight'
import Terminal from '@mui/icons-material/Terminal'
import Stop from '@mui/icons-material/Stop'
import { TerminalInteractionPanel } from '../../components/common/TerminalInteractionPanel'
import {
  getOrSendMessages,
  getSession,
  reportEmbeddedToolResult,
  registerEmbeddedSessionTool,
  streamMessages,
  unregisterEmbeddedSessionTool,
  upsertEmbeddedSession,
  watchSessionEvents,
} from '../../api'
import { FrameMessageRouter } from '../../features/embed-sdk/frameMessageRouter'
import type { EmbedInitPayload, SessionBoundPayload } from '../../features/embed-sdk/protocol'
import { SessionMessageList } from '../../components/chat/SessionMessageList'
import { useBeforeSessionSwitch } from '../../components/chat/hooks/useBeforeSessionSwitch'
import { useInteractiveTerminalTool } from '../../components/chat/hooks/useInteractiveTerminalTool'
import { useSessionInputActions } from '../../components/chat/hooks/useSessionInputActions'
import { useMessageListScroll } from '../../components/chat/hooks/useMessageListScroll'
import { useSessionControls } from '../../components/chat/hooks/useSessionControls'
import { useSessionHistory } from '../../components/chat/hooks/useSessionHistory'
import { useSessionSendMessage } from '../../components/chat/hooks/useSessionSendMessage'
import { useSessionStreamSections } from '../../components/chat/hooks/useSessionStreamSections'
import { useTerminalToolInputActions } from '../../components/chat/hooks/useTerminalToolInputActions'
import { useToolStreamBridge } from '../../components/chat/hooks/useToolStreamBridge'
import { useInteractivePanelsRegistry } from '../../components/chat/hooks/useInteractivePanelsRegistry'
import { getInteractiveToolIconKey } from '../../components/chat/tooling/interactiveToolCatalog'
import { SshUploadRequestPanels } from '../../components/chat/tooling/tools/SshUploadRequestPanels'
import { useSshUploadRequestInteraction } from '../../components/chat/tooling/tools/useSshUploadRequestInteraction'
import { useAuth } from '../../contexts/AuthContext'
import type { DisplayMessage } from '../../types/message'
import type { Session, SessionContextPathItem } from '../../api'

function resolveEmbedParentOrigin(): string | null {
  const parentOriginParam = new URLSearchParams(window.location.search).get('parentOrigin')
  if (parentOriginParam) {
    if (
      parentOriginParam === 'null'
      || parentOriginParam.startsWith('file:')
      || parentOriginParam.startsWith('content:')
    ) {
      return 'null'
    }

    try {
      const parsed = new URL(parentOriginParam)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'null'
      }

      const normalized = parsed.origin
      return normalized === 'null' ? 'null' : normalized
    } catch {
      return 'null'
    }
  }

  if (document.referrer) {
    if (document.referrer.startsWith('file:') || document.referrer.startsWith('content:')) {
      return 'null'
    }

    try {
      const parsed = new URL(document.referrer)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'null'
      }

      const normalized = parsed.origin
      return normalized === 'null' ? 'null' : normalized
    } catch {
      return 'null'
    }
  }

  return null
}

function parseJsonSafe(raw: string | undefined): unknown {
  if (!raw) {
    return {}
  }

  try {
    return JSON.parse(raw)
  } catch {
    return { raw }
  }
}

function getToolFragmentBySeqSubSeq(messages: DisplayMessage[], seq: number, subSeq: number) {
  const targetMessage = messages.find((message) => message.id === `assistant-${seq}`)
  if (!targetMessage) {
    return null
  }

  const fragment = targetMessage.fragments.find((item) => item.type === 'tool' && item.subSeq === subSeq)
  if (!fragment || fragment.type !== 'tool') {
    return null
  }

  return fragment.tool
}

function hasActiveToolExecutions(messages: DisplayMessage[]): boolean {
  return messages.some((message) => message.fragments.some((fragment) => {
    if (fragment.type !== 'tool') {
      return false
    }

    return fragment.tool.status === 'running' && fragment.tool.completed !== true
  }))
}

const INTERACTIVE_ICON_COMPONENTS = {
  terminal: Terminal,
  upload: FileUpload,
  wrench: Build,
} as const

function SessionPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { sessionId } = useParams<{ sessionId?: string }>()
  const [renderMarkdown, setRenderMarkdown] = useState(true)
  const [messages, setMessages] = useState<DisplayMessage[]>([])
  const messagesRef = useRef<DisplayMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [activityNow, setActivityNow] = useState(() => Date.now())
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null)
  const [streamingSeq, setStreamingSeq] = useState<number | null>(null)
  const [isStopping, setIsStopping] = useState(false)
  const [isSwitchingSession, setIsSwitchingSession] = useState(false)
  const [activeContextPath, setActiveContextPath] = useState('/')
  const [defaultContextPath, setDefaultContextPath] = useState('/')
  const [contextPathItems, setContextPathItems] = useState<SessionContextPathItem[]>([])
  const [sessionMeta, setSessionMeta] = useState<Session | null>(null)
  const [embedReadonlyOverride, setEmbedReadonlyOverride] = useState<boolean | null>(null)
  const [contextPathLoading, setContextPathLoading] = useState(false)
  const [canScrollInteractiveLeft, setCanScrollInteractiveLeft] = useState(false)
  const [canScrollInteractiveRight, setCanScrollInteractiveRight] = useState(false)
  const [rpcUploadToolCalls, setRpcUploadToolCalls] = useState<Array<{
    key: string
    seq: number
    subSeq: number
    callId: string
    args: unknown
    meta?: Record<string, unknown>
  }>>([])
  // 折叠信号管理：每个消息一个信号值，用于通知卡片折叠
  const [foldSignals, setFoldSignals] = useState<Map<string, number>>(new Map())
  const trimSuppressionUntilRef = useRef(0)
  const interactiveSelectorScrollRef = useRef<HTMLDivElement | null>(null)

  const {
    showScrollButton,
    messagesEndRef,
    messagesContainerRef,
    isAutoScrollRef,
    preserveScrollOnPrependRef,
    previousScrollMetricsRef,
    scrollToBottomAuto,
    handleScrollToBottomClick,
    resetScrollState,
  } = useMessageListScroll({
    messages,
    streamingSeq,
    trimSuppressionUntilRef,
  })

  // 防止重复加载历史消息的标志位（React 18 StrictMode 会导致 useEffect 执行两次）
  const hasLoadedRef = useRef(false)

  // 使用 ref 追踪 sections 映射（避免在每次渲染时重置）
  const sectionsMapRef = useRef<Map<number, {
    type: 'reasoning' | 'content' | 'tool',
    fragmentIndex: number
  }>>(new Map())
  const pendingAppendRef = useRef<Map<number, { toolargs?: string }>>(new Map())
  const toolNameBySubSeqRef = useRef<Map<number, string>>(new Map())

  // 当输入框从禁用状态变为可用状态时自动聚焦
  const prevDisabledRef = useRef(false)
  useEffect(() => {
    const isDisabled = loading || !!streamingSeq || isStopping || isSwitchingSession
    const wasDisabled = prevDisabledRef.current
    
    // 从禁用变为可用时聚焦
    if (wasDisabled && !isDisabled && inputRef.current) {
      inputRef.current.focus()
    }
    
    prevDisabledRef.current = isDisabled
  }, [loading, streamingSeq, isStopping, isSwitchingSession])

  const abortControllerRef = useRef<(() => void) | null>(null)
  const currentSessionIdRef = useRef<string | undefined>(sessionId)
  const embedInitRef = useRef<EmbedInitPayload | null>(null)
  const embedRouterRef = useRef<FrameMessageRouter | null>(null)
  const embedSendMessageRef = useRef<(content: string) => Promise<boolean>>(async () => false)
  const pendingEmbedMessagesRef = useRef<Array<{ sessionId: string; text: string }>>([])
  const flushingEmbedMessagesRef = useRef(false)
  const embedToolArgsBySubSeqRef = useRef(new Map<number, string>())
  const embedToolCallIdBySubSeqRef = useRef(new Map<number, string>())
  const embedToolCallResolveInFlightRef = useRef(new Set<number>())
  const emittedEmbedToolCallIdsRef = useRef(new Set<string>())
  const registeredEmbedToolNamesRef = useRef(new Set<string>())
  const embedParentOrigin = useMemo(() => resolveEmbedParentOrigin(), [])
  const embedTargetParentOrigin = useMemo(() => (embedParentOrigin === 'null' ? '*' : embedParentOrigin), [embedParentOrigin])
  const embedExternalSessionKey = useMemo(
    () => new URLSearchParams(window.location.search).get('externalSessionKey'),
    [],
  )
  const isEmbedRuntime = useMemo(
    () => !!embedExternalSessionKey || !!embedParentOrigin,
    [embedExternalSessionKey, embedParentOrigin],
  )
  const activeContextPathRef = useRef('/')
  const previousActiveContextPathRef = useRef('/')
  const stoppedStreamingSeqRef = useRef<Set<number>>(new Set())
  const streamingMessageIdRef = useRef<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const emitEmbeddedToolCallIfNeeded = useCallback((payload: {
    sessionId: string
    callId: string
    toolName: string
    args: unknown
  }) => {
    if (!embedRouterRef.current) {
      return
    }

    // Only forward calls for tools explicitly registered by embed host.
    if (!registeredEmbedToolNamesRef.current.has(payload.toolName)) {
      return
    }

    if (!payload.callId || emittedEmbedToolCallIdsRef.current.has(payload.callId)) {
      return
    }

    embedRouterRef.current.emitToolCall({
      sessionId: payload.sessionId,
      callId: payload.callId,
      toolName: payload.toolName,
      args: (payload.args && typeof payload.args === 'object') ? payload.args : {},
    })
    emittedEmbedToolCallIdsRef.current.add(payload.callId)
  }, [])

  useEffect(() => {
    activeContextPathRef.current = activeContextPath
  }, [activeContextPath])

  // 从 URL 参数获取会话 ID
  const currentSessionId = sessionId
  const readonlyInMain = sessionMeta?.sessionType === 'embedded' && sessionMeta?.readonlyInMain === true
  const isEmbeddedReadonly =
    (readonlyInMain && !isEmbedRuntime)
    || embedReadonlyOverride === true

  useEffect(() => {
    if (!currentSessionId) {
      setSessionMeta(null)
      return
    }

    let active = true
    void getSession(currentSessionId)
      .then((session) => {
        if (active) {
          setSessionMeta(session)
        }
      })
      .catch(() => {
        if (active) {
          setSessionMeta(null)
        }
      })

    return () => {
      active = false
    }
  }, [currentSessionId])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const {
    terminalStreamEvent,
    startToolStreaming,
    closeToolStream,
    clearAllToolStreams,
    emitTerminalReset,
    clearTerminalStreamEvent,
  } = useToolStreamBridge({
    currentSessionIdRef,
    activeContextPathRef,
    messagesRef,
    setMessages,
    onInvokeToolCall: ({ sessionId, callId, toolName, args }) => {
      emitEmbeddedToolCallIfNeeded({ sessionId, callId, toolName, args })
    },
  })

  useEffect(() => {
    if (!currentSessionId || !embedRouterRef.current) {
      return
    }

    for (const message of messages) {
      if (message.role !== 'assistant' || !message.sections?.length) {
        continue
      }

      for (const section of message.sections) {
        if (section.type !== 'tool' || !section.toolname || !section.toolCallId || !section.argsReady) {
          continue
        }

        const state = section.toolExecutionState
        if (state === 'completed' || state === 'error' || section.toolrsp) {
          continue
        }

        emitEmbeddedToolCallIfNeeded({
          sessionId: currentSessionId,
          callId: section.toolCallId,
          toolName: section.toolname,
          args: parseJsonSafe(section.toolargs),
        })
      }
    }
  }, [currentSessionId, emitEmbeddedToolCallIfNeeded, messages])

  const startToolStreamingIfAllowed = useCallback(
    (targetSessionId: string, seq: number, subSeq: number, options?: { emitTerminalEvents?: boolean }) => {
      if (stoppedStreamingSeqRef.current.has(seq)) {
        return
      }
      startToolStreaming(targetSessionId, seq, subSeq, options)
    },
    [startToolStreaming],
  )

  const canDispatchToolInput = useCallback((seq: number, subSeq: number) => {
    if (isStopping || stoppedStreamingSeqRef.current.has(seq)) {
      return false
    }

    const tool = getToolFragmentBySeqSubSeq(messagesRef.current, seq, subSeq)
    if (!tool) {
      return false
    }

    return tool.status === 'running' && tool.completed !== true
  }, [isStopping])

  const {
    interactiveTools,
    getInteractiveToolSnapshotOutput,
    isTerminalInteractiveTool,
    scheduleInteractiveToolConfirmation,
    clearInteractiveToolIfMatched,
    updateInteractiveToolNameIfMatched,
    resetInteractiveTool,
  } = useInteractiveTerminalTool({
    messages,
    currentSessionId,
    startToolStreaming: startToolStreamingIfAllowed,
    clearTerminalStreamEvent,
  })

  const {
    clearStreamSectionState,
    handleCreateEvent,
    handleAppendEvent,
    handleUpdateEvent,
  } = useSessionStreamSections({
    currentSessionIdRef,
    setMessages,
    setFoldSignals,
    sectionsMapRef,
    pendingAppendRef,
    toolNameBySubSeqRef,
    isTerminalInteractiveTool,
    scheduleInteractiveToolConfirmation,
    updateInteractiveToolNameIfMatched,
    shouldIgnoreToolRunning: (seq) => stoppedStreamingSeqRef.current.has(seq),
    closeToolStream,
    clearInteractiveToolIfMatched,
    emitTerminalReset,
  })

  const {
    uploadPanelEntries,
    sshEnvNames,
    getSelectedUploadFiles,
    handleUploadFileSelection,
    handleCancelUploadInteraction,
    handleConfirmUploadInteraction,
    abortActiveUpload,
    resetUploadState,
  } = useSshUploadRequestInteraction({
    currentSessionId,
    activeContextPath,
    messages,
    invokedUploadToolCalls: rpcUploadToolCalls,
    setError,
  })

  const { creatingSession, handleStop, handleCreateSession } = useSessionControls({
    currentSessionId,
    activeContextPath,
    streamingSeq,
    isStopping,
    abortControllerRef,
    abortActiveUpload,
    clearAllToolStreams,
    navigateToSession: (id) => navigate(`/home/session/${id}`),
    resetInteractiveTool,
    setMessages,
    setStreamingSeq,
    setLoading,
    setIsStopping,
    setError,
    onBeforeStopSeq: (seq) => {
      stoppedStreamingSeqRef.current.add(seq)
    },
  })

  const lastAssistantMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') {
        return messages[i].id
      }
    }
    return null
  }, [messages])

  // 同步更新 ref，并在会话切换时取消未完成的流式请求
  useEffect(() => {
    // 会话切换时，取消当前未完成的流式请求
    if (currentSessionIdRef.current !== sessionId) {
      if (abortControllerRef.current) {
        abortControllerRef.current()
        abortControllerRef.current = null
      }
      // 不再立即清空旧消息，保留显示直到新数据加载完成
      // 这样避免"满屏字突然变空"的突兀感
      setIsSwitchingSession(true)
      setError(null)
      // 清空折叠信号，避免新 session 继承旧 session 的折叠状态
      setFoldSignals(new Map())
      
      // 重置加载标志，允许加载新 session 的历史消息
      hasLoadedRef.current = false
      previousActiveContextPathRef.current = '/'
      setDefaultContextPath('/')
      setActiveContextPath('/')
      setContextPathItems([])
      
      // 清理交互式工具状态
      resetInteractiveTool()
      resetUploadState({ clearHandled: true })
      setRpcUploadToolCalls([])
      clearAllToolStreams()
    }
    currentSessionIdRef.current = sessionId
    // 切换会话时重置滚动标志
    resetScrollState()
    // 切换会话时重置流式状态
    setStreamingSeq(null)
    setIsStopping(false)
  }, [clearAllToolStreams, resetInteractiveTool, resetScrollState, resetUploadState, sessionId])

  useBeforeSessionSwitch({
    setIsSwitchingSession,
    setLoading,
    setError,
  })

  const applyContextSnapshot = useCallback((items: SessionContextPathItem[], fallbackFromServer?: string) => {
    const fallback = fallbackFromServer || '/'
    setDefaultContextPath(fallback)
    setContextPathItems(items)

    const available = new Set(items.map((item) => item.contextPath))
    const preferred = activeContextPathRef.current || fallback
    const nextPath = available.has(preferred) ? preferred : fallback
    if (nextPath !== activeContextPathRef.current) {
      setActiveContextPath(nextPath)
    }
  }, [])

  useEffect(() => {
    if (!currentSessionId) {
      setContextPathItems([])
      setContextPathLoading(false)
      setDefaultContextPath('/')
      setActiveContextPath('/')
      previousActiveContextPathRef.current = '/'
      return
    }
    setContextPathLoading(true)
  }, [currentSessionId])

  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    const stopWatching = watchSessionEvents(currentSessionId, {
      includeSnapshot: true,
      onContextSnapshot: (event) => {
        applyContextSnapshot(event.items || [], event.defaultContextPath)
        setContextPathLoading(false)
      },
      onContextUpsert: (event) => {
        const item = event.item
        if (!item?.contextPath) {
          return
        }

        setContextPathItems((prev) => {
          const index = prev.findIndex((x) => x.contextPath === item.contextPath)
          if (index === -1) {
            return [...prev, item].sort((a, b) => a.contextPath.localeCompare(b.contextPath))
          }

          const next = [...prev]
          next[index] = item
          return next
        })

        if (item.contextPath === activeContextPathRef.current) {
          return
        }

        if (activeContextPathRef.current === defaultContextPath && item.contextPath === defaultContextPath) {
          setActiveContextPath(defaultContextPath)
        }
      },
      onContextRemove: (event) => {
        const removedPath = event.contextPath
        if (!removedPath) {
          return
        }

        setContextPathItems((prev) => {
          const next = prev.filter((x) => x.contextPath !== removedPath)
          const available = new Set(next.map((x) => x.contextPath))
          if (!available.has(activeContextPathRef.current)) {
            const fallback = available.has(defaultContextPath)
              ? defaultContextPath
              : (next[0]?.contextPath || '/')
            setActiveContextPath(fallback)
          }
          return next
        })
      },
      onInvoke: (event) => {
        emitEmbeddedToolCallIfNeeded({
          sessionId: event.session_id,
          callId: event.call_id,
          toolName: event.tool_name,
          args: event.args,
        })
      },
      onError: (err) => {
        console.error('session-events SSE 订阅失败:', err)
        setContextPathLoading(false)
      },
    })

    return () => {
      stopWatching()
    }
  }, [applyContextSnapshot, currentSessionId, defaultContextPath, emitEmbeddedToolCallIfNeeded])

  useEffect(() => {
    const handleContextSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ contextPath?: string }>).detail
      const nextPath = detail?.contextPath
      if (!nextPath || nextPath === activeContextPathRef.current) {
        return
      }
      setActiveContextPath(nextPath)
    }

    window.addEventListener('session:contextSelect', handleContextSelect)
    return () => {
      window.removeEventListener('session:contextSelect', handleContextSelect)
    }
  }, [])

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('session:contextStateChanged', {
        detail: {
          sessionId: currentSessionId,
          activeContextPath,
          defaultContextPath,
          items: contextPathItems,
          loading: contextPathLoading,
        },
      }),
    )
  }, [activeContextPath, contextPathItems, contextPathLoading, currentSessionId, defaultContextPath])

  // 启动流式请求
  const startStreaming = useCallback(
    (targetSessionId: string, targetSeq: number, contextPath: string, lastEventId: number) => {
      stoppedStreamingSeqRef.current.delete(targetSeq)

      if (abortControllerRef.current) {
        abortControllerRef.current()
      }

      const streamingSessionId = targetSessionId
      clearStreamSectionState()
      clearAllToolStreams()
      embedToolArgsBySubSeqRef.current.clear()
      embedToolCallIdBySubSeqRef.current.clear()
      embedToolCallResolveInFlightRef.current.clear()

      const resolveEmbeddedToolCallId = async (subSeq: number): Promise<string | null> => {
        const cached = embedToolCallIdBySubSeqRef.current.get(subSeq)
        if (cached) {
          return cached
        }

        const latest = await getOrSendMessages(streamingSessionId, contextPath, {
          beforeSeq: 'after_tail',
          limit: 20,
        })

        for (const msg of latest.messages) {
          if (msg.seq !== targetSeq) {
            continue
          }
          const section = msg.sections.find((item) => item.subSeq === subSeq)
          if (section?.toolCallId) {
            embedToolCallIdBySubSeqRef.current.set(subSeq, section.toolCallId)
            return section.toolCallId
          }
        }

        return null
      }

      const maybeEmitEmbeddedToolCall = async (subSeq: number): Promise<void> => {
        if (!embedRouterRef.current) {
          return
        }

        const toolName = toolNameBySubSeqRef.current.get(subSeq)
        if (!toolName) {
          return
        }

        if (embedToolCallResolveInFlightRef.current.has(subSeq)) {
          return
        }

        embedToolCallResolveInFlightRef.current.add(subSeq)
        try {
          const callId = await resolveEmbeddedToolCallId(subSeq)
          if (!callId || emittedEmbedToolCallIdsRef.current.has(callId)) {
            return
          }

          const rawArgs = embedToolArgsBySubSeqRef.current.get(subSeq) ?? '{}'
          embedRouterRef.current.emitToolCall({
            sessionId: streamingSessionId,
            callId,
            toolName,
            args: parseJsonSafe(rawArgs),
          })
          emittedEmbedToolCallIdsRef.current.add(callId)
        } finally {
          embedToolCallResolveInFlightRef.current.delete(subSeq)
        }
      }

      abortControllerRef.current = streamMessages(streamingSessionId, contextPath, targetSeq, lastEventId, {
        onCreate: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          if (event.type === 'tool' && typeof event.subSeq === 'number' && event.toolname) {
            toolNameBySubSeqRef.current.set(event.subSeq, event.toolname)
            embedToolArgsBySubSeqRef.current.set(event.subSeq, event.toolargs ?? '')
            if (typeof event.tool_call_id === 'string' && event.tool_call_id) {
              embedToolCallIdBySubSeqRef.current.set(event.subSeq, event.tool_call_id)
            }
            if (event.argsReady) {
              void maybeEmitEmbeddedToolCall(event.subSeq)
            }
          }
          handleCreateEvent(targetSeq, event)
        },
        onAppend: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          if (typeof event.subSeq === 'number' && typeof event.toolargs === 'string') {
            const prevArgs = embedToolArgsBySubSeqRef.current.get(event.subSeq) ?? ''
            embedToolArgsBySubSeqRef.current.set(event.subSeq, `${prevArgs}${event.toolargs}`)
          }
          handleAppendEvent(targetSeq, event)
        },
        onUpdate: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          if (typeof event.subSeq === 'number') {
            if (typeof event.toolargs === 'string') {
              embedToolArgsBySubSeqRef.current.set(event.subSeq, event.toolargs)
            }
            if (typeof event.tool_call_id === 'string' && event.tool_call_id) {
              embedToolCallIdBySubSeqRef.current.set(event.subSeq, event.tool_call_id)
            }
            if (event.argsReady) {
              void maybeEmitEmbeddedToolCall(event.subSeq)
            }
          }
          handleUpdateEvent(targetSeq, event)
        },
        onTitle: (title) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          window.dispatchEvent(
            new CustomEvent('session:titleUpdated', {
              detail: { sessionId: streamingSessionId, title },
            }),
          )
        },
        onDone: (stopReason) => {
          if (streamingSessionId !== currentSessionIdRef.current) return

          let keepToolStreams = false
          setMessages((prev) => {
            const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
            if (targetMsgIndex === -1) {
              return prev
            }

            const oldMsg = prev[targetMsgIndex]
            const updatedMsg = {
              ...oldMsg,
              isStreaming: false,
              stopReason,
            }

            const newMessages = [...prev]
            newMessages[targetMsgIndex] = updatedMsg
            keepToolStreams = hasActiveToolExecutions(newMessages)
            return newMessages
          })

          streamingMessageIdRef.current = null
          setStreamingSeq(null)
          setLoading(false)
          if (!keepToolStreams) {
            clearAllToolStreams()
            resetInteractiveTool()
          }
        },
        onError: (err) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          console.error('流式响应错误:', err)

          let keepToolStreams = false
          setMessages((prev) => {
            const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
            if (targetMsgIndex === -1) {
              return prev
            }

            const oldMsg = prev[targetMsgIndex]
            const updatedMsg = {
              ...oldMsg,
              isStreaming: false,
              stopReason: 'error' as const,
              error: err.message || String(err),
            }

            const newMessages = [...prev]
            newMessages[targetMsgIndex] = updatedMsg
            keepToolStreams = hasActiveToolExecutions(newMessages)
            return newMessages
          })

          streamingMessageIdRef.current = null
          setStreamingSeq(null)
          if (!keepToolStreams) {
            clearAllToolStreams()
            resetInteractiveTool()
          }
          // 流式中断属于消息内联错误，不走页面顶部请求级错误提示。
          setLoading(false)
        },
      })
    },
    [
      clearAllToolStreams,
      clearStreamSectionState,
      handleAppendEvent,
      handleCreateEvent,
      handleUpdateEvent,
      resetInteractiveTool,
    ],
  )

  const { paginationState, setPaginationState, loadHistory, loadOlderMessages, autoTrimHistory } = useSessionHistory({
    currentSessionId,
    activeContextPath,
    currentSessionIdRef,
    startStreaming,
    sectionsMapRef,
    streamingMessageIdRef,
    messagesContainerRef,
    preserveScrollOnPrependRef,
    previousScrollMetricsRef,
    isAutoScrollRef,
    trimSuppressionUntilRef,
    setMessages,
    setLoading,
    setError,
    setIsSwitchingSession,
    setStreamingSeq,
  })

  const activeContextLatestSeq = useMemo(() => {
    const activeItem = contextPathItems.find((item) => item.contextPath === activeContextPath)
    if (typeof activeItem?.latestSeq === 'number') {
      return activeItem.latestSeq
    }
    return paginationState.latestSeq
  }, [activeContextPath, contextPathItems, paginationState.latestSeq])

  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) {
      return
    }

    const handleScrollForTrim = () => {
      autoTrimHistory()
    }

    container.addEventListener('scroll', handleScrollForTrim, { passive: true })
    return () => {
      container.removeEventListener('scroll', handleScrollForTrim)
    }
  }, [autoTrimHistory, messagesContainerRef])

  useEffect(() => {
    autoTrimHistory()
  }, [autoTrimHistory, messages, streamingSeq])

  // 首次加载历史消息（使用 hasLoadedRef 防止 StrictMode 重复加载）
  useEffect(() => {
    if (hasLoadedRef.current) return
    hasLoadedRef.current = true
    loadHistory()
  }, [loadHistory])

  const { sendMessage } = useSessionSendMessage({
    currentSessionId,
    activeContextPath,
    loading,
    isStopping,
    latestSeq: activeContextLatestSeq,
    isAutoScrollRef,
    scrollToBottomAuto,
    sectionsMapRef,
    streamingMessageIdRef,
    setMessages,
    setLoading,
    setError,
    setPaginationState,
    setStreamingSeq,
    startStreaming,
    loadHistory,
  })
  useEffect(() => {
    embedSendMessageRef.current = sendMessage
  }, [sendMessage])

  useEffect(() => {
    if (!currentSessionId || loading || isStopping) {
      return
    }

    if (flushingEmbedMessagesRef.current) {
      return
    }

    const flushQueuedEmbedMessages = async () => {
      flushingEmbedMessagesRef.current = true
      try {
        let progressed = true
        while (progressed) {
          progressed = false
          const index = pendingEmbedMessagesRef.current.findIndex((item) => item.sessionId === currentSessionId)
          if (index < 0) {
            break
          }

          const [queued] = pendingEmbedMessagesRef.current.splice(index, 1)
          const ok = await embedSendMessageRef.current(queued.text)
          if (!ok) {
            pendingEmbedMessagesRef.current.splice(index, 0, queued)
            break
          }
          progressed = true
        }
      } finally {
        flushingEmbedMessagesRef.current = false
      }
    }

    void flushQueuedEmbedMessages()
  }, [currentSessionId, loading, isStopping])

  const { handleSend, handleQuickUploadIntent } = useSessionInputActions({
    loading,
    isStopping,
    isReadonly: isEmbeddedReadonly,
    currentSessionId,
    streamingSeq,
    inputRef,
    sendMessage,
  })

  useEffect(() => {
    const handleRequestSendMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ content?: string; sessionId?: string }>).detail
      const content = detail?.content?.trim()
      if (!content) {
        return
      }

      if (detail?.sessionId && detail.sessionId !== currentSessionId) {
        return
      }

      if (isEmbeddedReadonly) {
        return
      }

      void sendMessage(content)
    }

    window.addEventListener('session:requestSendMessage', handleRequestSendMessage)
    return () => {
      window.removeEventListener('session:requestSendMessage', handleRequestSendMessage)
    }
  }, [currentSessionId, isEmbeddedReadonly, sendMessage])

  useEffect(() => {
    if (!embedParentOrigin) {
      return
    }

    const router = new FrameMessageRouter({
      allowedParentOrigins: [embedParentOrigin],
      targetParentOrigin: embedTargetParentOrigin ?? '*',
      handlers: {
        onInit: async (payload) => {
          embedInitRef.current = payload
        },
        onUpsertSession: async () => {
          if (!embedInitRef.current) {
            throw new Error('embed init payload is missing')
          }

          const response = await upsertEmbeddedSession({
            externalSessionKey: embedInitRef.current.session.externalSessionKey,
            embedSource: embedInitRef.current.session.embedSource,
            title: embedInitRef.current.session.title,
            metadata: embedInitRef.current.session.metadata,
          })

          if (response.id !== currentSessionIdRef.current) {
            navigate(`/home/session/${response.id}${window.location.search}`, { replace: true })
          }

          const boundSession: SessionBoundPayload = {
            sessionId: response.id,
            mode: response.mode,
            sessionType: 'embedded',
            readonlyInMain: response.readonlyInMain ?? true,
          }

          return boundSession
        },
        onSendMessage: async (payload) => {
          if (!payload.text?.trim()) {
            return
          }

          if (payload.sessionId !== currentSessionIdRef.current) {
            navigate(`/home/session/${payload.sessionId}${window.location.search}`, { replace: true })
            pendingEmbedMessagesRef.current.push({
              sessionId: payload.sessionId,
              text: payload.text,
            })
            return
          }

          const ok = await embedSendMessageRef.current(payload.text)
          if (!ok) {
            pendingEmbedMessagesRef.current.push({
              sessionId: payload.sessionId,
              text: payload.text,
            })
          }
        },
        onRegisterTool: async (payload) => {
          registeredEmbedToolNamesRef.current.add(payload.tool.name)
          await registerEmbeddedSessionTool(payload.sessionId, {
            name: payload.tool.name,
            description: payload.tool.description,
            inputSchema: payload.tool.inputSchema,
          })
        },
        onUnregisterTool: async (payload) => {
          registeredEmbedToolNamesRef.current.delete(payload.toolName)
          await unregisterEmbeddedSessionTool(payload.sessionId, payload.toolName)
        },
        onToolResult: async (payload) => {
          await reportEmbeddedToolResult(payload.sessionId, {
            callId: payload.callId,
            ok: payload.ok,
            result: payload.result,
            error: payload.error,
            errorMessage: payload.error?.message,
          })
        },
        onSetReadonly: async (payload) => {
          setEmbedReadonlyOverride(payload.readonly)
        },
      },
    })

    embedRouterRef.current = router

    if (!user) {
      router.emitAuthRequired('/login')
      return () => {
        router.dispose()
        if (embedRouterRef.current === router) {
          embedRouterRef.current = null
        }
      }
    }

    router.start()

    return () => {
      router.dispose()
      if (embedRouterRef.current === router) {
        embedRouterRef.current = null
      }
    }
  }, [embedParentOrigin, embedTargetParentOrigin, navigate, user])

  useEffect(() => {
    emittedEmbedToolCallIdsRef.current.clear()
    registeredEmbedToolNamesRef.current.clear()
  }, [currentSessionId])

  // 清理流式连接
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current()
      }
    }
  }, [])

  const { sendTerminalInput, sendTerminalResize } = useTerminalToolInputActions({
    currentSessionId,
    activeContextPath,
    setError,
  })

  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    if (previousActiveContextPathRef.current === activeContextPath) {
      return
    }

    previousActiveContextPathRef.current = activeContextPath

    if (abortControllerRef.current) {
      abortControllerRef.current()
      abortControllerRef.current = null
    }

    sectionsMapRef.current.clear()
    pendingAppendRef.current.clear()
    toolNameBySubSeqRef.current.clear()
    streamingMessageIdRef.current = null
    setMessages([])
    setFoldSignals(new Map())
    setStreamingSeq(null)
    setIsStopping(false)
    setPaginationState((prev) => ({
      ...prev,
      hasMoreOld: false,
      hasMoreNew: false,
      oldestSeq: null,
      newestSeq: null,
      latestSeq: 0,
      isLoadingMore: false,
      foldedCount: 0,
    }))
    clearAllToolStreams()
    resetInteractiveTool()
    resetUploadState({ clearHandled: true })
    void loadHistory()
  }, [
    activeContextPath,
    clearAllToolStreams,
    currentSessionId,
    loadHistory,
    resetInteractiveTool,
    resetUploadState,
    setPaginationState,
  ])

  const terminalPanelEntries = useMemo(() => (
    interactiveTools
      .filter((tool) => tool.isConfirmed)
      .map((tool) => {
        const key = `terminal:${tool.seq}:${tool.subSeq}`
        const toolState = getToolFragmentBySeqSubSeq(messages, tool.seq, tool.subSeq)
        const hasError = !!toolState && (toolState.status === 'error' || !!toolState.error)
        const status = toolState?.status || 'running'
        const streamEvent =
          terminalStreamEvent
          && terminalStreamEvent.seq === tool.seq
          && terminalStreamEvent.subSeq === tool.subSeq
            ? {
                id: terminalStreamEvent.id,
                mode: terminalStreamEvent.mode,
                chunk: terminalStreamEvent.chunk,
              }
            : undefined

        return {
          key,
          seq: tool.seq,
          subSeq: tool.subSeq,
          toolName: tool.toolName,
          hasError,
          status,
          terminalKey: `${tool.seq}:${tool.subSeq}`,
          snapshotOutput: getInteractiveToolSnapshotOutput(tool.seq, tool.subSeq),
          streamEvent,
        }
      })
  ), [getInteractiveToolSnapshotOutput, interactiveTools, messages, terminalStreamEvent])

  const interactionPanelEntries = useMemo(() => {
    const terminalPanels = terminalPanelEntries.map((entry) => {
      const tool = getToolFragmentBySeqSubSeq(messages, entry.seq, entry.subSeq)
      return {
        key: entry.key,
        panelType: 'terminal' as const,
        seq: entry.seq,
        subSeq: entry.subSeq,
        toolName: entry.toolName,
        label: tool?.purpose || entry.toolName || '终端工具',
        hasError: entry.hasError,
        unreadSignal: entry.streamEvent?.id ?? null,
        terminal: entry,
      }
    })

    return [...terminalPanels, ...uploadPanelEntries]
  }, [messages, terminalPanelEntries, uploadPanelEntries])

  const panelSources = useMemo(() => {
    const sources = [] as Array<{
      id: string | null
      panelType: 'terminal' | 'upload'
      seq: number
      subSeq: number
      label: string
      active: boolean
      hasError?: boolean
      unreadSignal?: string | number | null
    }>

    interactionPanelEntries.forEach((entry) => {
      sources.push({
        id: entry.key,
        panelType: entry.panelType,
        seq: entry.seq,
        subSeq: entry.subSeq,
        label: entry.label,
        active: true,
        hasError: entry.hasError,
        unreadSignal: entry.unreadSignal,
      })
    })

    return sources
  }, [
    interactionPanelEntries,
  ])

  const {
    interactivePanels,
    clearPanels,
    setPanelMinimized,
    expandPanel,
    isPanelMinimized,
  } = useInteractivePanelsRegistry(panelSources)

  useEffect(() => {
    clearPanels()
  }, [clearPanels, sessionId])

  const minimizedPanelEntries = useMemo(() => {
    const entries: Array<{
      id: string
      label: string
      toolName?: string
      panelType: 'terminal' | 'upload'
      isActive: boolean
      hasRecentActivity: boolean
      onRestore: () => void
    }> = []

    interactionPanelEntries.forEach((entry) => {
      const panel = interactivePanels.get(entry.key)
      entries.push({
        id: entry.key,
        label: entry.label,
        toolName: entry.toolName,
        panelType: entry.panelType,
        isActive: !isPanelMinimized(entry.key),
        hasRecentActivity: !!panel?.lastActivityAt && activityNow - panel.lastActivityAt < 5000,
        onRestore: () => {
          expandPanel(entry.key)
        },
      })
    })

    return entries
  }, [
    interactivePanels,
    activityNow,
    isPanelMinimized,
    expandPanel,
    interactionPanelEntries,
  ])

  const shouldShowInteractiveSelector = useMemo(() => {
    if (minimizedPanelEntries.length === 0) {
      return false
    }

    const activeCount = minimizedPanelEntries.filter((entry) => entry.isActive).length
    const minimizedCount = minimizedPanelEntries.length - activeCount

    // 单个工具且已展开时，不显示选择栏。
    if (minimizedPanelEntries.length === 1 && activeCount === 1 && minimizedCount === 0) {
      return false
    }

    return true
  }, [minimizedPanelEntries])

  const refreshInteractiveScrollState = useCallback(() => {
    const el = interactiveSelectorScrollRef.current
    if (!el) {
      setCanScrollInteractiveLeft(false)
      setCanScrollInteractiveRight(false)
      return
    }

    const maxScrollLeft = el.scrollWidth - el.clientWidth
    setCanScrollInteractiveLeft(el.scrollLeft > 2)
    setCanScrollInteractiveRight(maxScrollLeft - el.scrollLeft > 2)
  }, [])

  const scrollInteractiveSelectorBy = useCallback((delta: number) => {
    const el = interactiveSelectorScrollRef.current
    if (!el) {
      return
    }

    el.scrollBy({ left: delta, behavior: 'smooth' })
  }, [])

  useEffect(() => {
    if (!shouldShowInteractiveSelector) {
      setCanScrollInteractiveLeft(false)
      setCanScrollInteractiveRight(false)
      return
    }

    const el = interactiveSelectorScrollRef.current
    if (!el) {
      return
    }

    refreshInteractiveScrollState()

    const handleScroll = () => {
      refreshInteractiveScrollState()
    }

    el.addEventListener('scroll', handleScroll)
    window.addEventListener('resize', handleScroll)
    const raf = window.requestAnimationFrame(handleScroll)

    return () => {
      window.cancelAnimationFrame(raf)
      el.removeEventListener('scroll', handleScroll)
      window.removeEventListener('resize', handleScroll)
    }
  }, [minimizedPanelEntries, refreshInteractiveScrollState, shouldShowInteractiveSelector])

  useEffect(() => {
    const hasRecentActivity = Array.from(interactivePanels.values()).some(
      (panel) => !!panel.lastActivityAt && activityNow - panel.lastActivityAt < 5000,
    )

    if (!hasRecentActivity) {
      return
    }

    const timer = globalThis.setInterval(() => {
      setActivityNow(Date.now())
    }, 500)

    return () => {
      globalThis.clearInterval(timer)
    }
  }, [activityNow, interactivePanels])

  // 如果没有选择会话，显示创建会话按钮
  if (!currentSessionId) {
    return (
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          gap: 2,
        }}
      >
        <Typography variant="h6" color="text.secondary">
          请选择一个会话或创建新会话
        </Typography>
        <Button
          variant="contained"
          startIcon={<Add />}
          onClick={handleCreateSession}
          disabled={creatingSession}
          sx={{
            borderRadius: 20,
            color: 'white',
            background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
            '&:hover': {
              color: 'white',
              background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
            },
            '&.Mui-disabled': {
              color: 'rgba(255, 255, 255, 0.7)',
              background: 'linear-gradient(135deg, #9B8FC0 0%, #5A4A80 100%)',
            },
          }}
        >
          {creatingSession ? <CircularProgress size={20} sx={{ color: 'white' }} /> : '新建会话'}
        </Button>
        {error && (
          <Paper
            elevation={0}
            sx={{
              px: 1.5,
              py: 1,
              borderRadius: 2,
              backgroundColor: 'error.light',
              color: 'error.contrastText',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography variant="body2">{error.message}</Typography>
              {error.detail && (
                <Tooltip title={error.detail} placement="right" arrow>
                  <InfoOutlined
                    sx={{
                      fontSize: 18,
                      cursor: 'help',
                      opacity: 0.8,
                    }}
                  />
                </Tooltip>
              )}
            </Box>
          </Paper>
        )}
      </Box>
    )
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* 错误提示 */}
      {error && (
        <Paper
          elevation={0}
          sx={{
            p: 1.5,
            mb: 2,
            borderRadius: 2,
            backgroundColor: 'error.light',
            color: 'error.contrastText',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2">{error.message}</Typography>
            {error.detail && (
              <Tooltip title={error.detail} placement="right" arrow>
                <InfoOutlined
                  sx={{
                    fontSize: 18,
                    cursor: 'help',
                    opacity: 0.8,
                  }}
                />
              </Tooltip>
            )}
          </Box>
        </Paper>
      )}

      {isEmbeddedReadonly && (
        <Paper
          elevation={0}
          sx={{
            mb: 2,
            px: 2,
            py: 1.5,
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'rgba(103, 80, 164, 0.24)',
            backgroundColor: 'rgba(103, 80, 164, 0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <Box>
            <Typography variant="body2" sx={{ color: '#21005D', fontWeight: 600 }}>
              当前会话为嵌入式只读会话
            </Typography>
            <Typography variant="caption" color="text.secondary">
              该会话只能在嵌入来源中发送消息和执行交互工具，主站仅提供历史查看。
            </Typography>
          </Box>
          <Chip
            label={sessionMeta?.embedSource ? `来源：${sessionMeta.embedSource}` : '嵌入式'}
            size="small"
            sx={{
              color: '#4D2F7A',
              backgroundColor: 'rgba(103, 80, 164, 0.14)',
              fontWeight: 600,
            }}
          />
        </Paper>
      )}

      <SessionMessageList
        sessionId={sessionId}
        messages={messages}
        isSwitchingSession={isSwitchingSession}
        paginationState={paginationState}
        loadOlderMessages={loadOlderMessages}
        lastAssistantMessageId={lastAssistantMessageId}
        foldSignals={foldSignals}
        renderMarkdown={renderMarkdown}
        showScrollButton={showScrollButton}
        onScrollToBottomClick={handleScrollToBottomClick}
        onContinueMessage={sendMessage}
        continueDisabled={isEmbeddedReadonly}
        messagesContainerRef={messagesContainerRef}
        messagesEndRef={messagesEndRef}
      />

      {/* 交互式 Terminal UI（支持并发多面板） */}
      {!isEmbeddedReadonly && terminalPanelEntries.map((entry) => (
        <TerminalInteractionPanel
          key={entry.key}
          visible={!isPanelMinimized(entry.key)}
          toolName={entry.toolName}
          terminalKey={entry.terminalKey}
          snapshotOutput={entry.snapshotOutput}
          streamEvent={entry.streamEvent}
          onInput={(data) => {
            if (!canDispatchToolInput(entry.seq, entry.subSeq)) {
              return
            }
            void sendTerminalInput(entry.seq, entry.subSeq, entry.toolName, data)
          }}
          onResize={(size) => {
            if (!canDispatchToolInput(entry.seq, entry.subSeq)) {
              return
            }
            sendTerminalResize(entry.seq, entry.subSeq, entry.toolName, size)
          }}
          onStop={handleStop}
          onMinimize={() => {
            setPanelMinimized(entry.key, true)
          }}
          isStopping={isStopping}
        />
      ))}

      {!isEmbeddedReadonly && (
        <SshUploadRequestPanels
          entries={uploadPanelEntries}
          isPanelMinimized={isPanelMinimized}
          setPanelMinimized={setPanelMinimized}
          sshEnvNames={sshEnvNames}
          getSelectedUploadFiles={getSelectedUploadFiles}
          handleUploadFileSelection={handleUploadFileSelection}
          handleConfirmUploadInteraction={handleConfirmUploadInteraction}
          handleCancelUploadInteraction={handleCancelUploadInteraction}
        />
      )}

      {!isEmbeddedReadonly && shouldShowInteractiveSelector ? (
        <Box
          sx={{
            mb: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            minWidth: 0,
          }}
        >
          <IconButton
            size="small"
            onClick={() => {
              scrollInteractiveSelectorBy(-220)
            }}
            disabled={!canScrollInteractiveLeft}
            sx={{
              flex: '0 0 auto',
              width: 28,
              height: 28,
              border: '1px solid',
              borderColor: canScrollInteractiveLeft ? 'divider' : 'transparent',
              color: canScrollInteractiveLeft ? 'text.secondary' : 'text.disabled',
            }}
          >
            <KeyboardArrowLeft sx={{ fontSize: 18 }} />
          </IconButton>

          <Box
            ref={interactiveSelectorScrollRef}
            onWheel={(event) => {
              const el = interactiveSelectorScrollRef.current
              if (!el) {
                return
              }

              if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
                return
              }

              event.preventDefault()
              el.scrollBy({ left: event.deltaY, behavior: 'auto' })
            }}
            sx={{
              flex: 1,
              minWidth: 0,
              overflowX: 'auto',
              overflowY: 'hidden',
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              '&::-webkit-scrollbar': {
                display: 'none',
              },
            }}
          >
            <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap', py: 0.1, pr: 0.25 }}>
              {minimizedPanelEntries.map((entry) => (
                <Box key={entry.id} sx={{ position: 'relative', display: 'inline-flex', alignItems: 'center', flex: '0 0 auto' }}>
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={(() => {
                      const iconKey = getInteractiveToolIconKey(entry.toolName, entry.panelType)
                      const Icon = INTERACTIVE_ICON_COMPONENTS[iconKey]
                      return <Icon sx={{ fontSize: 14 }} />
                    })()}
                    onClick={entry.onRestore}
                    sx={{
                      minHeight: 34,
                      px: 1.5,
                      py: 0.45,
                      borderRadius: 1.5,
                      textTransform: 'none',
                      fontSize: '0.8125rem',
                      fontWeight: 500,
                      lineHeight: 1.35,
                      borderColor: entry.isActive ? 'primary.main' : 'divider',
                      color: entry.isActive ? 'primary.main' : 'text.primary',
                      backgroundColor: entry.isActive ? 'rgba(103, 80, 164, 0.1)' : 'action.hover',
                      '& .MuiButton-startIcon': {
                        mr: 0.75,
                        color: entry.isActive ? 'primary.main' : 'text.secondary',
                      },
                      '&:hover': {
                        borderColor: entry.isActive ? 'primary.dark' : 'action.active',
                        backgroundColor: entry.isActive ? 'rgba(103, 80, 164, 0.16)' : 'action.selected',
                      },
                    }}
                  >
                    {entry.label}
                  </Button>

                  {!entry.isActive && entry.hasRecentActivity ? (
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 3,
                        right: 5,
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        backgroundColor: 'error.main',
                        boxShadow: (theme) => `0 0 0 2px ${theme.palette.background.paper}`,
                        animation: 'interactive-panel-alert 1s ease-in-out infinite',
                        '@keyframes interactive-panel-alert': {
                          '0%': { opacity: 0.25 },
                          '50%': { opacity: 1 },
                          '100%': { opacity: 0.25 },
                        },
                      }}
                    />
                  ) : null}
                </Box>
              ))}
            </Box>
          </Box>

          <IconButton
            size="small"
            onClick={() => {
              scrollInteractiveSelectorBy(220)
            }}
            disabled={!canScrollInteractiveRight}
            sx={{
              flex: '0 0 auto',
              width: 28,
              height: 28,
              border: '1px solid',
              borderColor: canScrollInteractiveRight ? 'divider' : 'transparent',
              color: canScrollInteractiveRight ? 'text.secondary' : 'text.disabled',
            }}
          >
            <KeyboardArrowRight sx={{ fontSize: 18 }} />
          </IconButton>
        </Box>
      ) : null}

      {/* 消息输入框 - 胶囊形状 */}
      <Paper
        elevation={2}
        sx={{
          px: 1.5,
          py: 0.5,
          borderRadius: '24px',
          display: 'flex',
          gap: 1,
          alignItems: 'center',
          backgroundColor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          opacity: loading ? 0.7 : 1,
        }}
      >
        <IconButton
          size="small"
          sx={{ color: 'text.secondary' }}
          disabled={loading || isStopping || !!streamingSeq || isEmbeddedReadonly}
          onClick={() => {
            void handleQuickUploadIntent()
          }}
        >
          <AttachFile sx={{ fontSize: 20 }} />
        </IconButton>
        <TextField
          inputRef={inputRef}
          fullWidth
          multiline
          maxRows={6}
          minRows={1}
          placeholder={isEmbeddedReadonly ? '该嵌入式会话在主站只读' : isStopping ? '正在停止...' : streamingSeq ? 'AI正在回答...' : '输入消息...'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !streamingSeq && !isStopping && !isEmbeddedReadonly) {
              e.preventDefault()
              void handleSend()
            }
          }}
          variant="standard"
          InputProps={{
            disableUnderline: true,
          }}
          disabled={loading || isStopping || isEmbeddedReadonly}
          sx={{
            flex: 1,
            '& .MuiInputBase-root': {
              py: 1,
              alignItems: 'flex-start',
            },
            '& .MuiInputBase-input': {
              fontSize: '0.95rem',
              '&::placeholder': {
                color: 'text.secondary',
                opacity: 0.8,
              },
            },
          }}
        />
        <Button
          size="small"
          variant={renderMarkdown ? 'contained' : 'outlined'}
          onClick={() => setRenderMarkdown((prev) => !prev)}
          disabled={loading || isStopping || isEmbeddedReadonly}
          sx={{
            minWidth: 76,
            height: 30,
            borderRadius: '999px',
            px: 1.2,
            fontSize: '0.72rem',
            whiteSpace: 'nowrap',
            color: renderMarkdown ? '#fff' : 'text.secondary',
            backgroundColor: renderMarkdown ? '#6750A4' : 'transparent',
            borderColor: 'divider',
            '&:hover': {
              backgroundColor: renderMarkdown ? '#5C4796' : 'action.hover',
              borderColor: renderMarkdown ? '#5C4796' : 'text.secondary',
            },
          }}
        >
          {renderMarkdown ? 'MD 渲染' : 'MD 原文'}
        </Button>
        <IconButton
          onClick={streamingSeq ? handleStop : handleSend}
          disabled={isEmbeddedReadonly || isStopping || (streamingSeq ? false : loading)}
          sx={{
            width: 32,
            height: 32,
            color: streamingSeq || !loading ? '#6750A4' : 'text.disabled',
            '&:hover': {
              border: '1px solid',
              borderColor: streamingSeq || !loading ? '#6750A4' : 'divider',
            },
          }}
        >
          {isStopping ? (
            <CircularProgress size={18} sx={{ color: '#6750A4' }} />
          ) : streamingSeq ? (
            <Stop sx={{ fontSize: 18 }} />
          ) : loading ? (
            <CircularProgress size={18} sx={{ color: '#6750A4' }} />
          ) : (
            <ArrowUpward sx={{ fontSize: 18 }} />
          )}
        </IconButton>
      </Paper>
    </Box>
  )
}

export default memo(SessionPage)
