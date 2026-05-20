import { ConnectedObjectService } from '../../../connected-object/connected-object.service';
import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';

interface SessionToolContextData {
  userId?: string;
  currentConnectedObjectId?: string;
}

function resolveConnectedObjectIdFromContext(args: any, context: any): string {
  const fromArgs = typeof args?.objectId === 'string' ? args.objectId.trim() : '';
  if (fromArgs) {
    return fromArgs;
  }

  const fromRuntimeContext = typeof context?.currentConnectedObjectId === 'string'
    ? context.currentConnectedObjectId.trim()
    : '';
  return fromRuntimeContext;
}

let connectedObjectServiceRef: ConnectedObjectService | null = null;

export function setConnectedObjectGatewayService(service: ConnectedObjectService | null): void {
  connectedObjectServiceRef = service;
}

export const connectedObjectFindDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'connected_object_find',
    description: '查找可用连接对象，可按对象类型、状态和关键词筛选。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '关键词，匹配 displayName/objectType/objectIdempotencyKey。',
        },
        objectType: {
          type: 'string',
          description: '对象类型过滤，如 excel.sheet。',
        },
        states: {
          type: 'array',
          description: '状态过滤，可选 online/stale/offline_pending_cleanup。',
          items: {
            type: 'string',
            enum: ['online', 'stale', 'offline_pending_cleanup'],
          },
        },
        limit: {
          type: 'integer',
          description: '返回数量上限，默认 20，最大 100。',
        },
      },
      required: [],
    },
    group: 'connected_object_gateway',
  },
};

export const connectedObjectToolGuideDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'connected_object_tool_guide',
    description: '读取连接对象可用工具说明与参数 schema。',
    parameters: {
      type: 'object',
      properties: {
        objectId: {
          type: 'string',
          description: '连接对象 ID。建议由 connected_object_find 返回结果直接使用。',
        },
        toolName: {
          type: 'string',
          description: '可选。只查看指定工具；不传则查看该对象全部工具。',
        },
      },
      required: ['objectId'],
    },
    group: 'connected_object_gateway',
  },
};

export const connectedObjectToolCallDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'connected_object_tool_call',
    description: '对连接对象发起工具调用（网关调用）。',
    parameters: {
      type: 'object',
      properties: {
        objectId: {
          type: 'string',
          description: '连接对象 ID。可选：未传时默认使用当前消息上下文的 connected_object。',
        },
        toolName: {
          type: 'string',
          description: '目标工具名。',
        },
        args: {
          type: 'object',
          description: '工具参数对象。',
          properties: {},
        },
      },
      required: ['toolName', 'args'],
    },
    group: 'connected_object_gateway',
  },
};

export const connectedObjectFindExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const result = (async () => {
    const service = connectedObjectServiceRef;
    if (!service) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_UNAVAILABLE');
    }

    const userId = (context.data as SessionToolContextData)?.userId;
    if (!userId) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_MISSING_USER');
    }

    const items = await service.discovery(userId, {
      query: typeof args?.query === 'string' ? args.query : undefined,
      objectType: typeof args?.objectType === 'string' ? args.objectType : undefined,
      states: Array.isArray(args?.states)
        ? args.states
            .map((item: unknown) => String(item))
            .filter((item: string) => ['online', 'stale', 'offline_pending_cleanup'].includes(item)) as any
        : undefined,
      limit: typeof args?.limit === 'number' ? args.limit : undefined,
    });

    return {
      success: true,
      total: items.length,
      items: items.map((item) => service.serializeObject(item)),
    };
  })();

  return {
    result,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('connected_object_find does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};

export const connectedObjectToolGuideExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const result = (async () => {
    const service = connectedObjectServiceRef;
    if (!service) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_UNAVAILABLE');
    }

    const userId = (context.data as SessionToolContextData)?.userId;
    if (!userId) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_MISSING_USER');
    }

    const objectId = resolveConnectedObjectIdFromContext(args, context);
    if (!objectId) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_INVALID_OBJECT_ID');
    }

    const toolName = typeof args?.toolName === 'string' ? args.toolName : undefined;
    return service.getToolGuide(userId, objectId, toolName);
  })();

  return {
    result,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('connected_object_tool_guide does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};

export const connectedObjectToolCallExecutor: ToolExecutor = (args, context, _onOutputStream, onViewSnapshot): ToolExecutorResult => {
  const result = (async () => {
    const service = connectedObjectServiceRef;
    if (!service) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_UNAVAILABLE');
    }

    const userId = (context.data as SessionToolContextData)?.userId;
    if (!userId) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_MISSING_USER');
    }

    const objectId = resolveConnectedObjectIdFromContext(args, context);
    const toolName = typeof args?.toolName === 'string' ? args.toolName.trim() : '';
    const toolArgs = args?.args && typeof args.args === 'object' ? args.args : {};

    if (!objectId || !toolName) {
      throw new Error('CONNECTED_OBJECT_GATEWAY_INVALID_CALL_ARGS');
    }

    if (context.toolCallId && onViewSnapshot) {
      onViewSnapshot({
        feature: 'tool_invocation',
        callId: context.toolCallId,
        toolName: 'connected_object_tool_call',
        args: {
          objectId,
          toolName,
          args: toolArgs,
        },
      });
    }

    return service.callTool(userId, objectId, {
      toolName,
      args: toolArgs as Record<string, unknown>,
    }, {
      callId: context.toolCallId,
    });
  })();

  return {
    result,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('connected_object_tool_call does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};
