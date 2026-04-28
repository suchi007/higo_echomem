import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';
import { MessageService } from '../../message.service';

interface ContextTargetUpdateArgs {
  target: string;
  effectiveAtSeq?: number;
  scope?: 'current_context' | 'subtree';
}

let messageServiceRef: MessageService | null = null;

export function setContextTargetUpdateMessageService(service: MessageService): void {
  messageServiceRef = service;
}

export const contextTargetUpdateDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'context_target_update',
    description: '更新当前 context_path 的目标快照。该工具仅负责目标，不处理记忆摘要。',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: '目标文本，必填且非空。',
          maxLength: 1024,
        },
        effectiveAtSeq: {
          type: 'integer',
          description: '可选生效消息 seq；默认当前 context 的最新 seq。',
        },
        scope: {
          type: 'string',
          description: '更新范围：current_context(当前路径) 或 subtree(当前路径及子路径)。',
          enum: ['current_context', 'subtree'],
        },
      },
      required: ['target'],
    },
    group: 'memory_state',
  },
};

export const contextTargetUpdateExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!messageServiceRef) {
      throw new Error('TARGET_UPDATE_FAILED: message service unavailable');
    }

    const {
      target,
      effectiveAtSeq,
      scope = 'current_context',
    } = args as ContextTargetUpdateArgs;

    const normalizedTarget = typeof target === 'string' ? target.trim() : '';
    if (!normalizedTarget) {
      throw new Error('TARGET_INVALID_PARAM: target must be non-empty string');
    }

    if (scope !== 'current_context') {
      throw new Error('TARGET_SCOPE_UNSUPPORTED: only current_context is supported in this phase');
    }

    const resolvedSeq = Number.isInteger(effectiveAtSeq)
      ? Number(effectiveAtSeq)
      : await messageServiceRef.getLatestSeqByContext(context.sessionId, context.contextPath);

    if (!Number.isInteger(resolvedSeq) || resolvedSeq <= 0) {
      throw new Error('TARGET_UPDATE_FAILED: no message found for current context');
    }

    await messageServiceRef.updateMessageTarget(
      context.sessionId,
      context.contextPath,
      resolvedSeq,
      normalizedTarget.slice(0, 1024),
    );

    return {
      success: true,
      contextPath: context.contextPath,
      effectiveAtSeq: resolvedSeq,
      target: normalizedTarget.slice(0, 1024),
      targetLength: normalizedTarget.length,
      scope: 'current_context',
    };
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('context_target_update does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};
