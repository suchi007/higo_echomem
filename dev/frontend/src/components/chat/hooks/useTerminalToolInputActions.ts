import { useCallback } from 'react'
import { sendToolInput } from '../../../api'
import { useTerminalInputQueue } from '../../common/hooks/useTerminalInputQueue'

interface InteractiveToolState {
  seq: number
  subSeq: number
  toolName: string
  startTime: number
  isConfirmed: boolean
}

interface UseTerminalToolInputActionsParams {
  currentSessionId?: string
  interactiveToolRef: React.MutableRefObject<InteractiveToolState | null>
  isTerminalInteractiveTool: (toolName?: string) => boolean
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
}

export function useTerminalToolInputActions({
  currentSessionId,
  interactiveToolRef,
  isTerminalInteractiveTool,
  setError,
}: UseTerminalToolInputActionsParams) {
  const handleSendInteractiveInput = useCallback(
    async (input: string) => {
      const tool = interactiveToolRef.current
      if (!tool || !currentSessionId) return

      if (!isTerminalInteractiveTool(tool.toolName)) {
        setError({ message: '当前工具不支持终端输入', detail: tool.toolName || 'unknown' })
        return
      }

      if (!input) return

      try {
        await sendToolInput(currentSessionId, '/', tool.seq, tool.subSeq, input)
      } catch (err) {
        console.error('发送交互式输入失败:', err)
        setError({ message: '发送交互式输入失败', detail: String(err) })
      }
    },
    [currentSessionId, interactiveToolRef, isTerminalInteractiveTool, setError],
  )

  const sendTerminalResize = useCallback(
    (size: { cols: number; rows: number }) => {
      const tool = interactiveToolRef.current
      if (!tool || !currentSessionId || !size || !isTerminalInteractiveTool(tool.toolName)) {
        return
      }

      sendToolInput(currentSessionId, '/', tool.seq, tool.subSeq, {
        op: 'resize',
        cols: size.cols,
        rows: size.rows,
      }).catch((err) => {
        console.error('发送终端尺寸失败:', err)
      })
    },
    [currentSessionId, interactiveToolRef, isTerminalInteractiveTool],
  )

  const { enqueueInput: enqueueTerminalInput, enqueueResize: handleTerminalResize } = useTerminalInputQueue({
    onSendInput: handleSendInteractiveInput,
    onSendResize: sendTerminalResize,
  })

  return {
    enqueueTerminalInput,
    handleTerminalResize,
  }
}
