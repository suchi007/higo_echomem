import { memo, useState } from 'react'
import { Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material'
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown'
import ExpandMore from '@mui/icons-material/ExpandMore'
import ExpandLess from '@mui/icons-material/ExpandLess'
import ContentCopy from '@mui/icons-material/ContentCopy'
import MessageFragments from './MessageFragments'
import type { DisplayMessage } from '../../types/message'

function StreamingLoadingIndicator({ visible }: { visible: boolean }) {
  if (!visible) {
    return null
  }

  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
      <CircularProgress size={16} />
    </Box>
  )
}

const MessageRow = memo(function MessageRow({
  message,
  isLastMessage,
  isLastAssistantMessage,
  foldSignal,
  renderMarkdown,
  onContinueMessage,
  continueDisabled,
}: {
  message: DisplayMessage
  isLastMessage: boolean
  isLastAssistantMessage: boolean
  foldSignal: number
  renderMarkdown: boolean
  onContinueMessage: (prompt: string) => void
  continueDisabled: boolean
}) {
  const [showErrorDetails, setShowErrorDetails] = useState(false)
  const isLostMessage = message.isStreaming && !isLastMessage

  return (
    <Box
      data-message-item="true"
      data-message-id={message.id}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: message.role === 'user' ? 'flex-end' : 'flex-start',
        minWidth: 0,
      }}
    >
      <MessageFragments
        message={message}
        defaultExpanded={message.isStreaming}
        foldSignal={foldSignal}
        renderMarkdown={renderMarkdown}
      />

      {(() => {
        if (!isLastAssistantMessage) {
          return null
        }

        const isLengthStop = message.stopReason === 'length'
        const isErrorStop = message.stopReason === 'error'

        if (!isLengthStop && !isErrorStop) {
          return null
        }

        const continuePrompt = isLengthStop
          ? '你刚才达到长度上限暂停了。请从上一段最后一句继续输出，不要重复已完成内容。'
          : '你刚才因为错误中断了，请基于已有上下文继续，并避免重复已完成内容。先用一句话说明从哪里接续。'

        const label = isLengthStop ? '本次输出达到长度上限，已暂停。' : '生成过程发生中断。'
        const hint = isLengthStop
          ? '这是正常的长度受限暂停，点击继续即可接着生成。'
          : '你可以继续生成，也可以先查看原因。'
        const borderColor = isLengthStop ? 'warning.light' : 'error.light'
        const backgroundColor = isLengthStop ? 'warning.light' : 'error.light'

        return (
          <Box
            sx={{
              mt: 1,
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor,
              backgroundColor,
            }}
          >
            <Typography variant="body2" sx={{ color: 'text.primary', fontWeight: 500 }}>
              {label}
            </Typography>
            <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.25 }}>
              {hint}
            </Typography>

            <Box sx={{ mt: 1, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                size="small"
                variant="contained"
                disabled={continueDisabled}
                onClick={() => {
                  onContinueMessage(continuePrompt)
                }}
              >
                {isLengthStop ? '继续生成' : '恢复生成'}
              </Button>

              {isErrorStop && (
                <Button
                  size="small"
                  variant="text"
                  endIcon={showErrorDetails ? <ExpandLess /> : <ExpandMore />}
                  onClick={() => {
                    setShowErrorDetails((prev) => !prev)
                  }}
                >
                  {showErrorDetails ? '收起详情' : '查看详情'}
                </Button>
              )}
            </Box>

            {isErrorStop && showErrorDetails && (
              <Box
                sx={{
                  mt: 1,
                  p: 1.25,
                  borderRadius: 1,
                  border: '1px dashed',
                  borderColor: 'divider',
                  backgroundColor: 'background.default',
                }}
              >
                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                  错误详情
                </Typography>
                <Typography variant="body2" sx={{ mt: 0.5, color: 'text.primary' }}>
                  可能是网络抖动、服务超时或模型侧异常。上下文已保留，可直接继续。
                </Typography>
                <Typography
                  variant="body2"
                  sx={{
                    mt: 0.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: 'monospace',
                    fontSize: '0.78rem',
                  }}
                >
                  {message.error || '未返回具体错误信息，请重试或查看后端日志。'}
                </Typography>
                <Box sx={{ mt: 1 }}>
                  <Button
                    size="small"
                    startIcon={<ContentCopy fontSize="small" />}
                    onClick={() => {
                      const detail = message.error || '未返回具体错误信息'
                      void navigator.clipboard?.writeText(detail)
                    }}
                  >
                    复制错误信息
                  </Button>
                </Box>
              </Box>
            )}
          </Box>
        )
      })()}

      {isLostMessage && (
        <Typography
          variant="caption"
          sx={{
            color: 'text.disabled',
            fontStyle: 'italic',
            mt: 0.5,
          }}
        >
          丢失消息
        </Typography>
      )}
    </Box>
  )
}, (prev, next) => {
  return prev.message === next.message
    && prev.isLastMessage === next.isLastMessage
    && prev.isLastAssistantMessage === next.isLastAssistantMessage
    && prev.foldSignal === next.foldSignal
    && prev.renderMarkdown === next.renderMarkdown
    && prev.onContinueMessage === next.onContinueMessage
    && prev.continueDisabled === next.continueDisabled
})

interface PaginationStateView {
  hasMoreOld: boolean
  isLoadingMore: boolean
  foldedCount: number
}

interface SessionMessageListProps {
  sessionId?: string
  messages: DisplayMessage[]
  isSwitchingSession: boolean
  paginationState: PaginationStateView
  loadOlderMessages: () => void
  lastAssistantMessageId: string | null
  foldSignals: Map<string, number>
  renderMarkdown: boolean
  showScrollButton: boolean
  onScrollToBottomClick: () => void
  onContinueMessage: (prompt: string) => void
  continueDisabled?: boolean
  messagesContainerRef: React.RefObject<HTMLDivElement | null>
  messagesEndRef: React.RefObject<HTMLDivElement | null>
}

export function SessionMessageList({
  sessionId,
  messages,
  isSwitchingSession,
  paginationState,
  loadOlderMessages,
  lastAssistantMessageId,
  foldSignals,
  renderMarkdown,
  showScrollButton,
  onScrollToBottomClick,
  onContinueMessage,
  continueDisabled = false,
  messagesContainerRef,
  messagesEndRef,
}: SessionMessageListProps) {
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null
  const showStreamingIndicator = Boolean(lastMessage?.isStreaming)

  return (
    <Box
      ref={messagesContainerRef}
      data-chat-scroll-container="true"
      sx={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        overflowAnchor: 'none',
        mb: 2,
        position: 'relative',
      }}
    >
      {isSwitchingSession && (
        <Box
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 10,
            py: 1.5,
            px: 2,
            mb: 2,
            backgroundColor: 'rgba(103, 80, 164, 0.08)',
            borderRadius: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1.5,
            backdropFilter: 'blur(4px)',
          }}
        >
          <CircularProgress size={16} sx={{ color: '#6750A4' }} />
          <Typography
            variant="body2"
            sx={{
              color: '#6750A4',
              fontWeight: 500,
            }}
          >
            加载消息中...
          </Typography>
        </Box>
      )}

      {!isSwitchingSession && (paginationState.hasMoreOld || paginationState.foldedCount > 0) && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2 }}>
          <Button
            size="small"
            onClick={loadOlderMessages}
            disabled={paginationState.isLoadingMore}
            startIcon={paginationState.isLoadingMore ? <CircularProgress size={14} /> : null}
            sx={{
              color: 'text.secondary',
              fontSize: '0.8rem',
            }}
          >
            {paginationState.isLoadingMore
              ? '加载中...'
              : '加载更多历史消息'}
          </Button>
        </Box>
      )}

      <Stack key={sessionId} spacing={2} sx={{ minWidth: 0 }}>
        {messages.map((message, index) => {
          const isLastMessage = index === messages.length - 1
          const isLastAssistantMessage = message.role === 'assistant' && message.id === lastAssistantMessageId

          return (
            <MessageRow
              key={message.id}
              message={message}
              isLastMessage={isLastMessage}
              isLastAssistantMessage={isLastAssistantMessage}
              foldSignal={foldSignals.get(message.id) || 0}
              renderMarkdown={renderMarkdown}
              onContinueMessage={onContinueMessage}
              continueDisabled={continueDisabled}
            />
          )
        })}

        <StreamingLoadingIndicator visible={showStreamingIndicator} />
        <div ref={messagesEndRef} style={{ height: '1px', width: '100%' }} />
      </Stack>

      {showScrollButton && (
        <Box
          sx={{
            position: 'sticky',
            bottom: 16,
            display: 'flex',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <IconButton
            onClick={onScrollToBottomClick}
            size="small"
            sx={{
              pointerEvents: 'auto',
              bgcolor: 'background.paper',
              boxShadow: 2,
              border: '1px solid',
              borderColor: 'divider',
              '&:hover': {
                bgcolor: 'action.hover',
              },
            }}
          >
            <KeyboardArrowDown />
          </IconButton>
        </Box>
      )}
    </Box>
  )
}
