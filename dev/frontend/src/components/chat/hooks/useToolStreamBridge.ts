import { useCallback, useEffect, useRef, useState } from 'react'
import { streamTool, type ToolStreamAppendEvent, type ToolStreamStateEvent, type ToolStreamUpdateEvent } from '../../../api'
import type { DisplayMessage, ToolExecution } from '../../../types/message'

interface UseToolStreamBridgeParams {
  currentSessionIdRef: React.MutableRefObject<string | undefined>
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
}

interface StartToolStreamingOptions {
  emitTerminalEvents?: boolean
}

export function useToolStreamBridge({ currentSessionIdRef, setMessages }: UseToolStreamBridgeParams) {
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
        if (fragment.type !== 'tool' || fragment.tool.status === state) {
          return prev
        }

        const newFragments = [...lastMsg.fragments]
        newFragments[fragmentIndex] = {
          type: 'tool',
          subSeq,
          tool: {
            ...fragment.tool,
            status: state,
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

      const lastEventId = toolStreamEventIndexRef.current.get(key) ?? -1
      const abort = streamTool(targetSessionId, '/', targetSeq, subSeq, lastEventId, {
        onAppend: (event: ToolStreamAppendEvent) => {
          if (targetSessionId !== currentSessionIdRef.current) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (emitTerminalEvents) {
            emitTerminalStreamEvent(targetSeq, subSeq, 'append', event.chunk)
          }
        },
        onUpdate: (event: ToolStreamUpdateEvent) => {
          if (targetSessionId !== currentSessionIdRef.current) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (typeof event.view_snapshot?.content === 'string') {
            updateToolStreamOutputFromSnapshot(targetSeq, subSeq, event.view_snapshot.content)
          }
          if (emitTerminalEvents && typeof event.chunk === 'string') {
            emitTerminalStreamEvent(targetSeq, subSeq, 'replace', event.chunk)
          }
        },
        onState: (event: ToolStreamStateEvent) => {
          if (targetSessionId !== currentSessionIdRef.current) return
          toolStreamEventIndexRef.current.set(key, event.event_index)
          if (typeof event.view_snapshot?.content === 'string') {
            updateToolStreamOutputFromSnapshot(targetSeq, subSeq, event.view_snapshot.content)
            if (emitTerminalEvents) {
              emitTerminalStreamEvent(targetSeq, subSeq, 'replace', event.view_snapshot.content)
            }
          }
          updateToolStateFromToolStream(targetSeq, subSeq, event.state)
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
    [currentSessionIdRef, emitTerminalStreamEvent, updateToolStateFromToolStream, updateToolStreamOutputFromSnapshot],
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
