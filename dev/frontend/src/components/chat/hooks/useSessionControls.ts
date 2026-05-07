import { useCallback, useState } from 'react'
import { createSession, stopStreaming } from '../../../api'
import { ApiError } from '../../../api/client'
import type { DisplayMessage } from '../../../types/message'

interface UseSessionControlsParams {
  currentSessionId?: string
  activeContextPath: string
  streamingSeq: number | null
  isStopping: boolean
  abortControllerRef: React.MutableRefObject<(() => void) | null>
  abortActiveUpload: () => void
  clearAllToolStreams: () => void
  navigateToSession: (sessionId: string) => void
  resetInteractiveTool: () => void
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
  setStreamingSeq: React.Dispatch<React.SetStateAction<number | null>>
  setLoading: React.Dispatch<React.SetStateAction<boolean>>
  setIsStopping: React.Dispatch<React.SetStateAction<boolean>>
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
  onBeforeStopSeq?: (seq: number) => void
}

export function useSessionControls({
  currentSessionId,
  activeContextPath,
  streamingSeq,
  isStopping,
  abortControllerRef,
  abortActiveUpload,
  clearAllToolStreams,
  navigateToSession,
  resetInteractiveTool,
  setMessages,
  setStreamingSeq,
  setLoading,
  setIsStopping,
  setError,
  onBeforeStopSeq,
}: UseSessionControlsParams) {
  const [creatingSession, setCreatingSession] = useState(false)

  const handleStop = useCallback(async () => {
    if (!streamingSeq || !currentSessionId || isStopping) return

    onBeforeStopSeq?.(streamingSeq)

    abortActiveUpload()
    setIsStopping(true)

    if (abortControllerRef.current) {
      abortControllerRef.current()
      abortControllerRef.current = null
    }

    setStreamingSeq(null)
    setLoading(false)
    clearAllToolStreams()
    resetInteractiveTool()
    setMessages((prev) => {
      const newMessages = [...prev]
      const lastAssistantIndex = [...newMessages]
        .map((message, index) => ({ message, index }))
        .reverse()
        .find(({ message }) => message.role === 'assistant')?.index

      if (lastAssistantIndex === undefined) {
        return newMessages
      }

      newMessages[lastAssistantIndex] = {
        ...newMessages[lastAssistantIndex],
        fragments: newMessages[lastAssistantIndex].fragments.map((fragment) => {
          if (fragment.type !== 'tool') {
            return fragment
          }

          if (fragment.tool.status !== 'running' || fragment.tool.completed === true) {
            return fragment
          }

          return {
            ...fragment,
            tool: {
              ...fragment.tool,
              status: 'error',
              error: fragment.tool.error || 'Tool execution stopped by user',
              completed: true,
            },
          }
        }),
        isStreaming: false,
        stopReason: 'stop',
      }

      return newMessages
    })

    try {
      await stopStreaming(currentSessionId, activeContextPath, streamingSeq)
    } catch (err) {
      console.warn('停止流式 API 调用失败:', err)
    } finally {
      setIsStopping(false)
    }
  }, [
    abortActiveUpload,
    abortControllerRef,
    clearAllToolStreams,
    currentSessionId,
    activeContextPath,
    isStopping,
    resetInteractiveTool,
    setIsStopping,
    setLoading,
    setMessages,
    setStreamingSeq,
    streamingSeq,
    onBeforeStopSeq,
  ])

  const handleCreateSession = useCallback(async () => {
    try {
      setCreatingSession(true)
      setError(null)
      const newSession = await createSession({ title: '新会话' })
      window.dispatchEvent(
        new CustomEvent('session:created', {
          detail: { session: newSession },
        }),
      )
      navigateToSession(newSession.id)
    } catch (err) {
      console.error('创建会话失败:', err)
      if (err instanceof ApiError) {
        const isSessionLimitReached = /会话.*(上限|最大)|最多.*会话|maximum\s*sessions?/i.test(err.message)
        if (isSessionLimitReached) {
          setError({ message: '会话数量达到最大值' })
          return
        }
        setError({
          message: '创建会话失败',
          detail: err.message,
        })
      } else {
        const detail = err instanceof Error ? err.message : String(err)
        setError({ message: '创建会话失败', detail })
      }
    } finally {
      setCreatingSession(false)
    }
  }, [navigateToSession, setError])

  return {
    creatingSession,
    handleStop,
    handleCreateSession,
  }
}
