import { useMemo } from 'react'

interface InteractiveToolState {
  seq: number
  subSeq: number
  toolName: string
  startTime: number
  isConfirmed: boolean
}

interface TerminalStreamEventState {
  id: number
  seq: number
  subSeq: number
  mode: 'append' | 'replace' | 'reset'
  chunk?: string
}

export function useTerminalPanelProps({
  interactiveTool,
  terminalStreamEvent,
  isTerminalInteractiveTool,
}: {
  interactiveTool: InteractiveToolState | null
  terminalStreamEvent: TerminalStreamEventState | null
  isTerminalInteractiveTool: (toolName?: string) => boolean
}) {
  return useMemo(() => {
    const visible = !!interactiveTool?.isConfirmed && isTerminalInteractiveTool(interactiveTool?.toolName)
    const terminalKey = interactiveTool ? `${interactiveTool.seq}:${interactiveTool.subSeq}` : 'inactive-terminal'

    const streamEvent =
      interactiveTool &&
      terminalStreamEvent &&
      terminalStreamEvent.seq === interactiveTool.seq &&
      terminalStreamEvent.subSeq === interactiveTool.subSeq
        ? {
            id: terminalStreamEvent.id,
            mode: terminalStreamEvent.mode,
            chunk: terminalStreamEvent.chunk,
          }
        : undefined

    return {
      visible,
      terminalKey,
      toolName: interactiveTool?.toolName,
      streamEvent,
    }
  }, [interactiveTool, isTerminalInteractiveTool, terminalStreamEvent])
}
