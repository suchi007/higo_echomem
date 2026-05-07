import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { getLatestMessages, getOrSendMessages } from '../../../api'
import type { DisplayMessage } from '../../../types/message'
import { apiMessageToDisplay, parseMessageFocus } from '../../../types/message'

const LATEST_MESSAGES_WINDOW_SIZE = 10
const LOAD_OLDER_PAGE_SIZE = 10

interface SectionsMapEntry {
  type: 'reasoning' | 'content' | 'tool'
  fragmentIndex: number
}

interface UseSessionHistoryParams {
  currentSessionId?: string
  activeContextPath: string
  currentSessionIdRef: React.MutableRefObject<string | undefined>
  startStreaming: (targetSessionId: string, targetSeq: number, contextPath: string, lastEventId: number) => void
  sectionsMapRef: React.MutableRefObject<Map<number, SectionsMapEntry>>
  streamingMessageIdRef: React.MutableRefObject<string | null>
  messagesContainerRef: React.RefObject<HTMLDivElement | null>
  preserveScrollOnPrependRef: React.MutableRefObject<boolean>
  previousScrollMetricsRef: React.MutableRefObject<{ top: number; height: number } | null>
  isAutoScrollRef: React.MutableRefObject<boolean>
  trimSuppressionUntilRef: React.MutableRefObject<number>
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
  setLoading: React.Dispatch<React.SetStateAction<boolean>>
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
  setIsSwitchingSession: React.Dispatch<React.SetStateAction<boolean>>
  setStreamingSeq: React.Dispatch<React.SetStateAction<number | null>>
}

export interface SessionPaginationState {
  hasMoreOld: boolean
  hasMoreNew: boolean
  oldestSeq: number | null
  newestSeq: number | null
  latestSeq: number
  isLoadingMore: boolean
  foldedCount: number
}

function parseMessageSeq(messageId: string): number | null {
  const match = messageId.match(/^(?:assistant|user)-(\d+)$/)
  if (!match) {
    return null
  }
  const seq = Number(match[1])
  return Number.isFinite(seq) ? seq : null
}

function countUniqueSeq(messages: DisplayMessage[]): number {
  const seqSet = new Set<number>()
  for (const message of messages) {
    const seq = parseMessageSeq(message.id)
    if (seq != null) {
      seqSet.add(seq)
    }
  }
  return seqSet.size
}

function getTrimCapBySeqWindow(messages: DisplayMessage[], seqWindowSize: number): number {
  if (messages.length === 0 || seqWindowSize <= 0) {
    return 0
  }

  const uniqueSeqs = Array.from(
    new Set(
      messages
        .map((message) => parseMessageSeq(message.id))
        .filter((seq): seq is number => seq != null),
    ),
  ).sort((a, b) => a - b)

  if (uniqueSeqs.length <= seqWindowSize) {
    return 0
  }

  const cutoffSeq = uniqueSeqs[uniqueSeqs.length - seqWindowSize - 1]
  const keepStartIndex = messages.findIndex((message) => {
    const seq = parseMessageSeq(message.id)
    return seq != null && seq > cutoffSeq
  })

  return keepStartIndex > 0 ? keepStartIndex : 0
}

function getTopVisibleSeq(container: HTMLDivElement, messageNodes: HTMLElement[]): number | null {
  const containerRect = container.getBoundingClientRect()

  const parseSeqFromNode = (node: HTMLElement): number | null => {
    const messageId = node.dataset.messageId
    if (!messageId) {
      return null
    }
    return parseMessageSeq(messageId)
  }

  for (const node of messageNodes) {
    const rect = node.getBoundingClientRect()
    const isVisible = rect.bottom > containerRect.top && rect.top < containerRect.bottom
    if (!isVisible) {
      continue
    }
    const seq = parseSeqFromNode(node)
    if (seq == null) {
      continue
    }
    return seq
  }

  return null
}

export function useSessionHistory({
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
}: UseSessionHistoryParams) {
  const [paginationState, setPaginationState] = useState<SessionPaginationState>({
    hasMoreOld: false,
    hasMoreNew: false,
    oldestSeq: null,
    newestSeq: null,
    latestSeq: 0,
    isLoadingMore: false,
    foldedCount: 0,
  })
  const lastTrimAtRef = useRef(0)

  const loadHistory = useCallback(async () => {
    if (!currentSessionId) return

    try {
      setLoading(true)
      setError(null)

      const response = await getLatestMessages(currentSessionId, activeContextPath, LATEST_MESSAGES_WINDOW_SIZE)

      const displayMessages: DisplayMessage[] = []
      response.messages.forEach((msg) => {
        const result = apiMessageToDisplay(msg)
        displayMessages.push(...result.messages)
        result.sectionsMap.forEach((value, key) => {
          sectionsMapRef.current.set(key, value)
        })
      })

      flushSync(() => {
        setMessages(displayMessages)
      })

      const lastDisplayMessage = displayMessages[displayMessages.length - 1]
      const shouldPresentFromLastMessage =
        lastDisplayMessage?.role === 'assistant' && Boolean(lastDisplayMessage.focus)

      const latestFocusFromResponse = parseMessageFocus(response.latestFocus?.focus)
      const initialFocus = lastDisplayMessage?.focus || latestFocusFromResponse

      if (initialFocus) {
        window.dispatchEvent(
          new CustomEvent('session:focusLoaded', {
            detail: {
              sessionId: currentSessionId,
              focus: initialFocus,
              present: shouldPresentFromLastMessage,
            },
          }),
        )
      }

      const newOldestSeq = response.messages.length > 0 ? response.messages[0].seq : null
      const newNewestSeq = response.messages.length > 0 ? response.messages[response.messages.length - 1].seq : null
      setPaginationState({
        hasMoreOld: response.hasMore,
        hasMoreNew: false,
        oldestSeq: newOldestSeq,
        newestSeq: newNewestSeq,
        latestSeq: response.latestSeq,
        isLoadingMore: false,
        foldedCount: 0,
      })

      if (response.title && response.title !== '新会话') {
        window.dispatchEvent(
          new CustomEvent('session:titleUpdated', {
            detail: { sessionId: currentSessionId, title: response.title },
          }),
        )
      }

      const lastMessage = response.messages[response.messages.length - 1]
      if (lastMessage && lastMessage.status === 'generating') {
        const assistantMsg = displayMessages.find(
          (m) => m.role === 'assistant' && m.id === `assistant-${lastMessage.seq}`,
        )

        if (assistantMsg) {
          streamingMessageIdRef.current = assistantMsg.id
        }

        setStreamingSeq(lastMessage.seq)
        setLoading(true)
        const lastEventId = lastMessage.sections?.length === 0 ? -1 : lastMessage.lastStreamingChunkIndex
        startStreaming(currentSessionId, lastMessage.seq, lastMessage.contextPath, lastEventId)
      }
    } catch (err) {
      console.error('加载历史消息失败:', err)
      const detail = err instanceof Error ? err.message : String(err)
      setError({ message: '加载历史消息失败', detail })
    } finally {
      if (currentSessionId === currentSessionIdRef.current) {
        setLoading(false)
        setIsSwitchingSession(false)
      }
    }
  }, [
    currentSessionId,
    activeContextPath,
    currentSessionIdRef,
    sectionsMapRef,
    setMessages,
    setLoading,
    setError,
    setIsSwitchingSession,
    setStreamingSeq,
    startStreaming,
    streamingMessageIdRef,
  ])

  const loadOlderMessages = useCallback(async () => {
    const canLoadOlder = paginationState.hasMoreOld || paginationState.foldedCount > 0
    if (!currentSessionId || !paginationState.oldestSeq || paginationState.isLoadingMore || !canLoadOlder) {
      return
    }

    try {
      const container = messagesContainerRef.current
      if (container) {
        previousScrollMetricsRef.current = {
          top: container.scrollTop,
          height: container.scrollHeight,
        }
        preserveScrollOnPrependRef.current = true
      }
      isAutoScrollRef.current = false

      setPaginationState((prev) => ({ ...prev, isLoadingMore: true }))

      const response = await getOrSendMessages(currentSessionId, activeContextPath, {
        beforeSeq: paginationState.oldestSeq,
        limit: LOAD_OLDER_PAGE_SIZE,
      })

      const newDisplayMessages: DisplayMessage[] = []
      response.messages.forEach((msg) => {
        const result = apiMessageToDisplay(msg)
        newDisplayMessages.push(...result.messages)
        result.sectionsMap.forEach((value, key) => {
          sectionsMapRef.current.set(key, value)
        })
      })

      let uniqueOlderSeqCount = 0
      if (newDisplayMessages.length > 0) {
        setMessages((prev) => {
          const incomingById = new Map(newDisplayMessages.map((msg) => [msg.id, msg]))
          const reconciledPrev = prev.map((msg) => incomingById.get(msg.id) ?? msg)

          const existingIds = new Set(prev.map((msg) => msg.id))
          const uniqueOlderMessages = newDisplayMessages.filter((msg) => !existingIds.has(msg.id))
          uniqueOlderSeqCount = countUniqueSeq(uniqueOlderMessages)
          return uniqueOlderMessages.length > 0
            ? [...uniqueOlderMessages, ...reconciledPrev]
            : reconciledPrev
        })
      } else {
        preserveScrollOnPrependRef.current = false
        previousScrollMetricsRef.current = null
      }

      const newOldestSeq = response.messages.length > 0 ? response.messages[0].seq : paginationState.oldestSeq
      setPaginationState((prev) => ({
        ...prev,
        hasMoreOld: response.hasMore,
        oldestSeq: newOldestSeq,
        isLoadingMore: false,
        foldedCount: response.hasMore
          ? Math.max(0, prev.foldedCount - uniqueOlderSeqCount)
          : 0,
      }))
    } catch (err) {
      console.error('加载更多历史消息失败:', err)
      preserveScrollOnPrependRef.current = false
      previousScrollMetricsRef.current = null
      setPaginationState((prev) => ({ ...prev, isLoadingMore: false }))
      setError({ message: '加载更多历史消息失败', detail: String(err) })
    }
  }, [
    currentSessionId,
    activeContextPath,
    isAutoScrollRef,
    messagesContainerRef,
    paginationState.hasMoreOld,
    paginationState.foldedCount,
    paginationState.isLoadingMore,
    paginationState.oldestSeq,
    previousScrollMetricsRef,
    preserveScrollOnPrependRef,
    sectionsMapRef,
    setError,
    setMessages,
  ])

  const autoTrimHistory = useCallback(() => {
    if (!currentSessionId || paginationState.isLoadingMore) {
      return
    }

    const now = Date.now()
    if (now - lastTrimAtRef.current < 320) {
      return
    }

    const container = messagesContainerRef.current
    if (!container) {
      return
    }
    const messageNodes = Array.from(container.querySelectorAll<HTMLElement>('[data-message-item="true"]'))
    if (messageNodes.length === 0) {
      return
    }

    const topVisibleSeq = getTopVisibleSeq(container, messageNodes)
    if (topVisibleSeq == null) {
      return
    }

    const candidateCutoffSeq = topVisibleSeq - LATEST_MESSAGES_WINDOW_SIZE
    if (candidateCutoffSeq <= 0) {
      return
    }

    const alignedCutoffSeq = Math.floor(candidateCutoffSeq / LATEST_MESSAGES_WINDOW_SIZE) * LATEST_MESSAGES_WINDOW_SIZE
    if (alignedCutoffSeq <= 0) {
      return
    }

    const trimByTopVisibleIndex = messageNodes.findIndex((node) => {
      const messageId = node.dataset.messageId
      if (!messageId) {
        return false
      }
      const seq = parseMessageSeq(messageId)
      return seq != null && seq > alignedCutoffSeq
    })

    if (trimByTopVisibleIndex <= 0) {
      return
    }

    const wasAutoFollow = isAutoScrollRef.current
    const previousTop = container.scrollTop
    const previousHeight = container.scrollHeight
    trimSuppressionUntilRef.current = now + 420

    setMessages((prev) => {
      const trimCapBySeqWindow = getTrimCapBySeqWindow(prev, LATEST_MESSAGES_WINDOW_SIZE)
      if (trimCapBySeqWindow <= 0) {
        return prev
      }
      const effectiveTrim = Math.min(trimByTopVisibleIndex, trimCapBySeqWindow)
      if (effectiveTrim <= 0) {
        return prev
      }

      const trimmedMessages = prev.slice(0, effectiveTrim)
      const foldedSeqIncrement = countUniqueSeq(trimmedMessages)
      const next = prev.slice(effectiveTrim)
      const nextOldestSeq = next.length > 0 ? parseMessageSeq(next[0].id) : null

      setPaginationState((state) => ({
        ...state,
        oldestSeq: nextOldestSeq ?? state.oldestSeq,
        foldedCount: state.foldedCount + foldedSeqIncrement,
      }))

      requestAnimationFrame(() => {
        const nextHeight = container.scrollHeight
        const heightDelta = Math.max(0, previousHeight - nextHeight)
        if (wasAutoFollow) {
          container.scrollTop = container.scrollHeight
          return
        }
        container.scrollTop = Math.max(0, previousTop - heightDelta)
      })

      lastTrimAtRef.current = now
      return next
    })
  }, [currentSessionId, isAutoScrollRef, messagesContainerRef, paginationState.isLoadingMore, setMessages, trimSuppressionUntilRef])

  return {
    paginationState,
    setPaginationState,
    loadHistory,
    loadOlderMessages,
    autoTrimHistory,
  }
}
