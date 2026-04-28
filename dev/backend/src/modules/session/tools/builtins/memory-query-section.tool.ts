import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';
import { MessageService } from '../../message.service';

interface MemoryQueryArgs {
  targetSeq: number;
  targetSubSeq: number;
  queryType: 'section_raw' | 'summary';
}

function formatAnchor(anchor?: { seq: number; subSeq: number }): string {
  if (!anchor) {
    return 'none';
  }
  return `${anchor.seq}.${anchor.subSeq}`;
}

let messageServiceRef: MessageService | null = null;

export function setMemoryQueryMessageService(service: MessageService): void {
  messageServiceRef = service;
}

export const memoryQuerySectionDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'memory_query_section',
    description: '按给定 targetSeq/targetSubSeq 精确查询对应 section 的原始内容或该 section 携带的 summary 内容。',
    parameters: {
      type: 'object',
      properties: {
        targetSeq: {
          type: 'integer',
          description: '目标 section 所在消息的 seq。',
        },
        targetSubSeq: {
          type: 'integer',
          description: '目标 section 的 subSeq。',
        },
        queryType: {
          type: 'string',
          enum: ['section_raw', 'summary'],
          description: '查询类型。section_raw 返回该 section 的原始字段；summary 返回该 section 当前携带的 summary 字段。',
        },
      },
      required: ['targetSeq', 'targetSubSeq', 'queryType'],
    },
    group: 'memory_state',
  },
};

export const memoryQuerySectionExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!messageServiceRef) {
      throw new Error('MEMORY_QUERY_FAILED: message service unavailable');
    }

    const { targetSeq, targetSubSeq, queryType } = args as MemoryQueryArgs;
    if (!Number.isInteger(targetSeq) || !Number.isInteger(targetSubSeq)) {
      throw new Error('MEMORY_INVALID_RANGE: targetSeq/targetSubSeq must be integers');
    }
    if ((targetSeq as number) < 1 || (targetSubSeq as number) < 1) {
      throw new Error('MEMORY_INVALID_RANGE: targetSeq/targetSubSeq must be >= 1');
    }
    if (queryType !== 'section_raw' && queryType !== 'summary') {
      throw new Error('MEMORY_INVALID_QUERY_TYPE: queryType must be section_raw or summary');
    }

    const row = await messageServiceRef.getSection(
      context.sessionId,
      context.contextPath,
      targetSeq as number,
      targetSubSeq as number,
    );
    if (!row) {
      const adjacent = await messageServiceRef.findAdjacentSectionAnchors(
        context.sessionId,
        context.contextPath,
        targetSeq as number,
        targetSubSeq as number,
      );
      throw new Error(
        `MEMORY_SECTION_NOT_FOUND: target=${targetSeq}.${targetSubSeq}; prev=${formatAnchor(adjacent.previous)}; next=${formatAnchor(adjacent.next)}`,
      );
    }

    const anchor = {
      seq: row.parentSeq,
      subSeq: row.subSeq,
    };

    if (row.type === 'reasoning') {
      return {
        success: false,
        anchor,
        queryType,
        rejected: true,
        reason: 'reasoning_not_in_memory',
        message: 'reasoning不在记忆中',
      };
    }

    if (queryType === 'section_raw') {
      return {
        success: true,
        anchor,
        queryType,
        section: {
          type: row.type,
          completed: row.completed,
          reasoning: row.reasoning || undefined,
          content: row.content || undefined,
          toolname: row.toolname || undefined,
          toolCallId: row.toolCallId || undefined,
          toolargs: row.toolargs || undefined,
          argsReady: row.argsReady,
          toolrsp: row.toolrsp || undefined,
          viewState: row.viewState || undefined,
          viewStateEventId: row.viewStateEventId ?? undefined,
          toolExecutionState: row.toolExecutionState || undefined,
          error: row.error || undefined,
          createdAt: row.createdAt?.toISOString(),
          updatedAt: row.updatedAt?.toISOString(),
        },
      };
    }

    return {
      success: true,
      anchor,
      queryType,
      summary: {
        text: row.memorySummaryText || undefined,
        range: {
          fromSeq: row.memoryRangeFromSeq ?? undefined,
          fromSubSeq: row.memoryRangeFromSubSeq ?? undefined,
          toSeq: row.memoryRangeToSeq ?? undefined,
          toSubSeq: row.memoryRangeToSubSeq ?? undefined,
        },
        prevSummaryAt: row.memoryPrevSummarySeq !== undefined && row.memoryPrevSummarySubSeq !== undefined
          && Number.isInteger(row.memoryPrevSummarySeq)
          && Number.isInteger(row.memoryPrevSummarySubSeq)
          ? { seq: row.memoryPrevSummarySeq, subSeq: row.memoryPrevSummarySubSeq }
          : undefined,
        updatedAt: row.memoryUpdatedAt?.toISOString(),
        revision: Number.isInteger((row as any).memoryRevision) ? (row as any).memoryRevision : 1,
        source: (row as any).memorySource || undefined,
      },
    };
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('memory_query_section does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};