import { ToolDefinition, ToolExecutor, ToolExecutorResult, ToolViewSnapshotPayload } from '../tool.types';
import { MessageService } from '../../message.service';

interface MemorySummarizeArgs {
  purpose: string;
  targetSeq: number;
  targetSubSeq: number;
  summary: string;
  reason: string;
}

function formatAnchor(anchor?: { seq: number; subSeq: number }): string {
  if (!anchor) {
    return 'none';
  }
  return `${anchor.seq}.${anchor.subSeq}`;
}

let messageServiceRef: MessageService | null = null;

export function setMemorySummarizeMessageService(service: MessageService): void {
  messageServiceRef = service;
}

export const memorySummarizeToSectionDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'memory_summarize_to_section',
    description: '生成并写入目标 section 的记忆摘要；摘要覆盖语义为前缀连续覆盖：从上一记忆锚点覆盖终点到当前目标 section（含目标）。新的摘要正文必须语义包含上一记忆锚点已覆盖的信息，以保持截至当前终点的整体前缀摘要语义。TOOLRSP仅返回元数据，摘要正文输出到 view snapshot。',
    parameters: {
      type: 'object',
      properties: {
        purpose: {
          type: 'string',
          description: '本次调用目的摘要（用于前端工具卡标题）。',
          maxLength: 20,
        },
        targetSeq: {
          type: 'integer',
          description: '范围压缩终点的消息 seq（包含该终点 section）。',
        },
        targetSubSeq: {
          type: 'integer',
          description: '范围压缩终点的 section subSeq（包含该终点 section）。',
        },
        reason: {
          type: 'string',
          description: '触发摘要的原因说明。',
          maxLength: 200,
        },
        summary: {
          type: 'string',
          description: '摘要正文（重写目标锚点摘要正文；正文需语义包含上一记忆锚点覆盖内容）。',
          maxLength: 12000,
        },
      },
      required: ['purpose', 'targetSeq', 'targetSubSeq', 'summary', 'reason'],
    },
    group: 'memory_state',
  },
};

export const memorySummarizeToSectionExecutor: ToolExecutor = (
  args,
  context,
  _onOutputStream,
  onViewSnapshot,
): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!messageServiceRef) {
      throw new Error('MEMORY_WRITE_FAILED: message service unavailable');
    }

    const {
      purpose,
      targetSeq,
      targetSubSeq,
      summary,
      reason,
    } = args as MemorySummarizeArgs;
    if (!Number.isInteger(targetSeq) || !Number.isInteger(targetSubSeq)) {
      throw new Error('MEMORY_INVALID_RANGE: targetSeq/targetSubSeq must be integers');
    }

    if (typeof purpose !== 'string' || !purpose.trim()) {
      throw new Error('MEMORY_INVALID_PURPOSE: purpose must be a non-empty string');
    }

    if (typeof reason !== 'string' || !reason.trim()) {
      throw new Error('MEMORY_INVALID_REASON: reason must be a non-empty string');
    }

    if (typeof summary !== 'string' || !summary.trim()) {
      throw new Error('MEMORY_INVALID_SUMMARY: summary must be a non-empty string');
    }

    const { messages } = await messageServiceRef.getMessages(
      context.sessionId,
      undefined,
      context.contextPath,
      'after_tail',
      200,
    );

    const targetMsg = messages.find((msg) => msg.seq === targetSeq);
    if (!targetMsg) {
      const adjacent = await messageServiceRef.findAdjacentSectionAnchors(
        context.sessionId,
        context.contextPath,
        targetSeq,
        targetSubSeq,
      );
      throw new Error(
        `MEMORY_TARGET_NOT_FOUND: target message not found (target=${targetSeq}.${targetSubSeq}; prev=${formatAnchor(adjacent.previous)}; next=${formatAnchor(adjacent.next)})`,
      );
    }

    const targetSection = (targetMsg.sections || []).find((section) => section.subSeq === targetSubSeq);
    if (!targetSection) {
      const adjacent = await messageServiceRef.findAdjacentSectionAnchors(
        context.sessionId,
        context.contextPath,
        targetSeq,
        targetSubSeq,
      );
      throw new Error(
        `MEMORY_TARGET_NOT_FOUND: target section not found (target=${targetSeq}.${targetSubSeq}; prev=${formatAnchor(adjacent.previous)}; next=${formatAnchor(adjacent.next)})`,
      );
    }

    const targetSectionEntity = await messageServiceRef.getSection(
      context.sessionId,
      context.contextPath,
      targetSeq,
      targetSubSeq,
    );
    if (!targetSectionEntity) {
      throw new Error(
        `MEMORY_TARGET_NOT_FOUND: target section not found (target=${targetSeq}.${targetSubSeq})`,
      );
    }

    const prevSummaries = await messageServiceRef.findNearestMemorySummaryBefore(
      context.sessionId,
      context.contextPath,
      targetSeq,
      targetSubSeq,
      1,
    );

    const previous = prevSummaries[0];
    const normalizedProvidedSummary = summary.trim().slice(0, 12000);
    const summaryText = normalizedProvidedSummary;
    const summarySource: 'auto' | 'manual' = 'manual';

    const currentRevision = Number.isInteger(targetSectionEntity.memoryRevision)
      ? Number(targetSectionEntity.memoryRevision)
      : 0;
    const revision = currentRevision + 1;

    await messageServiceRef.saveSectionMemorySummary(
      context.sessionId,
      context.contextPath,
      targetSeq,
      targetSubSeq,
      {
        summaryText,
        rangeFromSeq: previous?.memoryRangeToSeq ?? 1,
        rangeFromSubSeq: previous?.memoryRangeToSubSeq ?? 0,
        rangeToSeq: targetSeq,
        rangeToSubSeq: targetSubSeq,
        prevSummarySeq: previous?.parentSeq,
        prevSummarySubSeq: previous?.subSeq,
        revision,
        source: summarySource,
      },
    );

    const snapshotPayload: ToolViewSnapshotPayload = {
      feature: 'content_snapshot',
      mime: 'text/plain',
      content: summaryText,
      meta: {
        kind: 'memory_summary',
        target_seq: targetSeq,
        target_sub_seq: targetSubSeq,
        revision,
        source: summarySource,
      },
    };
    onViewSnapshot?.(snapshotPayload);

    const estimatedInput = Math.ceil(summaryText.length / 2.4);
    const estimatedOutput = Math.ceil(summaryText.length / 3.0);
    const budget = Math.max(estimatedInput + estimatedOutput, 256);
    const operationType = previous
      ? (previous.parentSeq === targetSeq && previous.subSeq === targetSubSeq ? 'rewrite_anchor' : 'extend_prefix')
      : 'extend_prefix';

    return {
      success: true,
      written: true,
      compressionSemantics: 'prefix_head_to_target',
      coverage: {
        mode: 'prefix',
        from: { seq: 1, subSeq: 0, kind: 'head' },
        to: { seq: targetSeq, subSeq: targetSubSeq, kind: 'target' },
        inclusiveTarget: true,
        statement: 'summary represents the whole prefix from head to target',
      },
      target: { seq: targetSeq, subSeq: targetSubSeq },
      operation: {
        type: operationType,
        rewriteOnly: operationType === 'rewrite_anchor',
      },
      reusedPreviousSummaryAt: previous
        ? { seq: previous.parentSeq, subSeq: previous.subSeq }
        : undefined,
      revision,
      summarySource,
      estimatedTokens: {
        input: estimatedInput,
        output: estimatedOutput,
        budget,
      },
      stoppedBy: previous ? 'memory_hit' : 'history_start',
    };
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('memory_summarize_to_section does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};
