import { useCallback, useEffect, useRef, useState } from 'react'
import {
  streamTool,
  type ToolStreamAppendEvent,
  type ToolStreamInvokeEvent,
  type ToolStreamStateEvent,
  type ToolStreamUpdateEvent,
} from '../../../api'
import type { DisplayMessage, ToolExecution } from '../../../types/message'

const TOOL_STATE_RANK: Record<ToolExecution['status'], number> = {
  wait: 0,
  running: 1,
  completed: 2,
  error: 2,
}

function resolveMonotonicToolState(
  current: ToolExecution['status'],
  incoming: ToolExecution['status'],
): ToolExecution['status'] {
  return TOOL_STATE_RANK[incoming] >= TOOL_STATE_RANK[current] ? incoming : current
}

interface UseToolStreamBridgeParams {
  currentSessionIdRef: React.MutableRefObject<string | undefined>
  activeContextPathRef: React.MutableRefObject<string>
  messagesRef: React.MutableRefObject<DisplayMessage[]>
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
  onInvokeToolCall?: (event: {
    sessionId: string
    seq: number
    subSeq: number
    callId: string
    toolName: string
    args: unknown
    meta?: Record<string, unknown>
  }) => void
}

interface StartToolStreamingOptions {
  emitTerminalEvents?: boolean
}

export function useToolStreamBridge({ currentSessionIdRef, activeContextPathRef, messagesRef, setMessages, onInvokeToolCall }: UseToolStreamBridgeParams) {
  const [terminalStreamEvent, setTerminalStreamEvent] = useState<{
    id: number
    seq: number
    subSeq: number
    mode: 'append' | 'replace' | 'reset'
    chunk?: string
  } | null>(null)

  const toolStreamAbortersRef = useRef<Map<string, () => void>>(new Map())
  const toolStreamModeRef = useRef<Map<string, { emitTerminalEvents: boolean }>>(new Map())
  const toolStreamEventIndexRef = useRef<Map<string, number>>(new Map())
  const terminalEventIdRef = useRef(0)

  const updateToolStreamOutputFromSnapshot = useCallback(
    (targetSeq: number, subSeq: number, snapshotContent: string) => {
      setMessages((prev) => {
        const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
        if (targetMsgIndex === -1) {
          return prev
        }

        const lastMsg = prev[targetMsgIndex]
        const fragmentIndex = lastMsg.fragments.findIndex(
          (fragment) => fragment.type === 'tool' && fragment.subSeq === subSeq,
        )
        if (fragmentIndex === -1) {
          return prev
        }

        const fragment = lastMsg.fragments[fragmentIndex]
        if (fragment.type !== 'tool') {
          return prev
        }

        const trimmedOutput = snapshotContent.length > 64 * 1024 ? snapshotContent.slice(-64 * 1024) : snapshotContent

        const newFragments = [...lastMsg.fragments]
        newFragments[fragmentIndex] = {
          type: 'tool',
          subSeq,
          tool: {
            ...fragment.tool,
            streamOutput: trimmedOutput,
          },
        }

        const nextMessages = [...prev]
        nextMessages[targetMsgIndex] = {
          ...lastMsg,
          fragments: newFragments,
        }
        return nextMessages
      })
    },
    [setMessages],
  )

  const emitTerminalStreamEvent = useCallback(
    (targetSeq: number, subSeq: number, mode: 'replace' | 'append', chunk: string) => {
      setTerminalStreamEvent((prev) => {
        const eventId = terminalEventIdRef.current + 1
        terminalEventIdRef.current = eventId
        // Append events are incremental terminal output. Even identical chunks (e.g. "a", "a")
        // must be delivered in order, otherwise repeated user input appears lost in UI.
        if (mode === 'replace' && prev && prev.seq === targetSeq && prev.subSeq === subSeq && prev.mode === mode && prev.chunk === chunk) {
          return prev
        }
        return {
          id: eventId,
          seq: targetSeq,
          subSeq,
          mode,
          chunk,
        }
      })
    },
    [],
  )

  const updateToolStateFromToolStream = useCallback(
    (targetSeq: number, subSeq: number, state: ToolExecution['status']) => {
      setMessages((prev) => {
        const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
        if (targetMsgIndex === -1) {
          return prev
        }

        const lastMsg = prev[targetMsgIndex]
        const fragmentIndex = lastMsg.fragments.findIndex(
          (fragment) => fragment.type === 'tool' && fragment.subSeq === subSeq,
        )
        if (fragmentIndex === -1) {
          return prev
        }

        const fragment = lastMsg.fragments[fragmentIndex]
        if (fragment.type !== 'tool') {
          return prev
        }

        const nextState = resolveMonotonicToolState(fragment.tool.status, state)
        if (fragment.tool.status === nextState) {
          return prev
        }

        const newFragments = [...lastMsg.fragments]
        newFragments[fragmentIndex] = {
          type: 'tool',
          subSeq,
          tool: {
            ...fragment.tool,
            status: nextState,
          },
        }

        const nextMessages = [...prev]
        nextMessages[targetMsgIndex] = {
          ...lastMsg,
          fragments: newFragments,
        }
        return nextMessages
      })
    },
    [setMessages],
  )

  const closeToolStream = useCallback((targetSeq: number, subSeq: number) => {
    const key = `${targetSeq}:${subSeq}`
    const abort = toolStreamAbortersRef.current.get(key)
    if (abort) {
      abort()
      toolStreamAbortersRef.current.delete(key)
      toolStreamModeRef.current.delete(key)
    }
  }, [])

  const clearAllToolStreams = useCallback(() => {
    toolStreamAbortersRef.current.forEach((abort) => abort())
    toolStreamAbortersRef.current.clear()
    toolStreamModeRef.current.clear()
    toolStreamEventIndexRef.current.clear()
  }, [])

  const emitTerminalReset = useCallback((targetSeq: number, subSeq: number) => {
    setTerminalStreamEvent((prev) => {
      const eventId = terminalEventIdRef.current + 1
      terminalEventIdRef.current = eventId
      if (prev && prev.seq === targetSeq && prev.subSeq === subSeq && prev.mode === 'reset') {
        return prev
      }
      return {
        id: eventId,
        seq: targetSeq,
        subSeq,
        mode: 'reset',
      }
    })
  }, [])

  const clearTerminalStreamEvent = useCallback(() => {
    setTerminalStreamEvent(null)
  }, [])

  const startToolStreaming = useCallback(
    (targetSessionId: string, targetSeq: number, subSeq: number, options?: StartToolStreamingOptions) => {
      const key = `${targetSeq}:${subSeq}`
      const targetContextPath = activeContextPathRef.current
      const emitTerminalEvents = options?.emitTerminalEvents === true
      if (toolStreamAbortersRef.current.has(key)) {
        const currentMode = toolStreamModeRef.current.get(key)
        // Upgrade an existing lightweight subscription when terminal events become necessary.
        if (emitTerminalEvents && currentMode?.emitTerminalEvents === false) {
          const abortExisting = toolStreamAbortersRef.current.get(key)
          abortExisting?.()
          toolStreamAbortersRef.current.delete(key)
          toolStreamModeRef.current.delete(key)
          // Reset replay cursor on upgrade so interactive terminal can replay
          // already-consumed output (e.g. sudo password prompt without newline).
          toolStreamEventIndexRef.current.delete(key)
        } else {
          return
        }
      }

      if (toolStreamAbortersRef.current.has(key)) {
        return
      }

      const isCurrentToolStreamTarget = (): boolean => {
        if (targetSessionId !== currentSessionIdRef.current) {
          return false
        }
        if (targetContextPath !== activeContextPathRef.current) {
          return false
        }

        const targetMessage = messagesRef.current.find((m) => m.id === `assistant-${targetSeq}`)
        if (!targetMessage) {
          return false
        }

        return targetMessage.fragments.some((fragment) => fragment.type === 'tool' && fragment.subSeq === subSeq)
      }

      if (!isCurrentToolStreamTarget()) {
        return
      }

      const lastEventId = toolStreamEventIndexRef.current.get(key) ?? -1
      const abort = streamTool(targetSessionId, activeContextPathRef.current, targetSeq, subSeq, lastEventId, {
        shouldContinue: isCurrentToolStreamTarget,
        onAppend: (event: ToolStreamAppendEvent) => {
          if (!isCurrentToolStreamTarget()) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (emitTerminalEvents) {
            emitTerminalStreamEvent(targetSeq, subSeq, 'append', event.chunk)
          }
        },
        onUpdate: (event: ToolStreamUpdateEvent) => {
          if (!isCurrentToolStreamTarget()) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (typeof event.view_snapshot?.content === 'string') {
            updateToolStreamOutputFromSnapshot(targetSeq, subSeq, event.view_snapshot.content)
          }
          if (emitTerminalEvents && typeof event.chunk === 'string') {
            emitTerminalStreamEvent(targetSeq, subSeq, 'replace', event.chunk)
          }
        },
        onState: (event: ToolStreamStateEvent) => {
          if (!isCurrentToolStreamTarget()) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (typeof event.view_snapshot?.content === 'string') {
            updateToolStreamOutputFromSnapshot(targetSeq, subSeq, event.view_snapshot.content)
            if (emitTerminalEvents) {
              emitTerminalStreamEvent(targetSeq, subSeq, 'replace', event.view_snapshot.content)
            }
          }
          updateToolStateFromToolStream(targetSeq, subSeq, event.state)
        },
        onInvoke: (event: ToolStreamInvokeEvent) => {
          if (!isCurrentToolStreamTarget()) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          onInvokeToolCall?.({
            sessionId: targetSessionId,
            seq: targetSeq,
            subSeq,
            callId: event.call_id,
            toolName: event.tool_name,
            args: event.args,
            meta: event.meta,
          })
        },
        onDone: () => {
          toolStreamAbortersRef.current.delete(key)
          toolStreamModeRef.current.delete(key)
        },
        onError: () => {
          toolStreamAbortersRef.current.delete(key)
          toolStreamModeRef.current.delete(key)
        },
      })

      toolStreamAbortersRef.current.set(key, abort)
      toolStreamModeRef.current.set(key, { emitTerminalEvents })
    },
    [
      activeContextPathRef,
      currentSessionIdRef,
      emitTerminalStreamEvent,
      messagesRef,
      onInvokeToolCall,
      updateToolStateFromToolStream,
      updateToolStreamOutputFromSnapshot,
    ],
  )

  useEffect(() => {
    return () => {
      clearAllToolStreams()
    }
  }, [clearAllToolStreams])

  return {
    terminalStreamEvent,
    startToolStreaming,
    closeToolStream,
    clearAllToolStreams,
    emitTerminalReset,
    clearTerminalStreamEvent,
  }
}
