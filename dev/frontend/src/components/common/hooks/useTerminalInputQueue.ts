import { useCallback, useEffect, useRef } from 'react'

interface TerminalSize {
  cols: number
  rows: number
}

interface UseTerminalInputQueueParams {
  onSendInput: (input: string) => Promise<void> | void
  onSendResize: (size: TerminalSize) => Promise<void> | void
  inputWindowMs?: number
  inputMaxWaitMs?: number
  resizeDebounceMs?: number
}

export function useTerminalInputQueue({
  onSendInput,
  onSendResize,
  inputWindowMs = 180,
  inputMaxWaitMs = 800,
  resizeDebounceMs = 80,
}: UseTerminalInputQueueParams) {
  const inputQueueRef = useRef('')
  const inputBatchStartRef = useRef<number | null>(null)
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingResizeRef = useRef<TerminalSize | null>(null)
  const sendChainRef = useRef<Promise<void>>(Promise.resolve())

  const flushInputQueue = useCallback(() => {
    const payload = inputQueueRef.current
    inputQueueRef.current = ''
    inputBatchStartRef.current = null
    if (!payload) {
      return
    }

    sendChainRef.current = sendChainRef.current
      .then(() => onSendInput(payload))
      .catch(() => {
        // Input sender is responsible for error reporting.
      })
  }, [onSendInput])

  const enqueueInput = useCallback(
    (data: string) => {
      if (!data) {
        return
      }

      const now = Date.now()
      if (inputBatchStartRef.current === null) {
        inputBatchStartRef.current = now
      }

      inputQueueRef.current += data

      const hasControlOrEnter = /[\r\n\u0003\u0004]/.test(data)
      const elapsed = now - inputBatchStartRef.current

      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current)
        flushTimerRef.current = null
      }

      if (hasControlOrEnter || elapsed >= inputMaxWaitMs) {
        flushInputQueue()
        return
      }

      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null
        flushInputQueue()
      }, inputWindowMs)
    },
    [flushInputQueue, inputMaxWaitMs, inputWindowMs],
  )

  const flushResize = useCallback(() => {
    const size = pendingResizeRef.current
    pendingResizeRef.current = null
    if (!size) {
      return
    }

    Promise.resolve(onSendResize(size)).catch(() => {
      // Resize sender is responsible for error reporting.
    })
  }, [onSendResize])

  const enqueueResize = useCallback(
    (size: TerminalSize) => {
      pendingResizeRef.current = size

      if (resizeTimerRef.current) {
        clearTimeout(resizeTimerRef.current)
      }

      resizeTimerRef.current = setTimeout(() => {
        resizeTimerRef.current = null
        flushResize()
      }, resizeDebounceMs)
    },
    [flushResize, resizeDebounceMs],
  )

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current)
        flushTimerRef.current = null
      }
      if (resizeTimerRef.current) {
        clearTimeout(resizeTimerRef.current)
        resizeTimerRef.current = null
      }
      if (inputQueueRef.current) {
        flushInputQueue()
      }
      if (pendingResizeRef.current) {
        flushResize()
      }
    }
  }, [flushInputQueue, flushResize])

  return {
    enqueueInput,
    enqueueResize,
    flushInputQueue,
  }
}
