import { useCallback, useRef } from 'react'
import { sendToolInput } from '../../../api'
import { supportsTerminalInput } from '../tooling/interactiveToolCatalog'

interface UseTerminalToolInputActionsParams {
  currentSessionId?: string
  activeContextPath: string
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
}

export function useTerminalToolInputActions({
  currentSessionId,
  activeContextPath,
  setError,
}: UseTerminalToolInputActionsParams) {
  const lastResizeByToolRef = useRef<Map<string, { cols: number; rows: number }>>(new Map())

  const sendTerminalInput = useCallback(
    async (seq: number, subSeq: number, toolName: string, input: string) => {
      if (!currentSessionId || !input) {
        return
      }
      if (!supportsTerminalInput(toolName)) {
        setError({ message: '当前工具不支持终端输入', detail: toolName || 'unknown' })
        return
      }

      try {
        await sendToolInput(currentSessionId, activeContextPath, seq, subSeq, input)
      } catch (err) {
        console.error('发送交互式输入失败:', err)
        setError({ message: '发送交互式输入失败', detail: String(err) })
      }
    },
    [activeContextPath, currentSessionId, setError],
  )

  const sendTerminalResize = useCallback(
    (seq: number, subSeq: number, toolName: string, size: { cols: number; rows: number }) => {
      if (!currentSessionId || !size || !supportsTerminalInput(toolName)) {
        return
      }

      const key = `${seq}:${subSeq}`
      const previousSize = lastResizeByToolRef.current.get(key)
      if (previousSize && previousSize.cols === size.cols && previousSize.rows === size.rows) {
        return
      }
      lastResizeByToolRef.current.set(key, size)

      sendToolInput(currentSessionId, activeContextPath, seq, subSeq, {
        op: 'resize',
        cols: size.cols,
        rows: size.rows,
      }).catch((err) => {
        console.error('发送终端尺寸失败:', err)
      })
    },
    [activeContextPath, currentSessionId],
  )

  return {
    sendTerminalInput,
    sendTerminalResize,
  }
}
