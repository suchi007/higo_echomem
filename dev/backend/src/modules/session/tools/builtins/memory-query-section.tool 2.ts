import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';
import { MessageService } from '../../message.service';

interface MemoryQueryArgs {
  targetSeq?: number;
  targetSubSeq?: number;
  queryType: 'section_raw' | 'summary' | 'seq_page' | 'seq_outline';
  pageSize?: number;
  cursorBeforeSeq?: number;
  cursorAfterSeq?: number;
  includeStats?: boolean;
  includeSummaryMeta?: boolean;
  includeToolMeta?: boolean;
}

function formatAnchor(anchor?: { seq: number; subSeq: number }): string {
  if (!anchor) {
    return 'none';
  }
  return `${anchor.seq}.${anchor.subSeq}`;
}

function formatSeqAnchor(anchor?: { seq: number }): string {
  if (!anchor) {
    return 'none';
  }
  return `${anchor.seq}`;
}

let messageServiceRef: MessageService | null = null;

export function setMemoryQueryMessageService(service: MessageService): void {
  messageServiceRef = service;
}

export const memoryQuerySectionDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'memory_query_section',
    description: '查询记忆结构或 section 内容。支持 section_raw/summary 精确定位，也支持 seq_page/seq_outline 结构化回顾。',
    parameters: {
      type: 'object',
      properties: {
        queryType: {
          type: 'string',
          enum: ['section_raw', 'summary', 'seq_page', 'seq_outline'],
          description: '查询类型。section_raw/summary 用于精确 section 查询；seq_page 查询 seq 分页目录；seq_outline 查询某个 seq 的 subSeq/type/summary 结构。',
        },
        targetSeq: {
          type: 'integer',
          description: '目标 seq。section_raw/summary/seq_outline 必填。',
        },
        targetSubSeq: {
          type: 'integer',
          description: '目标 section 的 subSeq。section_raw/summary 必填。',
        },
        pageSize: {
          type: 'integer',
          description: 'seq_page 分页大小，默认 20，范围 1~100。',
        },
        cursorBeforeSeq: {
          type: 'integer',
          description: 'seq_page 游标：查询更旧 seq（seq < cursorBeforeSeq）。',
        },
        cursorAfterSeq: {
          type: 'integer',
          description: 'seq_page 游标：查询更新 seq（seq > cursorAfterSeq）。',
        },
        includeStats: {
          type: 'boolean',
          description: 'seq_page 是否包含 section 统计信息，默认 true。',
        },
        includeSummaryMeta: {
          type: 'boolean',
          description: 'seq_outline 是否包含 summary 元信息，默认 true。',
        },
        includeToolMeta: {
          type: 'boolean',
          description: 'seq_outline 是否包含 tool 元信息，默认 true。',
        },
      },
      required: ['queryType'],
    },
    group: 'memory_state',
  },
};

export const memoryQuerySectionExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!messageServiceRef) {
      throw new Error('MEMORY_QUERY_FAILED: message service unavailable');
    }

    const {
      targetSeq,
      targetSubSeq,
      queryType,
      pageSize,
      cursorBeforeSeq,
      cursorAfterSeq,
      includeStats,
      includeSummaryMeta,
      includeToolMeta,
    } = args as MemoryQueryArgs;

    if (!['section_raw', 'summary', 'seq_page', 'seq_outline'].includes(queryType)) {
      throw new Error('MEMORY_INVALID_QUERY_TYPE: queryType must be section_raw, summary, seq_page, or seq_outline');
    }

    if (queryType === 'seq_page') {
      const effectivePageSize = pageSize ?? 20;
      if (!Number.isInteger(effectivePageSize) || effectivePageSize < 1 || effectivePageSize > 100) {
        throw new Error('MEMORY_INVALID_PAGE_SIZE: pageSize must be an integer between 1 and 100');
      }
      if (cursorBeforeSeq !== undefined && (!Number.isInteger(cursorBeforeSeq) || cursorBeforeSeq < 1)) {
        throw new Error('MEMORY_INVALID_CURSOR: cursorBeforeSeq must be an integer >= 1');
      }
      if (cursorAfterSeq !== undefined && (!Number.isInteger(cursorAfterSeq) || cursorAfterSeq < 1)) {
        throw new Error('MEMORY_INVALID_CURSOR: cursorAfterSeq must be an integer >= 1');
      }
      if (cursorBeforeSeq !== undefined && cursorAfterSeq !== undefined) {
        throw new Error('MEMORY_INVALID_CURSOR: cursorBeforeSeq and cursorAfterSeq cannot both be set');
      }

      const page = await messageServiceRef.listSeqPageByContext(
        context.sessionId,
        context.contextPath,
        {
          pageSize: effectivePageSize,
          cursorBeforeSeq,
          cursorAfterSeq,
          includeStats: includeStats !== false,
        },
      );

      return {
        success: true,
        queryType,
        page,
      };
    }

    if (queryType === 'seq_outline') {
      if (!Number.isInteger(targetSeq) || (targetSeq as number) < 1) {
        throw new Error('MEMORY_INVALID_RANGE: targetSeq must be an integer >= 1');
      }

      const outline = await messageServiceRef.getSeqOutline(
        context.sessionId,
        context.contextPath,
        targetSeq as number,
        {
          includeSummaryMeta: includeSummaryMeta !== false,
          includeToolMeta: includeToolMeta !== false,
        },
      );

      if (!outline) {
        const adjacent = await messageServiceRef.findAdjacentMessageSeqAnchors(
          context.sessionId,
          context.contextPath,
          targetSeq as number,
        );
        throw new Error(
          `MEMORY_SEQ_NOT_FOUND: target=${targetSeq}; prev=${formatSeqAnchor(adjacent.previous)}; next=${formatSeqAnchor(adjacent.next)}`,
        );
      }

      return {
        success: true,
        queryType,
        outline,
      };
    }

    if (!Number.isInteger(targetSeq) || !Number.isInteger(targetSubSeq)) {
      throw new Error('MEMORY_INVALID_RANGE: targetSeq/targetSubSeq must be integers');
    }
    if ((targetSeq as number) < 1 || (targetSubSeq as number) < 1) {
      throw new Error('MEMORY_INVALID_RANGE: targetSeq/targetSubSeq must be >= 1');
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