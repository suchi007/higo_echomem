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
} from '@mui/material'
import ArrowUpward from '@mui/icons-material/ArrowUpward'
import AttachFile from '@mui/icons-material/AttachFile'
import Add from '@mui/icons-material/Add'
import InfoOutlined from '@mui/icons-material/InfoOutlined'
import Stop from '@mui/icons-material/Stop'
import { TerminalInteractionPanel } from '../../components/common/TerminalInteractionPanel'
import {
  streamMessages,
} from '../../api'
import { SessionMessageList } from '../../components/chat/SessionMessageList'
import { UploadToolInteractionPanel } from '../../components/chat/UploadToolInteractionPanel'
import { useBeforeSessionSwitch } from '../../components/chat/hooks/useBeforeSessionSwitch'
import { useInteractiveTerminalTool } from '../../components/chat/hooks/useInteractiveTerminalTool'
import { useSessionInputActions } from '../../components/chat/hooks/useSessionInputActions'
import { useMessageListScroll } from '../../components/chat/hooks/useMessageListScroll'
import { useSessionControls } from '../../components/chat/hooks/useSessionControls'
import { useSessionHistory } from '../../components/chat/hooks/useSessionHistory'
import { useSessionSendMessage } from '../../components/chat/hooks/useSessionSendMessage'
import { useSessionStreamSections } from '../../components/chat/hooks/useSessionStreamSections'
import { useTerminalPanelProps } from '../../components/chat/hooks/useTerminalPanelProps'
import { useTerminalToolInputActions } from '../../components/chat/hooks/useTerminalToolInputActions'
import { useToolStreamBridge } from '../../components/chat/hooks/useToolStreamBridge'
import { useUploadToolInteraction } from '../../components/chat/hooks/useUploadToolInteraction'
import type { DisplayMessage } from '../../types/message'

function parseAssistantSeq(messageId: string): number | null {
  if (!messageId.startsWith('assistant-')) {
    return null
  }
  const seq = Number(messageId.replace('assistant-', ''))
  return Number.isFinite(seq) ? seq : null
}

function SessionPage() {
  const navigate = useNavigate()
  const { sessionId } = useParams<{ sessionId?: string }>()
  const [renderMarkdown, setRenderMarkdown] = useState(true)
  const [messages, setMessages] = useState<DisplayMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null)
  const [streamingSeq, setStreamingSeq] = useState<number | null>(null)
  const [isStopping, setIsStopping] = useState(false)
  const [isSwitchingSession, setIsSwitchingSession] = useState(false)
  // 折叠信号管理：每个消息一个信号值，用于通知卡片折叠
  const [foldSignals, setFoldSignals] = useState<Map<string, number>>(new Map())
  const trimSuppressionUntilRef = useRef(0)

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
  const runningToolBootstrapSessionRef = useRef<string | null>(null)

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
  const streamingMessageIdRef = useRef<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // 从 URL 参数获取会话 ID
  const currentSessionId = sessionId

  const {
    terminalStreamEvent,
    startToolStreaming,
    closeToolStream,
    clearAllToolStreams,
    emitTerminalReset,
    clearTerminalStreamEvent,
  } = useToolStreamBridge({
    currentSessionIdRef,
    setMessages,
  })

  const ensureToolStreamingSubscribed = useCallback(
    (seq: number, subSeq: number) => {
      const activeSessionId = currentSessionIdRef.current
      if (!activeSessionId) {
        return
      }
      startToolStreaming(activeSessionId, seq, subSeq, {
        emitTerminalEvents: false,
      })
    },
    [startToolStreaming],
  )

  const {
    interactiveTool,
    interactiveToolRef,
    interactiveToolSnapshotOutput,
    isTerminalInteractiveTool,
    scheduleInteractiveToolConfirmation,
    clearInteractiveToolIfMatched,
    updateInteractiveToolNameIfMatched,
    resetInteractiveTool,
  } = useInteractiveTerminalTool({
    messages,
    currentSessionId,
    startToolStreaming,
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
    onToolRunning: ensureToolStreamingSubscribed,
    closeToolStream,
    clearInteractiveToolIfMatched,
    emitTerminalReset,
  })

  const {
    uploadInteraction,
    selectedUploadFiles,
    uploadSubmitting,
    uploadProgress,
    sshEnvNames,
    handleUploadFileSelection,
    handleCancelUploadInteraction,
    handleConfirmUploadInteraction,
    abortActiveUpload,
    resetUploadState,
  } = useUploadToolInteraction({
    currentSessionId,
    messages,
    setError,
  })

  const { creatingSession, handleStop, handleCreateSession } = useSessionControls({
    currentSessionId,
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
      runningToolBootstrapSessionRef.current = null
      
      // 清理交互式工具状态
      resetInteractiveTool()
      resetUploadState({ clearHandled: true })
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

  // 启动流式请求
  const startStreaming = useCallback(
    (targetSessionId: string, targetSeq: number, contextPath: string, lastEventId: number) => {
      if (abortControllerRef.current) {
        abortControllerRef.current()
      }

      const streamingSessionId = targetSessionId
      clearStreamSectionState()
      clearAllToolStreams()

      abortControllerRef.current = streamMessages(streamingSessionId, contextPath, targetSeq, lastEventId, {
        onCreate: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          handleCreateEvent(targetSeq, event)
        },
        onAppend: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          handleAppendEvent(targetSeq, event)
        },
        onUpdate: (event) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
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
            return newMessages
          })

          streamingMessageIdRef.current = null
          setStreamingSeq(null)
          setLoading(false)
          clearAllToolStreams()
          resetInteractiveTool()
        },
        onError: (err) => {
          if (streamingSessionId !== currentSessionIdRef.current) return
          console.error('流式响应错误:', err)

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
            return newMessages
          })

          streamingMessageIdRef.current = null
          setStreamingSeq(null)
          clearAllToolStreams()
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
    loading,
    isStopping,
    latestSeq: paginationState.latestSeq,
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

  const { handleSend, handleQuickUploadIntent } = useSessionInputActions({
    loading,
    isStopping,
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

      void sendMessage(content)
    }

    window.addEventListener('session:requestSendMessage', handleRequestSendMessage)
    return () => {
      window.removeEventListener('session:requestSendMessage', handleRequestSendMessage)
    }
  }, [currentSessionId, sendMessage])

  // 自动订阅所有运行中工具的 tool-stream，避免仅交互式工具可见实时快照。
  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    if (runningToolBootstrapSessionRef.current === currentSessionId) {
      return
    }

    if (messages.length === 0) {
      return
    }

    for (const message of messages) {
      if (message.role !== 'assistant') {
        continue
      }

      const seq = parseAssistantSeq(message.id)
      if (!seq) {
        continue
      }

      for (const fragment of message.fragments) {
        if (fragment.type !== 'tool') {
          continue
        }
        if (fragment.tool.status !== 'running' || fragment.tool.completed === true) {
          continue
        }
        ensureToolStreamingSubscribed(seq, fragment.subSeq)
      }
    }

    runningToolBootstrapSessionRef.current = currentSessionId
  }, [currentSessionId, ensureToolStreamingSubscribed, messages])

  // 清理流式连接
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current()
      }
    }
  }, [])

  const { enqueueTerminalInput, handleTerminalResize } = useTerminalToolInputActions({
    currentSessionId,
    interactiveToolRef,
    isTerminalInteractiveTool,
    setError,
  })

  const terminalPanelProps = useTerminalPanelProps({
    interactiveTool,
    terminalStreamEvent,
    isTerminalInteractiveTool,
  })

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
        messagesContainerRef={messagesContainerRef}
        messagesEndRef={messagesEndRef}
      />

      {/* 交互式 Terminal UI */}
      <TerminalInteractionPanel
        visible={terminalPanelProps.visible}
        toolName={terminalPanelProps.toolName}
        terminalKey={terminalPanelProps.terminalKey}
        snapshotOutput={interactiveToolSnapshotOutput}
        streamEvent={terminalPanelProps.streamEvent}
        onInput={enqueueTerminalInput}
        onResize={handleTerminalResize}
        onStop={handleStop}
        isStopping={isStopping}
      />

      <UploadToolInteractionPanel
        visible={!!uploadInteraction}
        args={uploadInteraction?.args}
        sshEnvName={uploadInteraction ? sshEnvNames[uploadInteraction.args.envId] : undefined}
        selectedFiles={selectedUploadFiles}
        uploadSubmitting={uploadSubmitting}
        uploadProgress={uploadProgress}
        onSelectFiles={handleUploadFileSelection}
        onConfirm={() => {
          void handleConfirmUploadInteraction()
        }}
        onCancel={() => {
          void handleCancelUploadInteraction()
        }}
      />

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
          disabled={loading || isStopping || !!streamingSeq}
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
          placeholder={isStopping ? '正在停止...' : streamingSeq ? 'AI正在回答...' : '输入消息...'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !streamingSeq && !isStopping) {
              e.preventDefault()
              void handleSend()
            }
          }}
          variant="standard"
          InputProps={{
            disableUnderline: true,
          }}
          disabled={loading || isStopping}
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
          disabled={loading || isStopping}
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
          disabled={isStopping || (streamingSeq ? false : loading)}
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
