import { useCallback } from 'react'

interface UseSessionInputActionsParams {
  loading: boolean
  isStopping: boolean
  currentSessionId?: string
  streamingSeq: number | null
  inputRef: React.RefObject<HTMLInputElement | null>
  sendMessage: (content: string) => Promise<boolean>
}

export function useSessionInputActions({
  loading,
  isStopping,
  currentSessionId,
  streamingSeq,
  inputRef,
  sendMessage,
}: UseSessionInputActionsParams) {
  const handleSend = useCallback(async () => {
    const value = inputRef.current?.value?.trim() || ''
    if (!value || loading || !currentSessionId || isStopping) return

    const sent = await sendMessage(value)
    if (sent && inputRef.current) {
      inputRef.current.value = ''
    }
  }, [currentSessionId, inputRef, isStopping, loading, sendMessage])

  const handleQuickUploadIntent = useCallback(async () => {
    if (loading || !currentSessionId || isStopping || !!streamingSeq) return
    await sendMessage('我要上传文件')
  }, [currentSessionId, isStopping, loading, sendMessage, streamingSeq])

  return {
    handleSend,
    handleQuickUploadIntent,
  }
}
