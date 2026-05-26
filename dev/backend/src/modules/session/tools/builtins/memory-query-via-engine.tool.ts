import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';
import { SessionMemoryEngineService } from '../../session-memory-engine.service';

type MemoryEngineQueryAction = 'help' | 'query';

interface MemoryQueryViaEngineArgs {
  action: MemoryEngineQueryAction;
  query?: Record<string, unknown>;
}

let sessionMemoryEngineServiceRef: SessionMemoryEngineService | null = null;

export function setMemoryQueryViaEngineService(service: SessionMemoryEngineService): void {
  sessionMemoryEngineServiceRef = service;
}

export const memoryQueryViaEngineDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'memory_query_via_engine',
    description: '通过会话记忆引擎插件查询语法帮助或执行记忆检索。action=help 获取语法说明，action=query 执行查询。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['help', 'query'],
          description: 'help=查询插件支持的 query 语法；query=执行实际查询。',
        },
        query: {
          type: 'object',
          description: 'action=query 时必填。query 对象结构完全由插件定义，平台仅透传。',
        },
      },
      required: ['action'],
    },
    group: 'memory_state',
  },
};

export const memoryQueryViaEngineExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!sessionMemoryEngineServiceRef) {
      throw new Error('MEMORY_ENGINE_QUERY_FAILED: memory engine service unavailable');
    }

    const {
      action,
      query,
    } = args as MemoryQueryViaEngineArgs;

    if (action !== 'help' && action !== 'query') {
      throw new Error('MEMORY_ENGINE_QUERY_FAILED: action must be help or query');
    }

    const config = await sessionMemoryEngineServiceRef.getConfig(context.sessionId);
    if (!config.enabled || !config.endpoint) {
      throw new Error('MEMORY_ENGINE_QUERY_UNAVAILABLE: custom memory engine is not enabled for current session');
    }

    if (
      action === 'query'
      && (!query || typeof query !== 'object' || Array.isArray(query))
    ) {
      throw new Error('MEMORY_ENGINE_QUERY_FAILED: query object is required when action=query');
    }

    return sessionMemoryEngineServiceRef.queryMemoryByEngine({
      endpoint: config.endpoint,
      sessionId: context.sessionId,
      contextPath: context.contextPath,
      seq: context.seq,
      subSeq: 0,
      action,
      queryPayload: action === 'query' ? query : undefined,
      timeoutMs: 8000,
    });
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('memory_query_via_engine does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};