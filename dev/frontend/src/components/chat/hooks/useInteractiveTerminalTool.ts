import { useCallback, useEffect, useRef, useState } from 'react'
import type { DisplayMessage, ToolExecution } from '../../../types/message'
import { isTerminalInteractiveTool } from '../tooling/interactiveToolCatalog'

const INTERACTIVE_TOOL_CONFIRM_MS = 3000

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

export interface InteractiveTerminalToolState {
  seq: number
  subSeq: number
  toolName: string
  startTime: number
  isConfirmed: boolean
}

const buildToolKey = (seq: number, subSeq: number): string => `${seq}:${subSeq}`

export function useInteractiveTerminalTool({
  messages,
  currentSessionId,
  startToolStreaming,
  clearTerminalStreamEvent,
}: UseInteractiveTerminalToolParams) {
  const [interactiveTools, setInteractiveTools] = useState<InteractiveTerminalToolState[]>([])

  const interactiveToolsRef = useRef<InteractiveTerminalToolState[]>(interactiveTools)
  const interactiveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const startedStreamKeysRef = useRef<Set<string>>(new Set())
  const messagesRef = useRef(messages)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const isInteractiveToolStillRunning = useCallback((seq: number, subSeq: number, toolName: string): boolean => {
    if (!isTerminalInteractiveTool(toolName)) {
      return false
    }

    const targetMessage = messagesRef.current.find((message) => message.id === `assistant-${seq}`)
    if (!targetMessage) {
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
    interactiveToolsRef.current = interactiveTools
  }, [interactiveTools])

  const resetInteractiveTool = useCallback(() => {
    interactiveTimersRef.current.forEach((timer) => {
      clearTimeout(timer)
    })
    interactiveTimersRef.current.clear()
    startedStreamKeysRef.current.clear()
    setInteractiveTools([])
  }, [])

  const clearInteractiveToolIfMatched = useCallback((seq: number, subSeq: number) => {
    const key = buildToolKey(seq, subSeq)
    const timer = interactiveTimersRef.current.get(key)
    if (timer) {
      clearTimeout(timer)
      interactiveTimersRef.current.delete(key)
    }
    startedStreamKeysRef.current.delete(key)

    setInteractiveTools((prev) => prev.filter((item) => item.seq !== seq || item.subSeq !== subSeq))
  }, [])

  const updateInteractiveToolNameIfMatched = useCallback((seq: number, subSeq: number, toolName?: string) => {
    if (!toolName || !isTerminalInteractiveTool(toolName)) {
      return
    }

    setInteractiveTools((prev) => prev.map((item) => {
      if (item.seq === seq && item.subSeq === subSeq) {
        return { ...item, toolName }
      }
      return item
    }))
  }, [])

  const scheduleInteractiveToolConfirmation = useCallback(
    (seq: number, subSeq: number, toolName: string) => {
      if (!isInteractiveToolStillRunning(seq, subSeq, toolName)) {
        return
      }

      const key = buildToolKey(seq, subSeq)
      const existing = interactiveToolsRef.current.find((item) => item.seq === seq && item.subSeq === subSeq)
      if (!existing) {
        setInteractiveTools((prev) => ([
          ...prev,
          {
            seq,
            subSeq,
            toolName,
            startTime: Date.now(),
            isConfirmed: false,
          },
        ]))
        clearTerminalStreamEvent()
      }

      if (interactiveTimersRef.current.has(key)) {
        return
      }

      const timer = setTimeout(() => {
        interactiveTimersRef.current.delete(key)
        setInteractiveTools((prev) => prev.flatMap((item) => {
          if (item.seq !== seq || item.subSeq !== subSeq) {
            return [item]
          }
          if (!isInteractiveToolStillRunning(seq, subSeq, toolName)) {
            return []
          }
          return [{ ...item, isConfirmed: true }]
        }))
      }, INTERACTIVE_TOOL_CONFIRM_MS)

      interactiveTimersRef.current.set(key, timer)
    },
    [clearTerminalStreamEvent, isInteractiveToolStillRunning],
  )

  const getInteractiveToolSnapshotOutput = useCallback((seq: number, subSeq: number): string => {
    const targetMsg = messages.find((m) => m.id === `assistant-${seq}`)
    if (!targetMsg) {
      return ''
    }

    const fragment = targetMsg.fragments.find(
      (f): f is { type: 'tool'; subSeq: number; tool: ToolExecution } =>
        f.type === 'tool' && f.subSeq === subSeq,
    )
    return fragment?.tool.streamOutput || ''
  }, [messages])

  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    const candidates = (() => {
      const found: Array<{ seq: number; subSeq: number; toolName: string }> = []
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i]
        if (message.role !== 'assistant') {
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

          found.push({
            seq,
            subSeq: fragment.subSeq,
            toolName: fragment.tool.name,
          })
        }
      }

      return found
    })()

    candidates.forEach((candidate) => {
      scheduleInteractiveToolConfirmation(candidate.seq, candidate.subSeq, candidate.toolName)
    })

    const validKeys = new Set(candidates.map((item) => buildToolKey(item.seq, item.subSeq)))
    setInteractiveTools((prev) => prev.filter((item) => validKeys.has(buildToolKey(item.seq, item.subSeq))))

    interactiveTimersRef.current.forEach((timer, key) => {
      if (!validKeys.has(key)) {
        clearTimeout(timer)
        interactiveTimersRef.current.delete(key)
        startedStreamKeysRef.current.delete(key)
      }
    })
  }, [currentSessionId, messages, scheduleInteractiveToolConfirmation])

  useEffect(() => {
    if (!currentSessionId) {
      return
    }

    const activeKeys = new Set<string>()
    for (const tool of interactiveTools) {
      const key = buildToolKey(tool.seq, tool.subSeq)
      activeKeys.add(key)
      if (!tool.isConfirmed) {
        continue
      }
      if (!isTerminalInteractiveTool(tool.toolName)) {
        continue
      }
      if (startedStreamKeysRef.current.has(key)) {
        continue
      }

      startToolStreaming(currentSessionId, tool.seq, tool.subSeq, {
        emitTerminalEvents: true,
      })
      startedStreamKeysRef.current.add(key)
    }

    startedStreamKeysRef.current.forEach((key) => {
      if (!activeKeys.has(key)) {
        startedStreamKeysRef.current.delete(key)
      }
    })
  }, [currentSessionId, interactiveTools, isTerminalInteractiveTool, startToolStreaming])

  useEffect(() => {
    return () => {
      interactiveTimersRef.current.forEach((timer) => clearTimeout(timer))
      interactiveTimersRef.current.clear()
      startedStreamKeysRef.current.clear()
    }
  }, [])

  return {
    interactiveTools,
    getInteractiveToolSnapshotOutput,
    isTerminalInteractiveTool,
    scheduleInteractiveToolConfirmation,
    clearInteractiveToolIfMatched,
    updateInteractiveToolNameIfMatched,
    resetInteractiveTool,
  }
}
