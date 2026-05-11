import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getSSHEnvironment, sendToolInput, stopStreaming, uploadSSHEnvironmentFiles } from '../../../../api'
import type { DisplayMessage } from '../../../../types/message'
import { parseSshUploadRequestArgs, type SshUploadRequestArgs } from './sshUploadRequestInteractive'

export type UploadToolArgs = SshUploadRequestArgs

interface UploadInteractionState {
  key: string
  seq: number
  subSeq: number
  args: UploadToolArgs
  source: 'direct' | 'rpc_invoke'
  requestId?: string
}

interface UploadProgressState {
  loaded: number
  total?: number
  percent?: number
}

export interface SshUploadInteractionPanelEntry {
  key: string
  panelType: 'upload'
  seq: number
  subSeq: number
  toolName?: string
  label: string
  selectorLabel: string
  hasError: boolean
  unreadSignal: string | number | null
  interaction: UploadInteractionState
  submitting: boolean
  progress: UploadProgressState | null
}

interface UseSshUploadRequestInteractionParams {
  currentSessionId?: string
  activeContextPath: string
  messages: DisplayMessage[]
  invokedUploadToolCalls?: Array<{
    key: string
    seq: number
    subSeq: number
    callId: string
    args: unknown
    meta?: Record<string, unknown>
  }>
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
}

function parseAssistantSeq(messageId: string): number | null {
  if (!messageId.startsWith('assistant-')) {
    return null
  }
  const seq = Number(messageId.replace('assistant-', ''))
  return Number.isFinite(seq) ? seq : null
}

export function useSshUploadRequestInteraction({
  currentSessionId,
  activeContextPath,
  messages,
  invokedUploadToolCalls,
  setError,
}: UseSshUploadRequestInteractionParams) {
  const [uploadInteractions, setUploadInteractions] = useState<UploadInteractionState[]>([])
  const [selectedUploadFilesByKey, setSelectedUploadFilesByKey] = useState<Record<string, File[]>>({})
  const [uploadSubmittingByKey, setUploadSubmittingByKey] = useState<Record<string, boolean>>({})
  const [uploadProgressByKey, setUploadProgressByKey] = useState<Record<string, UploadProgressState | null>>({})
  const [sshEnvNames, setSshEnvNames] = useState<Record<string, string>>({})

  const uploadAbortControllersRef = useRef<Map<string, AbortController>>(new Map())
  const uploadXhrRef = useRef<Map<string, XMLHttpRequest>>(new Map())
  const handledUploadToolsRef = useRef<Set<string>>(new Set())

  const abortUploadByKey = useCallback((key: string) => {
    uploadXhrRef.current.get(key)?.abort()
    uploadAbortControllersRef.current.get(key)?.abort()
    uploadXhrRef.current.delete(key)
    uploadAbortControllersRef.current.delete(key)
    setUploadSubmittingByKey((prev) => ({ ...prev, [key]: false }))
    setUploadProgressByKey((prev) => ({ ...prev, [key]: null }))
  }, [])

  const abortActiveUpload = useCallback(() => {
    for (const key of uploadAbortControllersRef.current.keys()) {
      abortUploadByKey(key)
    }
    setUploadSubmittingByKey({})
    setUploadProgressByKey({})
    setSelectedUploadFilesByKey({})
  }, [abortUploadByKey])

  const clearInteractionStateByKey = useCallback((key: string) => {
    setUploadInteractions((prev) => prev.filter((item) => item.key !== key))
    setSelectedUploadFilesByKey((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setUploadProgressByKey((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setUploadSubmittingByKey((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  const resetUploadState = useCallback((options?: { clearHandled?: boolean }) => {
    abortActiveUpload()
    setUploadInteractions([])
    setSelectedUploadFilesByKey({})
    setUploadProgressByKey({})
    setUploadSubmittingByKey({})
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
    if (uploadInteractions.length === 0) {
      return
    }

    let cancelled = false

    const pendingEnvIds = Array.from(new Set(uploadInteractions.map((item) => item.args.envId))).filter((envId) => !sshEnvNames[envId])
    pendingEnvIds.forEach((envId) => {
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
    })

    return () => {
      cancelled = true
    }
  }, [uploadInteractions, sshEnvNames])

  useEffect(() => {
    const nextInteractions = (() => {
      const found: UploadInteractionState[] = []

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

          if (fragment.tool.name !== 'ssh_upload_request') {
            continue
          }

          const key = `${seq}:${fragment.subSeq}`
          if (handledUploadToolsRef.current.has(key)) {
            continue
          }

          if (!fragment.tool.argsReady) {
            continue
          }

          if (fragment.tool.completed) {
            continue
          }

          if (fragment.tool.status !== 'wait' && fragment.tool.status !== 'running') {
            continue
          }

          const args = parseSshUploadRequestArgs(fragment.tool.parameters)
          if (!args) {
            continue
          }

          found.push({
            key,
            seq,
            subSeq: fragment.subSeq,
            args,
            source: 'direct',
          })
        }
      }

      const rpcInvokes = invokedUploadToolCalls || []
      for (const invoke of rpcInvokes) {
        if (handledUploadToolsRef.current.has(invoke.key)) {
          continue
        }

        const args = parseSshUploadRequestArgs(
          invoke.args && typeof invoke.args === 'object'
            ? (invoke.args as Record<string, unknown>)
            : undefined,
        )

        if (!args) {
          continue
        }

        const requestIdRaw = invoke.meta?.rpc_request_id
        const requestId = typeof requestIdRaw === 'string' && requestIdRaw.trim()
          ? requestIdRaw.trim()
          : undefined

        found.push({
          key: invoke.key,
          seq: invoke.seq,
          subSeq: invoke.subSeq,
          args,
          source: 'rpc_invoke',
          requestId,
        })
      }

      return found.sort((a, b) => (a.seq - b.seq) || (a.subSeq - b.subSeq))
    })()

    setUploadInteractions(nextInteractions)

    const activeKeys = new Set(nextInteractions.map((item) => item.key))
    setSelectedUploadFilesByKey((prev) => {
      const next: Record<string, File[]> = {}
      for (const key of Object.keys(prev)) {
        if (activeKeys.has(key)) {
          next[key] = prev[key]
        }
      }
      return next
    })
    setUploadProgressByKey((prev) => {
      const next: Record<string, UploadProgressState | null> = {}
      for (const key of Object.keys(prev)) {
        if (activeKeys.has(key)) {
          next[key] = prev[key]
        }
      }
      return next
    })
    setUploadSubmittingByKey((prev) => {
      const next: Record<string, boolean> = {}
      for (const key of Object.keys(prev)) {
        if (activeKeys.has(key)) {
          next[key] = prev[key]
        }
      }
      return next
    })
  }, [invokedUploadToolCalls, messages])

  const handleUploadFileSelection = useCallback((key: string, files: File[]) => {
    const interaction = uploadInteractions.find((item) => item.key === key)
    if (!interaction) {
      setSelectedUploadFilesByKey((prev) => ({ ...prev, [key]: files }))
      return
    }

    if (files.length > interaction.args.maxFiles) {
      setError({
        message: `最多允许选择 ${interaction.args.maxFiles} 个文件`,
      })
      setSelectedUploadFilesByKey((prev) => ({ ...prev, [key]: files.slice(0, interaction.args.maxFiles) }))
      return
    }

    setSelectedUploadFilesByKey((prev) => ({ ...prev, [key]: files }))
    setUploadProgressByKey((prev) => ({ ...prev, [key]: null }))
  }, [setError, uploadInteractions])

  const handleCancelUploadInteraction = useCallback(async (key: string) => {
    const interaction = uploadInteractions.find((item) => item.key === key)
    if (!currentSessionId || !interaction) {
      return
    }

    abortUploadByKey(key)

    try {
      if (interaction.source === 'rpc_invoke') {
        if (!interaction.requestId) {
          throw new Error('RPC upload request id missing')
        }

        await sendToolInput(currentSessionId, activeContextPath, interaction.seq, interaction.subSeq, {
          op: 'rpc_upload_result',
          request_id: interaction.requestId,
          result: {
            status: 'cancelled',
            envId: interaction.args.envId,
            path: interaction.args.path,
            summary: { total: 0, succeeded: 0, failed: 0 },
            files: [],
            message: 'cancelled',
          },
        })
      } else {
        await stopStreaming(currentSessionId, activeContextPath, interaction.seq)
      }

      handledUploadToolsRef.current.add(interaction.key)
      clearInteractionStateByKey(key)
    } catch (err) {
      console.error('取消上传失败:', err)
      setError({ message: '取消上传失败', detail: String(err) })
    }
  }, [abortUploadByKey, activeContextPath, clearInteractionStateByKey, currentSessionId, setError, uploadInteractions])

  const handleConfirmUploadInteraction = useCallback(async (key: string) => {
    const interaction = uploadInteractions.find((item) => item.key === key)
    if (!currentSessionId || !interaction || uploadSubmittingByKey[key]) {
      return
    }

    const selectedUploadFiles = selectedUploadFilesByKey[key] || []

    if (selectedUploadFiles.length === 0) {
      setError({ message: '请先选择至少一个文件' })
      return
    }

    if (selectedUploadFiles.length > interaction.args.maxFiles) {
      setError({ message: `最多允许上传 ${interaction.args.maxFiles} 个文件` })
      return
    }

    setUploadSubmittingByKey((prev) => ({ ...prev, [key]: true }))
    setUploadProgressByKey((prev) => ({ ...prev, [key]: { loaded: 0, percent: 0 } }))
    setError(null)
    const abortController = new AbortController()
    uploadAbortControllersRef.current.set(key, abortController)

    try {
      const uploadResponse = await uploadSSHEnvironmentFiles(
        interaction.args.envId,
        {
          path: interaction.args.path,
          overwrite: interaction.args.overwrite,
          files: selectedUploadFiles,
        },
        {
          signal: abortController.signal,
          onXhrCreated: (xhr) => {
            uploadXhrRef.current.set(key, xhr)
          },
          onProgress: (progress) => {
            setUploadProgressByKey((prev) => ({ ...prev, [key]: progress }))
          },
        },
      )

      const status =
        uploadResponse.summary.failed === 0
          ? 'success'
          : uploadResponse.summary.succeeded > 0
            ? 'partial'
            : 'failed'

      const toolResultPayload = {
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
      }

      if (interaction.source === 'rpc_invoke') {
        if (!interaction.requestId) {
          throw new Error('RPC upload request id missing')
        }

        await sendToolInput(currentSessionId, activeContextPath, interaction.seq, interaction.subSeq, {
          op: 'rpc_upload_result',
          request_id: interaction.requestId,
          result: toolResultPayload,
        })
      } else {
        await sendToolInput(currentSessionId, activeContextPath, interaction.seq, interaction.subSeq, toolResultPayload)
      }

      handledUploadToolsRef.current.add(interaction.key)
      clearInteractionStateByKey(key)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      console.error('上传文件失败:', err)
      setError({ message: '上传文件失败', detail: String(err) })
    } finally {
      uploadXhrRef.current.delete(key)
      uploadAbortControllersRef.current.delete(key)
      setUploadSubmittingByKey((prev) => ({ ...prev, [key]: false }))
    }
  }, [activeContextPath, clearInteractionStateByKey, currentSessionId, selectedUploadFilesByKey, setError, uploadInteractions, uploadSubmittingByKey])

  const getSelectedUploadFiles = useCallback(
    (key: string) => selectedUploadFilesByKey[key] || [],
    [selectedUploadFilesByKey],
  )

  const isUploadSubmitting = useCallback(
    (key: string) => uploadSubmittingByKey[key] === true,
    [uploadSubmittingByKey],
  )

  const getUploadProgress = useCallback(
    (key: string) => uploadProgressByKey[key] || null,
    [uploadProgressByKey],
  )

  const uploadPanelEntries = useMemo<SshUploadInteractionPanelEntry[]>(() => {
    return uploadInteractions.map((interaction) => {
      const tool = messages
        .find((message) => message.id === `assistant-${interaction.seq}`)
        ?.fragments.find((fragment) => fragment.type === 'tool' && fragment.subSeq === interaction.subSeq)

      const resolvedTool = tool && tool.type === 'tool' ? tool.tool : undefined
      const submitting = isUploadSubmitting(interaction.key)
      const progress = getUploadProgress(interaction.key)
      const hasError = !!resolvedTool && (resolvedTool.status === 'error' || !!resolvedTool.error)
      const resolvedToolName = resolvedTool?.name || (interaction.source === 'rpc_invoke' ? 'ssh_upload_request' : undefined)
      const resolvedLabel = resolvedTool?.purpose || `上传 ${interaction.args.path}`

      return {
        key: interaction.key,
        panelType: 'upload',
        seq: interaction.seq,
        subSeq: interaction.subSeq,
        toolName: resolvedToolName,
        label: resolvedLabel,
        selectorLabel: '上传请求',
        hasError,
        unreadSignal: submitting
          ? `submit:${progress?.loaded || 0}:${progress?.percent || -1}`
          : progress
            ? `progress:${progress.loaded}:${progress.percent || -1}`
            : null,
        interaction,
        submitting,
        progress,
      }
    })
  }, [getUploadProgress, isUploadSubmitting, messages, uploadInteractions])

  return {
    uploadInteractions,
    uploadPanelEntries,
    sshEnvNames,
    getSelectedUploadFiles,
    isUploadSubmitting,
    getUploadProgress,
    handleUploadFileSelection,
    handleCancelUploadInteraction,
    handleConfirmUploadInteraction,
    abortActiveUpload,
    resetUploadState,
  }
}
