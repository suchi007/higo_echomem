import { get, post, del } from '../client'
import { requestSSE } from '../client'
import type {
  ConnectedObject,
  ConnectedObjectsResponse,
  ConnectedObjectToolGuideResponse,
  ConnectedObjectToolCallRequest,
  ConnectedObjectToolCallResponse,
  RegisterConnectedObjectToolRequest,
  ReportConnectedObjectToolResultRequest,
  UpsertConnectedObjectRequest,
  UpsertConnectedObjectResponse,
} from '../types'

export function upsertConnectedObject(
  data: UpsertConnectedObjectRequest,
): Promise<UpsertConnectedObjectResponse> {
  return post<UpsertConnectedObjectResponse>('/connected-objects/upsert', data)
}

export function heartbeatConnectedObject(data: {
  objectRef: { objectType: string; objectIdempotencyKey: string }
  ts?: number
}): Promise<ConnectedObject> {
  return post<ConnectedObject>('/connected-objects/heartbeat', data)
}

export function unregisterConnectedObject(data: {
  objectRef: { objectType: string; objectIdempotencyKey: string }
}): Promise<{ ok: boolean }> {
  return post<{ ok: boolean }>('/connected-objects/unregister', data)
}

export function getConnectedObjects(params?: {
  state?: 'online' | 'stale' | 'offline_pending_cleanup'
}): Promise<ConnectedObjectsResponse> {
  return get<ConnectedObjectsResponse>('/connected-objects', params)
}

export function discoverConnectedObjects(params?: {
  query?: string
  objectType?: string
  states?: Array<'online' | 'stale' | 'offline_pending_cleanup'>
  limit?: number
}): Promise<ConnectedObjectsResponse> {
  return get<ConnectedObjectsResponse>('/connected-objects/discovery', {
    query: params?.query,
    objectType: params?.objectType,
    states: params?.states?.join(','),
    limit: params?.limit,
  })
}

export function getConnectedObjectToolGuide(
  objectId: string,
  toolName?: string,
): Promise<ConnectedObjectToolGuideResponse> {
  return get<ConnectedObjectToolGuideResponse>(`/connected-objects/${objectId}/tool-guide`, {
    toolName,
  })
}

export function callConnectedObjectTool(
  objectId: string,
  data: ConnectedObjectToolCallRequest,
): Promise<ConnectedObjectToolCallResponse> {
  return post<ConnectedObjectToolCallResponse>(`/connected-objects/${objectId}/tool-call`, data)
}

export function registerConnectedObjectTool(
  objectId: string,
  data: RegisterConnectedObjectToolRequest,
): Promise<void> {
  return post<void>(`/connected-objects/${objectId}/tools`, data)
}

export function unregisterConnectedObjectTool(objectId: string, toolName: string): Promise<{ ok: boolean }> {
  return del(`/connected-objects/${objectId}/tools/${encodeURIComponent(toolName)}`).then(() => ({ ok: true }))
}

export function reportConnectedObjectToolResult(
  objectId: string,
  data: ReportConnectedObjectToolResultRequest,
): Promise<void> {
  return post<void>(`/connected-objects/${objectId}/tools/call-result`, data)
}

export interface ConnectedObjectInvokeEvent {
  event_index: number
  user_id: string
  object_id: string
  object_type: string
  object_idempotency_key: string
  call_id: string
  tool_name: string
  args: unknown
  issued_at: number
}

export function watchConnectedObjectInvocations(options: {
  connectionId?: string
  objectId?: string
  lastEventId?: number
  onInvoke?: (event: ConnectedObjectInvokeEvent) => void
  onError?: (error: Error) => void
}): () => void {
  if (!options.connectionId && !options.objectId) {
    throw new Error('watchConnectedObjectInvocations requires connectionId or objectId')
  }

  return requestSSE(
    '/connected-objects/events',
    {
      ...(options.connectionId ? { connectionId: options.connectionId } : {}),
      ...(options.objectId ? { objectId: options.objectId } : {}),
    },
    {
      lastEventId: options.lastEventId,
      maxRetries: 20,
      onMessage: (raw) => {
        const event = raw as ConnectedObjectInvokeEvent & { eventType?: string }
        if (event.eventType === 'invoke') {
          options.onInvoke?.(event)
        }
      },
      onError: options.onError,
    },
  )
}
