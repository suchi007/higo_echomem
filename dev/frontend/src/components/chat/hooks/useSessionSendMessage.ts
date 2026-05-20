import { useCallback, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { collectClientContext, getOrSendMessages } from '../../../api'
import { ApiError } from '../../../api/client'
import type { DisplayMessage } from '../../../types/message'
import { sectionsToFragments } from '../../../types/message'
import type { SessionPaginationState } from './useSessionHistory'

interface UseSessionSendMessageParams {
  currentSessionId?: string
  activeContextPath: string
  loading: boolean
  isStopping: boolean
  latestSeq: number
  isAutoScrollRef: React.MutableRefObject<boolean>
  scrollToBottomAuto: () => void
  sectionsMapRef: React.MutableRefObject<Map<number, { type: 'reasoning' | 'content' | 'tool'; fragmentIndex: number }>>
  streamingMessageIdRef: React.MutableRefObject<string | null>
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
  setLoading: React.Dispatch<React.SetStateAction<boolean>>
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
  setPaginationState: React.Dispatch<React.SetStateAction<SessionPaginationState>>
  setStreamingSeq: React.Dispatch<React.SetStateAction<number | null>>
  startStreaming: (targetSessionId: string, targetSeq: number, contextPath: string, lastEventId: number) => void
  loadHistory: () => Promise<void>
}

interface SendMessageOptions {
  currentConnectedObjectId?: string
}

export function useSessionSendMessage({
  currentSessionId,
  activeContextPath,
  loading,
  isStopping,
  latestSeq,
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
}: UseSessionSendMessageParams) {
  const latestStateRef = useRef({
    currentSessionId,
    activeContextPath,
    loading,
    isStopping,
    latestSeq,
  })

  useEffect(() => {
    latestStateRef.current = {
      currentSessionId,
      activeContextPath,
      loading,
      isStopping,
      latestSeq,
    }
  }, [currentSessionId, activeContextPath, loading, isStopping, latestSeq])

  const sendMessage = useCallback(
    async (content: string, options?: SendMessageOptions): Promise<boolean> => {
      const {
        currentSessionId: activeSessionId,
        activeContextPath: activeContextPathInView,
        loading: activeLoading,
        isStopping: activeStopping,
        latestSeq: activeLatestSeq,
      } = latestStateRef.current

      if (!content.trim() || activeLoading || !activeSessionId || activeStopping) return false

      setLoading(true)
      setError(null)

      const userMessage: DisplayMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        timestamp: Date.now(),
        fragments: [{ type: 'content', subSeq: 0, content }],
      }

      const assistantId = `assistant-${Date.now()}`
      const assistantPlaceholder: DisplayMessage = {
        id: assistantId,
        role: 'assistant',
        timestamp: Date.now(),
        isStreaming: true,
        fragments: [],
      }

      streamingMessageIdRef.current = assistantId
      isAutoScrollRef.current = true
      flushSync(() => {
        setMessages((prev) => [...prev, userMessage, assistantPlaceholder])
      })
      scrollToBottomAuto()

      const rollbackOptimisticMessages = () => {
        streamingMessageIdRef.current = null
        setStreamingSeq(null)
        setMessages((prev) => prev.filter((msg) => msg.id !== userMessage.id && msg.id !== assistantId))
      }

      try {
        const clientContext = await collectClientContext()
        let response
        let effectiveAfterSeq = activeLatestSeq

        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            response = await getOrSendMessages(activeSessionId, activeContextPathInView, {
              content,
              afterSeq: effectiveAfterSeq,
              clientContext,
              ...(options?.currentConnectedObjectId
                ? { currentConnectedObjectId: options.currentConnectedObjectId }
                : {}),
            })
            break
          } catch (err) {
            const apiErr = err instanceof ApiError ? err : undefined
            const outdated = apiErr?.data?.error === 'CONTEXT_SEQ_OUTDATED' || apiErr?.data?.error === 'SEQ_OUTDATED'
            const serverContextLatest = typeof apiErr?.data?.latestContextSeq === 'number'
              ? apiErr.data.latestContextSeq
              : undefined
            const serverLatest = typeof apiErr?.data?.latestSeq === 'number'
              ? apiErr.data.latestSeq
              : undefined
            const resolvedLatest = serverContextLatest ?? serverLatest

            if (
              outdated
              && typeof resolvedLatest === 'number'
              && attempt === 0
            ) {
              // Transparent retry: use server authoritative seq once, no user-visible error.
              effectiveAfterSeq = resolvedLatest
              setPaginationState((prev) => ({ ...prev, latestSeq: resolvedLatest }))
              continue
            }
            throw err
          }
        }

        if (!response) {
          throw new Error('发送消息失败：自动重试后未获得响应')
        }

        setPaginationState((prev) => ({ ...prev, latestSeq: response.latestSeq }))

        if (response.title && response.title !== '新会话') {
          window.dispatchEvent(
            new CustomEvent('session:titleUpdated', {
              detail: { sessionId: activeSessionId, title: response.title },
            }),
          )
        }

        const lastMessage = response.messages[response.messages.length - 1]
        if (!lastMessage) {
          rollbackOptimisticMessages()
          setLoading(false)
          return false
        }

        const actualSeq = lastMessage.seq
        const actualAssistantId = `assistant-${actualSeq}`
        const actualUserId = `user-${actualSeq}`
        streamingMessageIdRef.current = actualAssistantId

        if (lastMessage.status === 'generating') {
          flushSync(() => {
            setMessages((prev) => {
              const newMessages = [...prev]
              const userMsgIndex = newMessages.length - 2
              if (userMsgIndex >= 0 && newMessages[userMsgIndex]?.role === 'user') {
                newMessages[userMsgIndex] = {
                  ...newMessages[userMsgIndex],
                  id: actualUserId,
                }
              }
              const assistantIndex = newMessages.length - 1
              if (assistantIndex >= 0 && newMessages[assistantIndex]?.role === 'assistant') {
                newMessages[assistantIndex] = {
                  ...newMessages[assistantIndex],
                  id: actualAssistantId,
                }
              }
              return newMessages
            })
          })

          setStreamingSeq(lastMessage.seq)
          const lastEventId = lastMessage.sections?.length === 0 ? -1 : lastMessage.lastStreamingChunkIndex
          startStreaming(activeSessionId, lastMessage.seq, lastMessage.contextPath, lastEventId)
          return true
        } else {
          flushSync(() => {
            setMessages((prev) => {
              const newMessages = [...prev]
              const userMsgIndex = newMessages.length - 2
              if (userMsgIndex >= 0 && newMessages[userMsgIndex]?.role === 'user') {
                newMessages[userMsgIndex] = {
                  ...newMessages[userMsgIndex],
                  id: actualUserId,
                }
              }
              const assistantIndex = newMessages.length - 1
              if (assistantIndex >= 0 && newMessages[assistantIndex]?.role === 'assistant') {
                const convertResult = sectionsToFragments(lastMessage.sections)
                convertResult.sectionsMap.forEach((value, key) => {
                  sectionsMapRef.current.set(key, value)
                })
                newMessages[assistantIndex] = {
                  ...newMessages[assistantIndex],
                  id: actualAssistantId,
                  fragments: convertResult.fragments,
                  isStreaming: false,
                  sections: lastMessage.sections,
                }
              }
              return newMessages
            })
          })
          setLoading(false)
          return true
        }
      } catch (err) {
        console.error('发送消息失败:', err)
        rollbackOptimisticMessages()

        if (err instanceof ApiError) {
          if (err.data?.error === 'SEQ_OUTDATED' || err.data?.error === 'CONTEXT_SEQ_OUTDATED') {
            const serverLatestSeq = typeof err.data?.latestContextSeq === 'number'
              ? err.data.latestContextSeq
              : err.data?.latestSeq
            setError({ message: `消息序号已过期，服务器最新 seq: ${serverLatestSeq}，正在同步...` })

            if (serverLatestSeq !== undefined) {
              setPaginationState((prev) => ({ ...prev, latestSeq: serverLatestSeq }))
            }

            await loadHistory()
            setError({ message: '已同步，请重新发送消息' })
          } else if (err.data?.error === 'CONTEXT_BUSY') {
            setError({ message: '上下文正忙，请稍后再试', detail: err.data?.message })
          } else {
            setError({ message: '发送消息失败', detail: err.message })
          }
        } else {
          const detail = err instanceof Error ? err.message : String(err)
          setError({ message: '发送消息失败', detail })
        }

        setLoading(false)
        return false
      }
    },
    [
      isAutoScrollRef,
      loadHistory,
      scrollToBottomAuto,
      sectionsMapRef,
      setError,
      setLoading,
      setMessages,
      setPaginationState,
      setStreamingSeq,
      startStreaming,
      streamingMessageIdRef,
    ],
  )

  return { sendMessage }
}
