import { useCallback, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import type { AppendEvent, CreateEvent, UpdateEvent } from '../../../api'
import type { DisplayMessage, MessageFocus, MessageFragment, ToolExecution } from '../../../types/message'
import { coerceMessageFocus, getMessageFocusKey, getToolPurpose } from '../../../types/message'

function maybeParseToolArgs(rawArgs?: string, forceParse = false): object | undefined {
  if (!rawArgs) {
    return undefined
  }

  const trimmed = rawArgs.trim()
  if (!trimmed) {
    return undefined
  }

  if (!forceParse) {
    const tail = trimmed[trimmed.length - 1]
    if (tail !== '}' && tail !== ']') {
      return undefined
    }
  }

  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}

interface SectionMapEntry {
  type: 'reasoning' | 'content' | 'tool'
  fragmentIndex: number
}

interface UseSessionStreamSectionsParams {
  currentSessionIdRef: React.MutableRefObject<string | undefined>
  setMessages: React.Dispatch<React.SetStateAction<DisplayMessage[]>>
  setFoldSignals: React.Dispatch<React.SetStateAction<Map<string, number>>>
  sectionsMapRef: React.MutableRefObject<Map<number, SectionMapEntry>>
  pendingAppendRef: React.MutableRefObject<Map<number, { toolargs?: string }>>
  toolNameBySubSeqRef: React.MutableRefObject<Map<number, string>>
  isTerminalInteractiveTool: (toolName?: string) => boolean
  scheduleInteractiveToolConfirmation: (seq: number, subSeq: number, toolName: string) => void
  updateInteractiveToolNameIfMatched: (seq: number, subSeq: number, toolName?: string) => void
  shouldIgnoreToolRunning?: (seq: number, subSeq: number) => boolean
  onToolRunning?: (seq: number, subSeq: number) => void
  closeToolStream: (seq: number, subSeq: number) => void
  clearInteractiveToolIfMatched: (seq: number, subSeq: number) => void
  emitTerminalReset: (seq: number, subSeq: number) => void
}

function resolveFocusFromTool(tool: ToolExecution): MessageFocus | undefined {
  if (tool.name !== 'focus_update') {
    return undefined
  }

  const focusFromResult = coerceMessageFocus((tool.result as { focus?: unknown } | undefined)?.focus)
  if (focusFromResult) {
    return focusFromResult
  }

  return coerceMessageFocus(tool.parameters)
}

function emitFocusDetected(sessionId: string | undefined, focus: MessageFocus) {
  if (!sessionId) {
    return
  }

  window.dispatchEvent(
    new CustomEvent('session:focusDetected', {
      detail: {
        sessionId,
        focus,
      },
    }),
  )
}

interface QueuedAppendEvent {
  targetSeq: number
  event: AppendEvent
}

function canShowPurposeTitle(input: {
  purpose?: string
  argsReady?: boolean
  parameters?: object
  completed?: boolean
  status?: 'wait' | 'running' | 'completed' | 'error'
}): boolean {
  return Boolean(input.purpose)
}

export function useSessionStreamSections({
  currentSessionIdRef,
  setMessages,
  setFoldSignals,
  sectionsMapRef,
  pendingAppendRef,
  toolNameBySubSeqRef,
  isTerminalInteractiveTool,
  scheduleInteractiveToolConfirmation,
  updateInteractiveToolNameIfMatched,
  shouldIgnoreToolRunning,
  onToolRunning,
  closeToolStream,
  clearInteractiveToolIfMatched,
  emitTerminalReset,
}: UseSessionStreamSectionsParams) {
  const appendQueueRef = useRef<QueuedAppendEvent[]>([])
  const appendRafRef = useRef<number | null>(null)

  const clearStreamSectionState = useCallback(() => {
    sectionsMapRef.current.clear()
    pendingAppendRef.current.clear()
    toolNameBySubSeqRef.current.clear()
  }, [pendingAppendRef, sectionsMapRef, toolNameBySubSeqRef])

  const applySingleAppendEvent = useCallback(
    (prev: DisplayMessage[], targetSeq: number, event: AppendEvent): DisplayMessage[] => {
      const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
      if (targetMsgIndex === -1) {
        return prev
      }

      const lastMsg = prev[targetMsgIndex]
      let sectionInfo = sectionsMapRef.current.get(event.subSeq)
      let fragmentIndex: number

      if (!sectionInfo) {
        fragmentIndex = lastMsg.fragments.findIndex((f) => f.subSeq === event.subSeq)
        if (fragmentIndex === -1) {
          if (event.toolargs !== undefined) {
            const existing = pendingAppendRef.current.get(event.subSeq) || {}
            pendingAppendRef.current.set(event.subSeq, {
              toolargs: (existing.toolargs || '') + (event.toolargs || ''),
            })
          }
          return prev
        }
        const fragment = lastMsg.fragments[fragmentIndex]
        sectionsMapRef.current.set(event.subSeq, {
          type: fragment.type,
          fragmentIndex,
        })
        sectionInfo = sectionsMapRef.current.get(event.subSeq)!
      } else {
        fragmentIndex = sectionInfo.fragmentIndex
      }

      const fragment = lastMsg.fragments[fragmentIndex]
      if (!fragment) return prev

      let newFragment: MessageFragment | null = null

      if (fragment.type === 'reasoning' && event.reasoning !== undefined) {
        newFragment = {
          ...fragment,
          content: fragment.content + event.reasoning,
        }
      } else if (fragment.type === 'content' && event.content !== undefined) {
        newFragment = {
          ...fragment,
          content: fragment.content + event.content,
        }
      } else if (fragment.type === 'tool' && event.toolargs !== undefined) {
        const currentStreamingArgs = fragment.tool.streamingArgs || ''
        const newStreamingArgs = currentStreamingArgs + event.toolargs

        const parameters = fragment.tool.parameters
        const purpose = getToolPurpose(parameters, newStreamingArgs) || fragment.tool.purpose
        const purposeReady = canShowPurposeTitle({
          purpose,
          argsReady: fragment.tool.argsReady,
          parameters,
          completed: fragment.tool.completed,
          status: fragment.tool.status,
        })
        newFragment = {
          type: 'tool',
          subSeq: fragment.subSeq,
          tool: {
            ...fragment.tool,
            purpose,
            purposeReady,
            parameters,
            streamingArgs: newStreamingArgs,
          },
        }
      }

      if (!newFragment) return prev

      const newFragments = [...lastMsg.fragments]
      newFragments[fragmentIndex] = newFragment

      const newMessages = [...prev]
      newMessages[targetMsgIndex] = {
        ...lastMsg,
        fragments: newFragments,
      }

      return newMessages
    },
    [pendingAppendRef, sectionsMapRef],
  )

  const flushQueuedAppendEvents = useCallback(() => {
    appendRafRef.current = null
    const queued = appendQueueRef.current
    if (queued.length === 0) {
      return
    }

    appendQueueRef.current = []
    setMessages((prev) => {
      let next = prev
      for (const queuedEvent of queued) {
        next = applySingleAppendEvent(next, queuedEvent.targetSeq, queuedEvent.event)
      }
      return next
    })
  }, [applySingleAppendEvent, setMessages])

  const handleCreateEvent = useCallback(
    (targetSeq: number, event: CreateEvent) => {
      if (
        event.type === 'tool'
        && event.tool_execution_state === 'running'
        && shouldIgnoreToolRunning?.(targetSeq, event.subSeq)
      ) {
        return
      }

      let detectedFocus: MessageFocus | undefined

      flushSync(() => {
        setMessages((prev) => {
          const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
          if (targetMsgIndex === -1) {
            return prev
          }

          const lastMsg = prev[targetMsgIndex]
          const fragmentIndex = lastMsg.fragments.length
          let newFragment: MessageFragment | null = null

          if (event.type === 'reasoning') {
            newFragment = {
              type: 'reasoning',
              subSeq: event.subSeq,
              content: event.reasoning || '',
              completed: event.completed,
            }
            sectionsMapRef.current.set(event.subSeq, { type: 'reasoning', fragmentIndex })
          } else if (event.type === 'tool') {
            const shouldParseOnCreate = Boolean(
              event.argsReady ||
              event.completed ||
              event.tool_execution_state === 'completed' ||
              event.tool_execution_state === 'error',
            )
            let parameters = shouldParseOnCreate ? maybeParseToolArgs(event.toolargs, true) : undefined
            const initialPurpose = getToolPurpose(parameters, event.toolargs || undefined)
            const initialStatus =
              event.tool_execution_state === 'completed'
                ? 'completed'
                : event.tool_execution_state === 'error'
                  ? 'error'
                  : event.tool_execution_state === 'running'
                    ? 'running'
                    : 'wait'
            const initialPurposeReady = canShowPurposeTitle({
              purpose: initialPurpose,
              argsReady: event.argsReady,
              parameters,
              completed: event.completed,
              status: initialStatus,
            })
            const tool: ToolExecution = {
              subSeq: event.subSeq,
              name: event.toolname || '',
              purpose: initialPurpose,
              purposeReady: initialPurposeReady,
              status: initialStatus,
              parameters,
              streamingArgs: event.toolargs || undefined,
              argsReady: event.argsReady,
              streamOutput: '',
              completed: event.completed,
              timestamp: Date.now(),
            }

            if (event.toolname) {
              toolNameBySubSeqRef.current.set(event.subSeq, event.toolname)
            }

            const pending = pendingAppendRef.current.get(event.subSeq)
            // Keep create semantics aligned with update semantics:
            // create consumes only event.toolargs payload and never concatenates
            // any queued append chunks to avoid accidental duplicate prefixes.
            if (pending) {
              pendingAppendRef.current.delete(event.subSeq)
            }

            newFragment = { type: 'tool', subSeq: event.subSeq, tool }
            sectionsMapRef.current.set(event.subSeq, { type: 'tool', fragmentIndex })

            if (tool.status === 'running' && tool.completed !== true) {
              onToolRunning?.(targetSeq, event.subSeq)
            }

            updateInteractiveToolNameIfMatched(targetSeq, event.subSeq, event.toolname)
          } else if (event.type === 'content') {
            newFragment = {
              type: 'content',
              subSeq: event.subSeq,
              content: event.content || '',
              completed: event.completed,
            }
            sectionsMapRef.current.set(event.subSeq, { type: 'content', fragmentIndex })

            if (targetSeq > 1) {
              setFoldSignals((prevSignals) => {
                const next = new Map(prevSignals)
                const prevMsgId = `assistant-${targetSeq - 1}`
                const prevSignal = next.get(prevMsgId) || 0
                next.set(prevMsgId, prevSignal + 1)
                return next
              })
            }
          }

          if (!newFragment) return prev

          const nextFocus = newFragment.type === 'tool' ? resolveFocusFromTool(newFragment.tool) : undefined
          const focusChanged = getMessageFocusKey(nextFocus) !== getMessageFocusKey(lastMsg.focus)

          const newMessages = [...prev]
          newMessages[targetMsgIndex] = {
            ...lastMsg,
            fragments: [...lastMsg.fragments, newFragment],
            focus: nextFocus && focusChanged ? nextFocus : lastMsg.focus,
            isStreaming: true,
          }

          const shouldEmitOnCompletion =
            event.tool_execution_state === 'completed' && newFragment.type === 'tool' && newFragment.tool.name === 'focus_update'

          if (nextFocus && (focusChanged || shouldEmitOnCompletion)) {
            detectedFocus = nextFocus
          }

          return newMessages
        })
      })

      if (detectedFocus) {
        emitFocusDetected(currentSessionIdRef.current, detectedFocus)
      }
    },
    [
      currentSessionIdRef,
      pendingAppendRef,
      sectionsMapRef,
      setFoldSignals,
      setMessages,
      toolNameBySubSeqRef,
      updateInteractiveToolNameIfMatched,
      shouldIgnoreToolRunning,
    ],
  )

  const handleAppendEvent = useCallback(
    (targetSeq: number, event: AppendEvent) => {
      appendQueueRef.current.push({ targetSeq, event })
      if (appendRafRef.current === null) {
        if (typeof globalThis.requestAnimationFrame === 'function') {
          appendRafRef.current = globalThis.requestAnimationFrame(flushQueuedAppendEvents)
        } else {
          flushQueuedAppendEvents()
        }
      }
    },
    [flushQueuedAppendEvents],
  )

  useEffect(() => {
    return () => {
      if (appendRafRef.current !== null) {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(appendRafRef.current)
        }
      }
      appendRafRef.current = null
      appendQueueRef.current = []
    }
  }, [])

  const handleUpdateEvent = useCallback(
    (targetSeq: number, event: UpdateEvent) => {
      if (event.tool_execution_state === 'running' && shouldIgnoreToolRunning?.(targetSeq, event.subSeq)) {
        return
      }

      if (event.tool_execution_state === 'running') {
        const toolName = toolNameBySubSeqRef.current.get(event.subSeq)
        if (isTerminalInteractiveTool(toolName)) {
          scheduleInteractiveToolConfirmation(targetSeq, event.subSeq, toolName || '')
        }
      } else if (event.tool_execution_state === 'completed' || event.tool_execution_state === 'error') {
        closeToolStream(targetSeq, event.subSeq)
        clearInteractiveToolIfMatched(targetSeq, event.subSeq)
        emitTerminalReset(targetSeq, event.subSeq)
      }

      let detectedFocus: MessageFocus | undefined

      flushSync(() => {
        setMessages((prev) => {
          const targetMsgIndex = prev.findIndex((m) => m.id === `assistant-${targetSeq}`)
          if (targetMsgIndex === -1) {
            return prev
          }

          const lastMsg = prev[targetMsgIndex]
          let sectionInfo = sectionsMapRef.current.get(event.subSeq)
          let fragmentIndex: number

          if (!sectionInfo) {
            fragmentIndex = lastMsg.fragments.findIndex((f) => f.subSeq === event.subSeq)
            if (fragmentIndex === -1) return prev
            const fragment = lastMsg.fragments[fragmentIndex]
            sectionsMapRef.current.set(event.subSeq, {
              type: fragment.type,
              fragmentIndex,
            })
            sectionInfo = sectionsMapRef.current.get(event.subSeq)!
          } else {
            fragmentIndex = sectionInfo.fragmentIndex
          }

          const fragment = lastMsg.fragments[fragmentIndex]
          if (!fragment) return prev

          let newFragment: MessageFragment | null = null

          if ((fragment.type === 'reasoning' || fragment.type === 'content') && event.completed !== undefined) {
            newFragment = { ...fragment, completed: event.completed }
          } else if (fragment.type === 'tool') {
            const updatedTool = { ...fragment.tool }

            if (event.toolargs !== undefined) {
              updatedTool.streamingArgs = event.toolargs
            }

            if (event.tool_execution_state) {
              updatedTool.status =
                event.tool_execution_state === 'completed'
                  ? 'completed'
                  : event.tool_execution_state === 'error'
                    ? 'error'
                    : event.tool_execution_state === 'running'
                      ? 'running'
                      : 'wait'
            }

            if (event.error) {
              updatedTool.error = event.error
            }

            if (event.completed !== undefined) {
              updatedTool.completed = event.completed
            }

            if (event.argsReady !== undefined) {
              updatedTool.argsReady = event.argsReady
            }

            const shouldParseNow =
              !updatedTool.parameters &&
              Boolean(
                updatedTool.argsReady ||
                updatedTool.completed ||
                updatedTool.status === 'completed' ||
                updatedTool.status === 'error',
              )

            if (shouldParseNow) {
              updatedTool.parameters = maybeParseToolArgs(updatedTool.streamingArgs, true)
            }

            updatedTool.purpose = getToolPurpose(updatedTool.parameters, updatedTool.streamingArgs) || updatedTool.purpose
            updatedTool.purposeReady = canShowPurposeTitle({
              purpose: updatedTool.purpose,
              argsReady: updatedTool.argsReady,
              parameters: updatedTool.parameters,
              completed: updatedTool.completed,
              status: updatedTool.status,
            })

            if (event.toolrsp) {
              try {
                updatedTool.result = JSON.parse(event.toolrsp)
                if (updatedTool.status !== 'error') {
                  updatedTool.status = 'completed'
                }
              } catch {
                // Keep previous state when tool result JSON is malformed.
              }
            }

            newFragment = { type: 'tool', subSeq: fragment.subSeq, tool: updatedTool }
          }

          if (!newFragment) return prev

          const newFragments = [...lastMsg.fragments]
          newFragments[fragmentIndex] = newFragment

          const nextFocus = newFragment.type === 'tool' ? resolveFocusFromTool(newFragment.tool) : undefined
          const focusChanged = getMessageFocusKey(nextFocus) !== getMessageFocusKey(lastMsg.focus)

          const newMessages = [...prev]
          newMessages[targetMsgIndex] = {
            ...lastMsg,
            fragments: newFragments,
            focus: nextFocus && focusChanged ? nextFocus : lastMsg.focus,
          }

          if (nextFocus && focusChanged) {
            detectedFocus = nextFocus
          }

          return newMessages
        })
      })

      if (detectedFocus) {
        emitFocusDetected(currentSessionIdRef.current, detectedFocus)
      }
    },
    [
      currentSessionIdRef,
      clearInteractiveToolIfMatched,
      closeToolStream,
      emitTerminalReset,
      isTerminalInteractiveTool,
      onToolRunning,
      scheduleInteractiveToolConfirmation,
      sectionsMapRef,
      setMessages,
      shouldIgnoreToolRunning,
      toolNameBySubSeqRef,
    ],
  )

  return {
    clearStreamSectionState,
    handleCreateEvent,
    handleAppendEvent,
    handleUpdateEvent,
  }
}
