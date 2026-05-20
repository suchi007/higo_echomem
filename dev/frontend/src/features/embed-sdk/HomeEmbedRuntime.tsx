import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createSession,
  discoverConnectedObjects,
  heartbeatConnectedObject,
  registerConnectedObjectTool,
  reportConnectedObjectToolResult,
  watchConnectedObjectInvocations,
  unregisterConnectedObject,
  unregisterConnectedObjectTool,
  upsertConnectedObject,
} from '../../api'
import { useAuth } from '../../contexts/AuthContext'
import { FrameMessageRouter } from './frameMessageRouter'
import type { ConnectedObjectRef, EmbedInitPayload } from './protocol'

const SESSION_EMBED_TOOL_CALL_MAX_AGE_MS = 40_000

type SessionSendBridge = {
  sessionId: string
  sendMessage: (content: string, options?: { currentConnectedObjectId?: string }) => Promise<boolean>
}

type InvokeToolCallPayload = {
  sessionId: string
  callId: string
  toolName: string
  args: unknown
}

declare global {
  interface Window {
    __higoCurrentConnectedObjectId?: string | null
    __higoEmbedParentOrigin?: string
    __higoEmbedSessionBridge?: SessionSendBridge | null
  }
}

function resolveEmbedHostOrigin(): string | null {
  if (window.__higoEmbedParentOrigin) {
    return window.__higoEmbedParentOrigin
  }

  const parentOriginParam = new URLSearchParams(window.location.search).get('parentOrigin')
  if (parentOriginParam) {
    if (
      parentOriginParam === 'null'
      || parentOriginParam.startsWith('file:')
      || parentOriginParam.startsWith('content:')
    ) {
      return 'null'
    }

    try {
      const parsed = new URL(parentOriginParam)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'null'
      }
      return parsed.origin === 'null' ? 'null' : parsed.origin
    } catch {
      return 'null'
    }
  }

  if (window.parent !== window) {
    return '*'
  }

  return null
}

function objectRefKey(objectType: string, objectIdempotencyKey: string): string {
  return `${objectType}::${objectIdempotencyKey}`
}

function parseJsonSafe(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw) {
    return typeof raw === 'undefined' ? {} : raw
  }

  try {
    return JSON.parse(raw)
  } catch {
    return { raw }
  }
}

function normalizeConnectionId(connectionId: unknown): string | null {
  return typeof connectionId === 'string' && connectionId.trim()
    ? connectionId.trim()
    : null
}

interface HomeEmbedRuntimeProps {
  enabled: boolean
  activeSessionId?: string
  navigateToSession: (sessionId: string) => void
}

export default function HomeEmbedRuntime({ enabled, activeSessionId, navigateToSession }: HomeEmbedRuntimeProps) {
  const { user } = useAuth()
  const embedHostOrigin = useMemo(() => resolveEmbedHostOrigin(), [])
  const embedHostTargetOrigin = useMemo(
    () => (embedHostOrigin === 'null' || embedHostOrigin === '*' ? '*' : embedHostOrigin),
    [embedHostOrigin],
  )

  const sessionEmbedInitRef = useRef<EmbedInitPayload | null>(null)
  const sessionEmbedRouterRef = useRef<FrameMessageRouter | null>(null)
  const activeSessionIdRef = useRef<string | undefined>(activeSessionId)
  const queuedEmbedMessagesRef = useRef<Array<{ sessionId: string; text: string; currentObjectRef?: ConnectedObjectRef }>>([])
  const isFlushingQueuedEmbedMessagesRef = useRef(false)
  const emittedSessionEmbedToolCallIdsRef = useRef(new Set<string>())
  const pendingSessionEmbedToolCallsRef = useRef(new Map<string, {
    sessionId: string
    callId: string
    toolName: string
    args: unknown
    enqueuedAt: number
  }>())
  const registeredSessionEmbedToolNamesRef = useRef(new Set<string>())
  const connectedObjectIdByRefMapRef = useRef<Map<string, string>>(new Map())
  const connectedObjectRefByIdMapRef = useRef<Map<string, { objectType: string; objectIdempotencyKey: string }>>(new Map())
  const callTargetObjectIdByCallIdRef = useRef<Map<string, string>>(new Map())
  const invokeUnsubscribeByObjectIdRef = useRef<Map<string, () => void>>(new Map())
  const activeConnectedObjectRefRef = useRef<{ objectType: string; objectIdempotencyKey: string } | null>(null)
  const connectionIdRef = useRef<string | null>(null)
  const [embedConnectionId, setEmbedConnectionId] = useState<string | null>(null)

  const requireConnectionId = useCallback((): string => {
    const connectionId = connectionIdRef.current
    if (connectionId) {
      return connectionId
    }

    throw new Error('Missing embed connectionId: pass connectionId in HigoEmbed.create options')
  }, [])

  const emitCurrentConnectedObjectChanged = useCallback((sessionId: string | undefined, connectedObjectId?: string) => {
    window.__higoCurrentConnectedObjectId = connectedObjectId || null

    window.dispatchEvent(
      new CustomEvent('session:currentConnectedObjectChanged', {
        detail: {
          sessionId: sessionId || null,
          connectedObjectId: connectedObjectId || null,
        },
      }),
    )
  }, [])

  const resolveConnectedObjectIdByRef = useCallback(async (objectRef?: ConnectedObjectRef): Promise<string | undefined> => {
    if (!objectRef?.objectType || !objectRef.objectIdempotencyKey) {
      return undefined
    }

    const refKey = objectRefKey(objectRef.objectType, objectRef.objectIdempotencyKey)
    const mapped = connectedObjectIdByRefMapRef.current.get(refKey)
    if (mapped) {
      return mapped
    }

    const discovered = await discoverConnectedObjects({
      objectType: objectRef.objectType,
      limit: 50,
    })
    const matched = discovered.items.find((item) => (
      item.objectType === objectRef.objectType
      && item.objectIdempotencyKey === objectRef.objectIdempotencyKey
    ))

    if (!matched) {
      return undefined
    }

    connectedObjectIdByRefMapRef.current.set(refKey, matched.id)
    connectedObjectRefByIdMapRef.current.set(matched.id, {
      objectType: matched.objectType,
      objectIdempotencyKey: matched.objectIdempotencyKey,
    })

    return matched.id
  }, [])

  const queuePendingSessionEmbedToolCall = useCallback((payload: InvokeToolCallPayload) => {
    if (!payload.callId) {
      return
    }

    pendingSessionEmbedToolCallsRef.current.set(payload.callId, {
      ...payload,
      enqueuedAt: Date.now(),
    })
  }, [])

  const emitSessionEmbedToolCallIfNeeded = useCallback((payload: InvokeToolCallPayload, allowBuffer: boolean = true): boolean => {
    if (!sessionEmbedRouterRef.current) {
      if (allowBuffer) {
        queuePendingSessionEmbedToolCall(payload)
      }
      return false
    }

    if (!payload.callId || emittedSessionEmbedToolCallIdsRef.current.has(payload.callId)) {
      return true
    }

    let targetToolName = payload.toolName
    let targetArgs = payload.args
    let targetRef = activeConnectedObjectRefRef.current
    let targetObjectId: string | null = null
    let isGatewayCall = false

    if (payload.toolName === 'connected_object_tool_call') {
      isGatewayCall = true
      const gatewayArgs = (payload.args && typeof payload.args === 'object')
        ? payload.args as Record<string, unknown>
        : (parseJsonSafe(payload.args) as Record<string, unknown> | null)

      if (gatewayArgs && typeof gatewayArgs === 'object') {
        const nestedToolName = typeof gatewayArgs.toolName === 'string' ? gatewayArgs.toolName.trim() : ''
        const nestedArgs = gatewayArgs.args
        const objectId = typeof gatewayArgs.objectId === 'string' ? gatewayArgs.objectId.trim() : ''

        if (nestedToolName) {
          targetToolName = nestedToolName
        }

        targetArgs = (nestedArgs && typeof nestedArgs === 'object') ? nestedArgs : {}
        if (objectId) {
          targetObjectId = objectId
          const mappedRef = connectedObjectRefByIdMapRef.current.get(objectId)
          if (mappedRef) {
            targetRef = mappedRef
          }
        }
      }

      // Safety valve: gateway call without resolved objectId must never reach host page.
      // Backend should reject this case; frontend also hard-blocks to avoid stale-object execution.
      if (!targetObjectId) {
        return true
      }
    }

    if (!isGatewayCall && !registeredSessionEmbedToolNamesRef.current.has(targetToolName)) {
      if (allowBuffer) {
        queuePendingSessionEmbedToolCall(payload)
      }
      return false
    }

    if (!targetRef) {
      if (allowBuffer) {
        queuePendingSessionEmbedToolCall(payload)
      }
      return false
    }

    if (!targetObjectId) {
      const mappedId = connectedObjectIdByRefMapRef.current.get(
        objectRefKey(targetRef.objectType, targetRef.objectIdempotencyKey),
      )
      if (mappedId) {
        targetObjectId = mappedId
      }
    }

    sessionEmbedRouterRef.current.emitToolCall({
      objectRef: {
        objectType: targetRef.objectType,
        objectIdempotencyKey: targetRef.objectIdempotencyKey,
      },
      callId: payload.callId,
      toolName: targetToolName,
      args: (targetArgs && typeof targetArgs === 'object') ? targetArgs : {},
    })

    if (targetObjectId) {
      callTargetObjectIdByCallIdRef.current.set(payload.callId, targetObjectId)
    }

    emittedSessionEmbedToolCallIdsRef.current.add(payload.callId)
    pendingSessionEmbedToolCallsRef.current.delete(payload.callId)
    return true
  }, [queuePendingSessionEmbedToolCall])

  const flushPendingSessionEmbedToolCalls = useCallback(() => {
    const now = Date.now()
    for (const pending of pendingSessionEmbedToolCallsRef.current.values()) {
      if (now - pending.enqueuedAt > SESSION_EMBED_TOOL_CALL_MAX_AGE_MS) {
        pendingSessionEmbedToolCallsRef.current.delete(pending.callId)
        continue
      }

      if (emitSessionEmbedToolCallIfNeeded(pending, false)) {
        pendingSessionEmbedToolCallsRef.current.delete(pending.callId)
      }
    }
  }, [emitSessionEmbedToolCallIfNeeded])

  const ensureObjectInvocationSubscription = useCallback((objectId: string) => {
    const normalizedObjectId = typeof objectId === 'string' ? objectId.trim() : ''
    if (!normalizedObjectId || invokeUnsubscribeByObjectIdRef.current.has(normalizedObjectId)) {
      return
    }

    const unsubscribe = watchConnectedObjectInvocations({
      objectId: normalizedObjectId,
      connectionId: connectionIdRef.current || undefined,
      onInvoke: (event) => {
        const fallbackSessionId = activeSessionIdRef.current || window.__higoEmbedSessionBridge?.sessionId || '__home__'
        emitSessionEmbedToolCallIfNeeded({
          sessionId: fallbackSessionId,
          callId: event.call_id,
          toolName: event.tool_name,
          args: event.args,
        })
      },
      onError: (error) => {
        // Keep runtime alive; next reconnect cycle will resubscribe.
        console.warn('connection-events SSE error:', error)
      },
    })

    invokeUnsubscribeByObjectIdRef.current.set(normalizedObjectId, unsubscribe)
  }, [emitSessionEmbedToolCallIfNeeded])

  const removeObjectInvocationSubscription = useCallback((objectId: string) => {
    const normalizedObjectId = typeof objectId === 'string' ? objectId.trim() : ''
    if (!normalizedObjectId) {
      return
    }

    const unsubscribe = invokeUnsubscribeByObjectIdRef.current.get(normalizedObjectId)
    if (!unsubscribe) {
      return
    }

    unsubscribe()
    invokeUnsubscribeByObjectIdRef.current.delete(normalizedObjectId)
  }, [])

  const resetAllObjectInvocationSubscriptions = useCallback(() => {
    invokeUnsubscribeByObjectIdRef.current.forEach((unsubscribe) => {
      unsubscribe()
    })
    invokeUnsubscribeByObjectIdRef.current.clear()
  }, [])

  const recoverConnectedObjectsByConnectionId = useCallback(async () => {
    const connectionId = connectionIdRef.current
    if (!connectionId) {
      return
    }

    const discovered = await discoverConnectedObjects({
      states: ['online', 'stale', 'offline_pending_cleanup'],
      limit: 200,
    })

    let recoveredAny = false

    for (const item of discovered.items) {
      const metadata = item.metadata && typeof item.metadata === 'object'
        ? item.metadata as Record<string, unknown>
        : null
      const itemConnectionId = typeof metadata?.__higoConnectionId === 'string'
        ? metadata.__higoConnectionId.trim()
        : ''

      if (!itemConnectionId || itemConnectionId !== connectionId) {
        continue
      }

      const refKey = objectRefKey(item.objectType, item.objectIdempotencyKey)
      connectedObjectIdByRefMapRef.current.set(refKey, item.id)
      connectedObjectRefByIdMapRef.current.set(item.id, {
        objectType: item.objectType,
        objectIdempotencyKey: item.objectIdempotencyKey,
      })
      ensureObjectInvocationSubscription(item.id)

      if (!activeConnectedObjectRefRef.current) {
        activeConnectedObjectRefRef.current = {
          objectType: item.objectType,
          objectIdempotencyKey: item.objectIdempotencyKey,
        }
      }

      recoveredAny = true
    }

    if (recoveredAny) {
      flushPendingSessionEmbedToolCalls()
    }
  }, [ensureObjectInvocationSubscription, flushPendingSessionEmbedToolCalls])

  const flushQueuedEmbedMessagesForActiveSession = useCallback(async () => {
    if (isFlushingQueuedEmbedMessagesRef.current || !activeSessionIdRef.current) {
      return
    }

    isFlushingQueuedEmbedMessagesRef.current = true
    try {
      const currentSessionId = activeSessionIdRef.current
      if (!currentSessionId) {
        return
      }

      let progressed = true
      while (progressed) {
        progressed = false
        const index = queuedEmbedMessagesRef.current.findIndex((item) => item.sessionId === currentSessionId)
        if (index < 0) {
          break
        }

        const bridge = window.__higoEmbedSessionBridge
        if (!bridge || bridge.sessionId !== currentSessionId) {
          break
        }

        const [queued] = queuedEmbedMessagesRef.current.splice(index, 1)
        const currentConnectedObjectId = await resolveConnectedObjectIdByRef(queued.currentObjectRef)
        emitCurrentConnectedObjectChanged(queued.sessionId, currentConnectedObjectId)
        const ok = await bridge.sendMessage(queued.text, {
          currentConnectedObjectId,
        })

        if (!ok) {
          queuedEmbedMessagesRef.current.splice(index, 0, queued)
          break
        }

        progressed = true
      }
    } finally {
      isFlushingQueuedEmbedMessagesRef.current = false
    }
  }, [emitCurrentConnectedObjectChanged, resolveConnectedObjectIdByRef])

  useEffect(() => {
    if (enabled) {
      return
    }

    connectionIdRef.current = null
    setEmbedConnectionId(null)

    // Non-embed scope must not inherit stale embed object context.
    window.__higoCurrentConnectedObjectId = null
    if (window.__higoEmbedSessionBridge) {
      window.__higoEmbedSessionBridge = null
      window.dispatchEvent(new CustomEvent('embed:sessionBridgeChanged'))
    }
    resetAllObjectInvocationSubscriptions()
  }, [enabled, resetAllObjectInvocationSubscriptions])

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
    emitCurrentConnectedObjectChanged(activeSessionId, window.__higoCurrentConnectedObjectId || undefined)
    void flushQueuedEmbedMessagesForActiveSession()
  }, [activeSessionId, emitCurrentConnectedObjectChanged, flushQueuedEmbedMessagesForActiveSession])

  useEffect(() => {
    if (!enabled) {
      return
    }

    const handleInvokeToolCall = (event: Event) => {
      const detail = (event as CustomEvent<InvokeToolCallPayload>).detail
      if (!detail?.callId || !detail.toolName) {
        return
      }
      emitSessionEmbedToolCallIfNeeded(detail)
    }

    const handleBridgeChanged = () => {
      void flushQueuedEmbedMessagesForActiveSession()
    }

    window.addEventListener('embed:invokeToolCall', handleInvokeToolCall)
    window.addEventListener('embed:sessionBridgeChanged', handleBridgeChanged)

    return () => {
      window.removeEventListener('embed:invokeToolCall', handleInvokeToolCall)
      window.removeEventListener('embed:sessionBridgeChanged', handleBridgeChanged)
    }
  }, [enabled, emitSessionEmbedToolCallIfNeeded, flushQueuedEmbedMessagesForActiveSession])

  useEffect(() => {
    if (!enabled || !embedHostOrigin) {
      return
    }

    // recoveryKey 变化时强制重建 runtime
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const router = new FrameMessageRouter({
      allowedParentOrigins: [embedHostOrigin],
      targetParentOrigin: embedHostTargetOrigin ?? '*',
      handlers: {
        onInit: async (payload) => {
          sessionEmbedInitRef.current = payload ?? null
          const nextConnectionId = normalizeConnectionId(payload?.connection?.connectionId)
          connectionIdRef.current = nextConnectionId
          setEmbedConnectionId(nextConnectionId)
          await recoverConnectedObjectsByConnectionId()
        },
        onBindSession: async () => {
          const initSessionId = typeof sessionEmbedInitRef.current?.session?.sessionId === 'string'
            ? sessionEmbedInitRef.current.session.sessionId.trim()
            : ''

          if (initSessionId) {
            if (activeSessionIdRef.current !== initSessionId) {
              navigateToSession(initSessionId)
            }
            return {
              sessionId: initSessionId,
              mode: 'existing',
            }
          }

          if (activeSessionIdRef.current) {
            return {
              sessionId: activeSessionIdRef.current,
              mode: 'existing',
            }
          }

          const title = sessionEmbedInitRef.current?.session?.title || '嵌入会话'
          const created = await createSession({ title })
          navigateToSession(created.id)

          return {
            sessionId: created.id,
            mode: 'created',
          }
        },
        onSendMessage: async (payload) => {
          if (!payload.text?.trim()) {
            return
          }

          const bridge = window.__higoEmbedSessionBridge
          const targetSessionId = bridge?.sessionId || activeSessionIdRef.current
          if (!targetSessionId) {
            throw new Error('No active session is available for sendMessage')
          }

          if (!bridge || bridge.sessionId !== targetSessionId) {
            throw new Error('No active session bridge is available for sendMessage')
          }

          const currentConnectedObjectId = await resolveConnectedObjectIdByRef(payload.currentObjectRef)
          emitCurrentConnectedObjectChanged(targetSessionId, currentConnectedObjectId)

          const ok = await bridge.sendMessage(payload.text, {
            currentConnectedObjectId,
          })
          if (!ok) {
            throw new Error('Send message failed in active session')
          }
        },
        onConnectedObjectUpsert: async (payload) => {
          const connectionId = requireConnectionId()
          const upsert = await upsertConnectedObject({
            ...payload,
            metadata: {
              ...(payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {}),
              __higoConnectionId: connectionId,
            },
          })
          const refKey = objectRefKey(payload.objectType, payload.objectIdempotencyKey)
          connectedObjectIdByRefMapRef.current.set(refKey, upsert.id)
          connectedObjectRefByIdMapRef.current.set(upsert.id, {
            objectType: payload.objectType,
            objectIdempotencyKey: payload.objectIdempotencyKey,
          })
          ensureObjectInvocationSubscription(upsert.id)
          activeConnectedObjectRefRef.current = {
            objectType: payload.objectType,
            objectIdempotencyKey: payload.objectIdempotencyKey,
          }
          emitCurrentConnectedObjectChanged(activeSessionIdRef.current, upsert.id)
          flushPendingSessionEmbedToolCalls()

          return {
            id: upsert.id,
            objectType: upsert.objectType,
            objectIdempotencyKey: upsert.objectIdempotencyKey,
            mode: upsert.mode,
          }
        },
        onConnectedObjectHeartbeat: async (payload) => {
          const obj = await heartbeatConnectedObject(payload)
          return {
            id: obj.id,
            state: obj.state,
            lastHeartbeatAt: obj.lastHeartbeatAt,
          }
        },
        onConnectedObjectUnregister: async (payload) => {
          await unregisterConnectedObject({ objectRef: payload.objectRef })
          const refKey = objectRefKey(payload.objectRef.objectType, payload.objectRef.objectIdempotencyKey)
          const objectId = connectedObjectIdByRefMapRef.current.get(refKey)
          connectedObjectIdByRefMapRef.current.delete(refKey)
          if (objectId) {
            removeObjectInvocationSubscription(objectId)
            connectedObjectRefByIdMapRef.current.delete(objectId)
            const activeRef = activeConnectedObjectRefRef.current
            if (
              activeRef
              && activeRef.objectType === payload.objectRef.objectType
              && activeRef.objectIdempotencyKey === payload.objectRef.objectIdempotencyKey
            ) {
              activeConnectedObjectRefRef.current = null
              emitCurrentConnectedObjectChanged(activeSessionIdRef.current, undefined)
            }
          }
        },
        onConnectedObjectToolRegister: async (payload) => {
          const connectionId = requireConnectionId()
          const refKey = objectRefKey(payload.objectRef.objectType, payload.objectRef.objectIdempotencyKey)
          let objectId = connectedObjectIdByRefMapRef.current.get(refKey)
          if (!objectId) {
            const upsert = await upsertConnectedObject({
              objectType: payload.objectRef.objectType,
              objectIdempotencyKey: payload.objectRef.objectIdempotencyKey,
              metadata: {
                __higoConnectionId: connectionId,
              },
            })
            objectId = upsert.id
            connectedObjectIdByRefMapRef.current.set(refKey, objectId)
            connectedObjectRefByIdMapRef.current.set(objectId, {
              objectType: payload.objectRef.objectType,
              objectIdempotencyKey: payload.objectRef.objectIdempotencyKey,
            })
          }

          ensureObjectInvocationSubscription(objectId)

          registeredSessionEmbedToolNamesRef.current.add(payload.tool.name)
          await registerConnectedObjectTool(objectId, {
            name: payload.tool.name,
            description: payload.tool.description,
            inputSchema: payload.tool.inputSchema,
          })
          flushPendingSessionEmbedToolCalls()
        },
        onConnectedObjectToolUnregister: async (payload) => {
          const refKey = objectRefKey(payload.objectRef.objectType, payload.objectRef.objectIdempotencyKey)
          const objectId = connectedObjectIdByRefMapRef.current.get(refKey)
          if (!objectId) {
            return
          }

          registeredSessionEmbedToolNamesRef.current.delete(payload.toolName)
          await unregisterConnectedObjectTool(objectId, payload.toolName)
        },
        onConnectedObjectToolResult: async (payload) => {
          const refKey = objectRefKey(payload.objectRef.objectType, payload.objectRef.objectIdempotencyKey)
          let objectId = callTargetObjectIdByCallIdRef.current.get(payload.callId)
            || connectedObjectIdByRefMapRef.current.get(refKey)
          if (!objectId) {
            const discovered = await discoverConnectedObjects({
              objectType: payload.objectRef.objectType,
              limit: 50,
            })
            const matched = discovered.items.find((item) =>
              item.objectType === payload.objectRef.objectType
              && item.objectIdempotencyKey === payload.objectRef.objectIdempotencyKey,
            )
            if (!matched) {
              const fallbackObjectId = window.__higoCurrentConnectedObjectId || ''
              if (fallbackObjectId) {
                objectId = fallbackObjectId
              } else {
                throw new Error('connected object not found for tool result')
              }
            } else {
              objectId = matched.id
              connectedObjectIdByRefMapRef.current.set(refKey, objectId)
              connectedObjectRefByIdMapRef.current.set(objectId, {
                objectType: matched.objectType,
                objectIdempotencyKey: matched.objectIdempotencyKey,
              })
              ensureObjectInvocationSubscription(objectId)
            }
          }

          connectedObjectRefByIdMapRef.current.set(objectId, {
            objectType: payload.objectRef.objectType,
            objectIdempotencyKey: payload.objectRef.objectIdempotencyKey,
          })

          await reportConnectedObjectToolResult(objectId, {
            callId: payload.callId,
            ok: payload.ok,
            result: payload.result,
            errorMessage: payload.errorMessage,
          })

          callTargetObjectIdByCallIdRef.current.delete(payload.callId)
        },
      },
    })

    sessionEmbedRouterRef.current = router

    router.start()
    router.emitReady()

    if (!user) {
      const redirectTarget = `${window.location.pathname}${window.location.search}${window.location.hash}`
      router.emitAuthRequired(`/login?redirect=${encodeURIComponent(redirectTarget)}`)
    }

    flushPendingSessionEmbedToolCalls()
    void flushQueuedEmbedMessagesForActiveSession()

    return () => {
      router.dispose()
      if (sessionEmbedRouterRef.current === router) {
        sessionEmbedRouterRef.current = null
      }
      resetAllObjectInvocationSubscriptions()
    }
  }, [
    embedHostOrigin,
    embedHostTargetOrigin,
    emitCurrentConnectedObjectChanged,
    enabled,
    ensureObjectInvocationSubscription,
    flushPendingSessionEmbedToolCalls,
    flushQueuedEmbedMessagesForActiveSession,
    navigateToSession,
    removeObjectInvocationSubscription,
    resolveConnectedObjectIdByRef,
    requireConnectionId,
    recoverConnectedObjectsByConnectionId,
    resetAllObjectInvocationSubscriptions,
    user,
  ])

  useEffect(() => {
    if (!enabled || !activeSessionId) {
      return
    }

    sessionEmbedRouterRef.current?.emitReady()
  }, [activeSessionId, enabled])

  useEffect(() => {
    if (!enabled || !embedConnectionId) {
      return
    }

    void recoverConnectedObjectsByConnectionId()

    const objectIds = Array.from(invokeUnsubscribeByObjectIdRef.current.keys())
    resetAllObjectInvocationSubscriptions()
    objectIds.forEach((objectId) => {
      ensureObjectInvocationSubscription(objectId)
    })
  }, [
    embedConnectionId,
    enabled,
    ensureObjectInvocationSubscription,
    recoverConnectedObjectsByConnectionId,
    resetAllObjectInvocationSubscriptions,
  ])

  return null
}
