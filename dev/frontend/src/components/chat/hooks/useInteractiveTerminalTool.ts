import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DisplayMessage, ToolExecution } from '../../../types/message'

const INTERACTIVE_TOOL_CONFIRM_MS = 3000

const isTerminalInteractiveTool = (toolName?: string): boolean => toolName === 'ssh_execute'

function parseAssistantSeq(messageId: string): number | null {
  if (!messageId.startsWith('assistant-')) {
    return null
  }
  const seq = Number(messageId.replace('assistant-', ''))
  return Number.isFinite(seq) ? seq : null
}

interface UseInteractiveTerminalToolParams {
  messages: DisplayMessage[]
  currentSessionId?: string
  startToolStreaming: (
    targetSessionId: string,
    targetSeq: number,
    subSeq: number,
    options?: { emitTerminalEvents?: boolean },
  ) => void
  clearTerminalStreamEvent: () => void
}

export function useInteractiveTerminalTool({
  messages,
  currentSessionId,
  startToolStreaming,
  clearTerminalStreamEvent,
}: UseInteractiveTerminalToolParams) {
  const [interactiveTool, setInteractiveTool] = useState<{
    seq: number
    subSeq: number
    toolName: string
    startTime: number
    isConfirmed: boolean
  } | null>(null)

  const interactiveToolRef = useRef(interactiveTool)
  const interactiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const messagesRef = useRef(messages)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const isInteractiveToolStillRunning = useCallback((seq: number, subSeq: number, toolName: string): boolean => {
    if (!isTerminalInteractiveTool(toolName)) {
      return false
    }

    const targetMessage = messagesRef.current.find((message) => message.id === `assistant-${seq}`)
    if (!targetMessage || targetMessage.isStreaming !== true) {
      return false
    }

    const fragment = targetMessage.fragments.find(
      (item) => item.type === 'tool' && item.subSeq === subSeq,
    )

    if (!fragment || fragment.type !== 'tool') {
      return false
    }

    return fragment.tool.status === 'running' && fragment.tool.completed !== true
  }, [])

  useEffect(() => {
    interactiveToolRef.current = interactiveTool
  }, [interactiveTool])

  const resetInteractiveTool = useCallback(() => {
    if (interactiveTimerRef.current) {
      clearTimeout(interactiveTimerRef.current)
      interactiveTimerRef.current = null
    }
    setInteractiveTool(null)
  }, [])

  const clearInteractiveToolIfMatched = useCallback((seq: number, subSeq: number) => {
    if (interactiveTimerRef.current) {
      clearTimeout(interactiveTimerRef.current)
      interactiveTimerRef.current = null
    }

    setInteractiveTool((prev) => {
      if (prev && prev.seq === seq && prev.subSeq === subSeq) {
        return null
      }
      return prev
    })
  }, [])

  const updateInteractiveToolNameIfMatched = useCallback((seq: number, subSeq: number, toolName?: string) => {
    if (!toolName || !isTerminalInteractiveTool(toolName)) {
      return
    }

    setInteractiveTool((prev) => {
      if (prev && prev.seq === seq && prev.subSeq === subSeq) {
        return { ...prev, toolName }
      }
      return prev
    })
  }, [])

  const scheduleInteractiveToolConfirmation = useCallback(
    (seq: number, subSeq: number, toolName: string) => {
      if (!isInteractiveToolStillRunning(seq, subSeq, toolName)) {
        return
      }

      const current = interactiveToolRef.current
      if (current && current.seq === seq && current.subSeq === subSeq && current.toolName === toolName) {
        return
      }

      if (interactiveTimerRef.current) {
        clearTimeout(interactiveTimerRef.current)
        interactiveTimerRef.current = null
      }

      setInteractiveTool({
        seq,
        subSeq,
        toolName,
        startTime: Date.now(),
        isConfirmed: false,
      })
      clearTerminalStreamEvent()

      interactiveTimerRef.current = setTimeout(() => {
        interactiveTimerRef.current = null
        setInteractiveTool((prev) => {
          if (!prev || prev.seq !== seq || prev.subSeq !== subSeq) {
            return prev
          }
          if (!isInteractiveToolStillRunning(seq, subSeq, toolName)) {
            return null
          }
          return { ...prev, isConfirmed: true }
        })
      }, INTERACTIVE_TOOL_CONFIRM_MS)
    },
    [clearTerminalStreamEvent, isInteractiveToolStillRunning],
  )

  const interactiveToolSnapshotOutput = useMemo(() => {
    if (!interactiveTool) {
      return ''
    }

    const targetMsg = messages.find((m) => m.id === `assistant-${interactiveTool.seq}`)
    if (!targetMsg) {
      return ''
    }

    const fragment = targetMsg.fragments.find(
      (f): f is { type: 'tool'; subSeq: number; tool: ToolExecution } =>
        f.type === 'tool' && f.subSeq === interactiveTool.subSeq,
    )
    return fragment?.tool.streamOutput || ''
  }, [messages, interactiveTool])

  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    const candidate = (() => {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i]
        if (message.role !== 'assistant') {
          continue
        }

        if (message.isStreaming !== true) {
          continue
        }

        const seq = parseAssistantSeq(message.id)
        if (!seq) {
          continue
        }

        for (let j = message.fragments.length - 1; j >= 0; j -= 1) {
          const fragment = message.fragments[j]
          if (fragment.type !== 'tool') {
            continue
          }

          if (!isTerminalInteractiveTool(fragment.tool.name)) {
            continue
          }

          if (fragment.tool.status !== 'running' || fragment.tool.completed === true) {
            continue
          }

          return {
            seq,
            subSeq: fragment.subSeq,
            toolName: fragment.tool.name,
          }
        }
      }

      return null
    })()

    if (!candidate) {
      setInteractiveTool((prev) => {
        if (!prev || !isTerminalInteractiveTool(prev.toolName)) {
          return prev
        }
        return null
      })
      return
    }

    scheduleInteractiveToolConfirmation(candidate.seq, candidate.subSeq, candidate.toolName)
  }, [currentSessionId, messages, scheduleInteractiveToolConfirmation])

  useEffect(() => {
    if (!interactiveTool?.isConfirmed || !currentSessionId) {
      return
    }

    if (!isTerminalInteractiveTool(interactiveTool.toolName)) {
      return
    }

    startToolStreaming(currentSessionId, interactiveTool.seq, interactiveTool.subSeq, {
      emitTerminalEvents: true,
    })
  }, [currentSessionId, interactiveTool, startToolStreaming])

  useEffect(() => {
    return () => {
      if (interactiveTimerRef.current) {
        clearTimeout(interactiveTimerRef.current)
      }
    }
  }, [])

  return {
    interactiveTool,
    interactiveToolRef,
    interactiveToolSnapshotOutput,
    isTerminalInteractiveTool,
    scheduleInteractiveToolConfirmation,
    clearInteractiveToolIfMatched,
    updateInteractiveToolNameIfMatched,
    resetInteractiveTool,
  }
}
