import { useCallback, useEffect, useRef, useState } from 'react'
import { getSSHEnvironment, sendToolInput, stopStreaming, uploadSSHEnvironmentFiles } from '../../../api'
import type { DisplayMessage, ToolExecution } from '../../../types/message'

export interface UploadToolArgs {
  envId: string
  path: string
  overwrite: boolean
  accept: string
  maxFiles: number
}

interface UploadInteractionState {
  key: string
  seq: number
  subSeq: number
  args: UploadToolArgs
}

interface UploadProgressState {
  loaded: number
  total?: number
  percent?: number
}

interface UseUploadToolInteractionParams {
  currentSessionId?: string
  messages: DisplayMessage[]
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
}

const isUploadInteractiveTool = (toolName?: string): boolean => toolName === 'ssh_upload_request'

function parseAssistantSeq(messageId: string): number | null {
  if (!messageId.startsWith('assistant-')) {
    return null
  }
  const seq = Number(messageId.replace('assistant-', ''))
  return Number.isFinite(seq) ? seq : null
}

function parseUploadToolArgs(parameters: object | undefined): UploadToolArgs | null {
  if (!parameters || typeof parameters !== 'object') {
    return null
  }

  const payload = parameters as Record<string, unknown>
  if (typeof payload.envId !== 'string' || !payload.envId.trim()) {
    return null
  }
  if (typeof payload.path !== 'string' || !payload.path.trim()) {
    return null
  }

  return {
    envId: payload.envId.trim(),
    path: payload.path.trim(),
    overwrite: payload.overwrite === true,
    accept: typeof payload.accept === 'string' && payload.accept.trim() ? payload.accept : '*/*',
    maxFiles:
      typeof payload.maxFiles === 'number' && Number.isFinite(payload.maxFiles) && payload.maxFiles > 0
        ? Math.floor(payload.maxFiles)
        : 20,
  }
}

export function useUploadToolInteraction({ currentSessionId, messages, setError }: UseUploadToolInteractionParams) {
  const [uploadInteraction, setUploadInteraction] = useState<UploadInteractionState | null>(null)
  const [selectedUploadFiles, setSelectedUploadFiles] = useState<File[]>([])
  const [uploadSubmitting, setUploadSubmitting] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null)
  const [sshEnvNames, setSshEnvNames] = useState<Record<string, string>>({})

  const uploadAbortControllerRef = useRef<AbortController | null>(null)
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null)
  const handledUploadToolsRef = useRef<Set<string>>(new Set())

  const abortActiveUpload = useCallback(() => {
    uploadXhrRef.current?.abort()
    uploadAbortControllerRef.current?.abort()
    uploadXhrRef.current = null
    uploadAbortControllerRef.current = null
    setUploadSubmitting(false)
    setUploadProgress(null)
  }, [])

  const resetUploadState = useCallback((options?: { clearHandled?: boolean }) => {
    abortActiveUpload()
    setUploadInteraction(null)
    setSelectedUploadFiles([])
    setUploadProgress(null)
    setUploadSubmitting(false)
    if (options?.clearHandled) {
      handledUploadToolsRef.current.clear()
    }
  }, [abortActiveUpload])

  useEffect(() => {
    return () => {
      abortActiveUpload()
    }
  }, [abortActiveUpload])

  useEffect(() => {
    if (!uploadInteraction) {
      return
    }

    const envId = uploadInteraction.args.envId
    if (sshEnvNames[envId]) {
      return
    }

    let cancelled = false
    getSSHEnvironment(envId)
      .then((env) => {
        if (cancelled) {
          return
        }
        setSshEnvNames((prev) => ({
          ...prev,
          [envId]: env.name,
        }))
      })
      .catch(() => {
        if (cancelled) {
          return
        }
        setSshEnvNames((prev) => ({
          ...prev,
          [envId]: '未知环境',
        }))
      })

    return () => {
      cancelled = true
    }
  }, [uploadInteraction, sshEnvNames])

  useEffect(() => {
    const nextInteraction = (() => {
      let latestTool:
        | {
            key: string
            seq: number
            subSeq: number
            tool: ToolExecution
          }
        | null = null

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

          latestTool = {
            key: `${seq}:${fragment.subSeq}`,
            seq,
            subSeq: fragment.subSeq,
            tool: fragment.tool,
          }
          break
        }

        if (latestTool) {
          break
        }
      }

      if (!latestTool) {
        return null
      }

      if (!isUploadInteractiveTool(latestTool.tool.name)) {
        return null
      }

      if (!latestTool.tool.argsReady) {
        return null
      }

      if (latestTool.tool.completed) {
        return null
      }

      if (latestTool.tool.status !== 'wait' && latestTool.tool.status !== 'running') {
        return null
      }

      if (handledUploadToolsRef.current.has(latestTool.key)) {
        return null
      }

      const args = parseUploadToolArgs(latestTool.tool.parameters)
      if (!args) {
        return null
      }

      return {
        key: latestTool.key,
        seq: latestTool.seq,
        subSeq: latestTool.subSeq,
        args,
      }
    })()

    setUploadInteraction((prev) => {
      if (!nextInteraction) {
        if (uploadSubmitting) {
          return prev
        }
        return null
      }

      if (
        prev &&
        prev.key === nextInteraction.key &&
        prev.args.envId === nextInteraction.args.envId &&
        prev.args.path === nextInteraction.args.path &&
        prev.args.overwrite === nextInteraction.args.overwrite &&
        prev.args.accept === nextInteraction.args.accept &&
        prev.args.maxFiles === nextInteraction.args.maxFiles
      ) {
        return prev
      }

      setSelectedUploadFiles([])
      return nextInteraction
    })
  }, [messages, uploadSubmitting])

  const handleUploadFileSelection = useCallback((files: File[]) => {
    if (!uploadInteraction) {
      setSelectedUploadFiles(files)
      return
    }

    if (files.length > uploadInteraction.args.maxFiles) {
      setError({
        message: `最多允许选择 ${uploadInteraction.args.maxFiles} 个文件`,
      })
      setSelectedUploadFiles(files.slice(0, uploadInteraction.args.maxFiles))
      return
    }

    setSelectedUploadFiles(files)
    setUploadProgress(null)
  }, [uploadInteraction, setError])

  const handleCancelUploadInteraction = useCallback(async () => {
    if (!currentSessionId || !uploadInteraction) {
      return
    }

    abortActiveUpload()

    try {
      await stopStreaming(currentSessionId, '/', uploadInteraction.seq)

      handledUploadToolsRef.current.add(uploadInteraction.key)
      setUploadInteraction(null)
      setSelectedUploadFiles([])
      setUploadProgress(null)
      setUploadSubmitting(false)
    } catch (err) {
      console.error('取消上传失败:', err)
      setError({ message: '取消上传失败', detail: String(err) })
    }
  }, [abortActiveUpload, currentSessionId, setError, uploadInteraction])

  const handleConfirmUploadInteraction = useCallback(async () => {
    if (!currentSessionId || !uploadInteraction || uploadSubmitting) {
      return
    }

    if (selectedUploadFiles.length === 0) {
      setError({ message: '请先选择至少一个文件' })
      return
    }

    if (selectedUploadFiles.length > uploadInteraction.args.maxFiles) {
      setError({ message: `最多允许上传 ${uploadInteraction.args.maxFiles} 个文件` })
      return
    }

    setUploadSubmitting(true)
    setUploadProgress({ loaded: 0, percent: 0 })
    setError(null)
    const abortController = new AbortController()
    uploadAbortControllerRef.current = abortController

    try {
      const uploadResponse = await uploadSSHEnvironmentFiles(
        uploadInteraction.args.envId,
        {
          path: uploadInteraction.args.path,
          overwrite: uploadInteraction.args.overwrite,
          files: selectedUploadFiles,
        },
        {
          signal: abortController.signal,
          onXhrCreated: (xhr) => {
            uploadXhrRef.current = xhr
          },
          onProgress: (progress) => {
            setUploadProgress(progress)
          },
        },
      )

      const status =
        uploadResponse.summary.failed === 0
          ? 'success'
          : uploadResponse.summary.succeeded > 0
            ? 'partial'
            : 'failed'

      await sendToolInput(currentSessionId, '/', uploadInteraction.seq, uploadInteraction.subSeq, {
        status,
        envId: uploadResponse.envId,
        path: uploadResponse.path,
        summary: {
          total: uploadResponse.summary.total,
          succeeded: uploadResponse.summary.succeeded,
          failed: uploadResponse.summary.failed,
        },
        files: uploadResponse.files.map((item) => ({
          name: item.name,
          path: item.path,
          size: item.size,
          status: item.status,
          error: item.error,
        })),
        message: 'uploaded',
      })

      handledUploadToolsRef.current.add(uploadInteraction.key)
      setUploadInteraction(null)
      setSelectedUploadFiles([])
      setUploadProgress(null)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      console.error('上传文件失败:', err)
      setError({ message: '上传文件失败', detail: String(err) })
    } finally {
      uploadXhrRef.current = null
      uploadAbortControllerRef.current = null
      setUploadSubmitting(false)
    }
  }, [currentSessionId, selectedUploadFiles, setError, uploadInteraction, uploadSubmitting])

  return {
    uploadInteraction,
    selectedUploadFiles,
    uploadSubmitting,
    uploadProgress,
    sshEnvNames,
    handleUploadFileSelection,
    handleCancelUploadInteraction,
    handleConfirmUploadInteraction,
    abortActiveUpload,
    resetUploadState,
  }
}
