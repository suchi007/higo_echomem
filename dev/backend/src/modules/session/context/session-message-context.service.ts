import { Injectable } from '@nestjs/common';
import { ToolPolicyService } from '../tools';

interface ClientContextLocation {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAtIso?: string;
}

interface ClientContextPayload {
  timezone?: string;
  localTimeIso?: string;
  utcOffsetMinutes?: number;
  locale?: string;
  languages?: string[];
  platform?: string;
  location?: ClientContextLocation;
}

interface ContextTargetSnapshot {
  target?: string;
  seq?: number;
  subSeq?: number;
}

interface SeqSubSeqPoint {
  seq: number;
  subSeq: number;
}

interface SeqSubSeqRange {
  fromSeq: number;
  fromSubSeq: number;
  toSeq: number;
  toSubSeq: number;
}

function compareSeqSubSeq(a: SeqSubSeqPoint, b: SeqSubSeqPoint): number {
  if (a.seq !== b.seq) {
    return a.seq - b.seq;
  }
  return a.subSeq - b.subSeq;
}

function isPointCoveredByRange(point: SeqSubSeqPoint, range: SeqSubSeqRange): boolean {
  const fromCmp = compareSeqSubSeq(point, { seq: range.fromSeq, subSeq: range.fromSubSeq });
  const toCmp = compareSeqSubSeq(point, { seq: range.toSeq, subSeq: range.toSubSeq });
  return fromCmp >= 0 && toCmp <= 0;
}

function isPointCoveredByAnyRange(point: SeqSubSeqPoint, ranges: SeqSubSeqRange[]): boolean {
  return ranges.some((range) => isPointCoveredByRange(point, range));
}

function pointsToRange(points: SeqSubSeqPoint[]): SeqSubSeqRange | undefined {
  if (points.length === 0) {
    return undefined;
  }

  const sorted = [...points].sort(compareSeqSubSeq);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    fromSeq: first.seq,
    fromSubSeq: first.subSeq,
    toSeq: last.seq,
    toSubSeq: last.subSeq,
  };
}

@Injectable()
export class SessionMessageContextService {
  constructor(private readonly toolPolicyService: ToolPolicyService) {}

  private toToolArgsString(toolargs: unknown): string {
    return typeof toolargs === 'string'
      ? toolargs
      : JSON.stringify(toolargs || {});
  }

  private isValidJsonString(input: string): boolean {
    try {
      JSON.parse(input);
      return true;
    } catch {
      return false;
    }
  }

  latestPointString(points: SeqSubSeqPoint[]): string {
    if (points.length === 0) {
      return 'none';
    }
    const sorted = [...points].sort(compareSeqSubSeq);
    const latest = sorted[sorted.length - 1];
    return `${latest.seq}.${latest.subSeq}`;
  }

  headToPointString(points: SeqSubSeqPoint[]): string {
    const latest = this.latestPointString(points);
    return latest === 'none' ? 'none' : `head-${latest}`;
  }

  toRangeString(range?: SeqSubSeqRange): string {
    if (!range) {
      return 'none';
    }
    return `${range.fromSeq}.${range.fromSubSeq}-${range.toSeq}.${range.toSubSeq}`;
  }

  toRangeStringFromPoints(points: SeqSubSeqPoint[]): string {
    return this.toRangeString(pointsToRange(points));
  }

  parseUsermsg(usermsg: string): { content?: string; images?: string[] } {
    try {
      const parsed = JSON.parse(usermsg);
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed;
      }
    } catch {
      // Not JSON, keep raw content.
    }
    return { content: usermsg };
  }

  toUserMessage(content: string, images: string[]): any {
    if (!images || images.length === 0) {
      return { role: 'user', content };
    }

    return {
      role: 'user',
      content: [
        { type: 'text', text: content },
        ...images.map((img: string) => ({ type: 'image_url', image_url: { url: img } })),
      ],
    };
  }

  buildClientContextPrompt(
    clientContext?: ClientContextPayload,
    targetSnapshot?: string | ContextTargetSnapshot,
    contextPath?: string,
    currentConnectedObjectId?: string,
    currentConnectedObjectOperationSummary?: string,
  ): string | null {
    const hasClientContext = clientContext && typeof clientContext === 'object';
    const normalizedTargetSnapshot: ContextTargetSnapshot = typeof targetSnapshot === 'string'
      ? { target: targetSnapshot }
      : (targetSnapshot || {});
    const normalizedTarget = typeof normalizedTargetSnapshot.target === 'string'
      ? normalizedTargetSnapshot.target.trim().slice(0, 1024)
      : '';
    const normalizedContextPath = typeof contextPath === 'string' && contextPath.trim()
      ? contextPath.trim().slice(0, 255)
      : '/';
    const normalizedConnectedObjectId = typeof currentConnectedObjectId === 'string' && currentConnectedObjectId.trim()
      ? currentConnectedObjectId.trim().slice(0, 128)
      : '';
    const normalizedConnectedObjectOperationSummary = typeof currentConnectedObjectOperationSummary === 'string'
      ? currentConnectedObjectOperationSummary.replace(/\s+/g, ' ').trim().slice(0, 150)
      : '';

    const normalizeString = (value: unknown, maxLength = 120): string | undefined => {
      if (typeof value !== 'string') {
        return undefined;
      }
      const trimmed = value.trim();
      if (!trimmed) {
        return undefined;
      }
      return trimmed.slice(0, maxLength);
    };

    const lines: string[] = [];
    lines.push(`当前对话上下文路径(context_path)：${normalizedContextPath}`);

    const contextPathConstraint = this.toolPolicyService.buildContextPathConstraintLine(normalizedContextPath);
    if (contextPathConstraint) {
      lines.push(contextPathConstraint);
    }

    lines.push(`当前目标(context_target_update)：${normalizedTarget || '未设置。'}`);
    lines.push(`当前连接对象(connected_object)：${normalizedConnectedObjectId || '未设置。'}`);
    lines.push(`当前连接对象能力简介(connected_object_operation_summary)：${normalizedConnectedObjectOperationSummary || '未设置。'}`);

    lines.push('上下文环境信息：');

    const timezone = normalizeString(clientContext?.timezone, 64);
    if (timezone) {
      lines.push(`- 时区: ${timezone}`);
    }

    const localTimeIso = normalizeString(clientContext?.localTimeIso, 64);
    if (localTimeIso) {
      lines.push(`- 本地时间(ISO): ${localTimeIso}`);
    }

    if (typeof clientContext?.utcOffsetMinutes === 'number' && Number.isFinite(clientContext.utcOffsetMinutes)) {
      lines.push(`- UTC偏移(分钟): ${Math.trunc(clientContext.utcOffsetMinutes)}`);
    }

    const locale = normalizeString(clientContext?.locale, 64);
    if (locale) {
      lines.push(`- 语言: ${locale}`);
    }

    const languages = Array.isArray(clientContext?.languages)
      ? clientContext.languages
          .map((lang) => normalizeString(lang, 32))
          .filter((lang): lang is string => Boolean(lang))
          .slice(0, 10)
      : [];
    if (languages.length > 0) {
      lines.push(`- 语言偏好: ${languages.join(', ')}`);
    }

    const location = clientContext?.location;
    if (location && typeof location === 'object') {
      const { latitude, longitude, accuracyMeters, capturedAtIso } = location;
      if (typeof latitude === 'number' && Number.isFinite(latitude) && typeof longitude === 'number' && Number.isFinite(longitude)) {
        let locationLine = `- 位置: ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
        if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)) {
          locationLine += ` (精度约 ${Math.round(accuracyMeters)}m)`;
        }
        lines.push(locationLine);
      }

      const capturedAt = normalizeString(capturedAtIso, 64);
      if (capturedAt) {
        lines.push(`- 位置采集时间: ${capturedAt}`);
      }
    }

    lines.push('仅将以上信息用于理解上下文；缺失字段不要臆测。');
    return lines.join('\n');
  }

  appendContextEstimateHint(
    basePrompt: string,
    estimatedTokens: number,
    targetBudget: number,
    breakdown: {
      systemPrompt: number;
      toolPrompt: number;
      summarizedHistory: number;
      unsummarizedHistory: number;
      contextEnvironment: number;
      userMessage: number;
      summaryRange: string;
      summarizedLatestAnchor: string;
      summarizedPreviousAnchor: string;
      unsummarizedHistoryRange: string;
      memoryIncomplete: boolean;
      memoryMissingStart: string;
    },
  ): string {
    const cleanedPrompt = basePrompt
      .split('\n')
      .filter((line) => !line.startsWith('[CTX_BUDGET]'))
      .filter((line) => !line.startsWith('[CTX_ACTION]'))
      .filter((line) => !line.startsWith('[CTX_MEMORY_WARNING]'))
      .join('\n');

    const usageRatio = targetBudget > 0 ? estimatedTokens / targetBudget : 0;
    const usagePercent = Math.round(usageRatio * 100);
    const actionHint = this.toolPolicyService.buildContextBudgetActionHint(usageRatio);

    const lines: string[] = [];
    if (cleanedPrompt.trim()) {
      lines.push(cleanedPrompt);
    }
    lines.push(`[CTX_BUDGET] estimated_tokens=${estimatedTokens}; target_budget=${targetBudget}; usage=${usagePercent}%`);
    lines.push(
      `[CTX_BUDGET_PARTS] system_prompt=${breakdown.systemPrompt}; tool_prompt=${breakdown.toolPrompt}; `
      + `summary=${breakdown.summarizedHistory}; unsummarized_history=${breakdown.unsummarizedHistory}; `
      + `context_environment=${breakdown.contextEnvironment}; user_message=${breakdown.userMessage}`,
    );
    lines.push(
      `[CTX_HISTORY_RANGE] summary_range=${breakdown.summaryRange}; `
      + `unsummarized_history_range=${breakdown.unsummarizedHistoryRange}`,
    );
    lines.push(
      `[CTX_MEMORY_RELATION] latest_compressed_at=${breakdown.summarizedLatestAnchor}; `
      + `previous_compressed_at=${breakdown.summarizedPreviousAnchor}; `
      + 'rule=coverage means latest_compressed_at and all earlier sections; '
      + 'latest/previous are inclusion relation, not segmented ranges',
    );
    if (breakdown.memoryIncomplete) {
      lines.push(
        `[CTX_MEMORY_WARNING] 记忆不完整：上下文预算已耗尽，未回溯到 summary 锚点；missing_from=${breakdown.memoryMissingStart}`,
      );
    }
    lines.push(`[CTX_ACTION] ${actionHint}`);
    return lines.join('\n');
  }

  sanitizeContextEnvironmentPrompt(rawPrompt: string): string {
    const markerPattern = /^\[CTX_[A-Z0-9_]+\]/;
    const stripped = rawPrompt
      .split('\n')
      .filter((line) => !markerPattern.test(line.trim()))
      .join('\n')
      .trim();

    return stripped;
  }

  resolveRoundMissingStartPoint(msg: any): SeqSubSeqPoint {
    const seq = Number.isInteger(msg?.seq) ? Number(msg.seq) : -1;
    const sections = Array.isArray(msg?.sections) ? msg.sections : [];
    const subSeqs = sections
      .map((section: any) => (Number.isInteger(section?.subSeq) ? Number(section.subSeq) : null))
      .filter((subSeq: number | null): subSeq is number => subSeq !== null);
    const subSeq = subSeqs.length > 0 ? Math.min(...subSeqs) : 0;

    return { seq, subSeq };
  }

  buildHistoricalToolContent(section: any): string {
    if (section.toolrsp) {
      return typeof section.toolrsp === 'string'
        ? section.toolrsp
        : JSON.stringify(section.toolrsp);
    }

    const fallback = {
      success: false,
      error_code: section.toolExecutionState === 'error' ? 'TOOL_EXECUTION_ERROR' : 'TOOL_RESULT_MISSING',
      error_message: section.error || 'Tool result unavailable, fallback injected from section state.',
      tool_name: section.toolname,
      state: section.toolExecutionState || 'error',
      seq: section.parentSeq,
      sub_seq: section.subSeq,
    };
    return JSON.stringify(fallback);
  }

  buildHistoricalRound(msg: any): {
    messages: any[];
    summaryMessages: any[];
    unsummarizedMessages: any[];
    summaryAnchors: SeqSubSeqPoint[];
    summaryCoverageRanges: SeqSubSeqRange[];
    summaryPrevAnchors: SeqSubSeqPoint[];
    unsummarizedAnchors: SeqSubSeqPoint[];
    hitMemorySummary: boolean;
  } {
    const roundMessages: any[] = [];
    const summaryMessages: any[] = [];
    const unsummarizedMessages: any[] = [];
    const summaryAnchors: SeqSubSeqPoint[] = [];
    const summaryCoverageRanges: SeqSubSeqRange[] = [];
    const summaryPrevAnchors: SeqSubSeqPoint[] = [];
    const unsummarizedAnchors: SeqSubSeqPoint[] = [];
    const coveredRanges: SeqSubSeqRange[] = [];
    let hitMemorySummary = false;
    let pendingReasoning = '';
    let pendingReasoningSubSeq: number | null = null;

    const usermsgData = this.parseUsermsg(msg.usermsg);
    const userMessage = this.toUserMessage(usermsgData.content || msg.usermsg, usermsgData.images || []);
    const sections = Array.isArray(msg.sections)
      ? [...msg.sections].sort((a, b) => (a.subSeq || 0) - (b.subSeq || 0))
      : [];

    const attachPendingReasoning = (assistantMessage: any): any => {
      if (pendingReasoning) {
        assistantMessage.reasoning_content = pendingReasoning;
        pendingReasoning = '';
        pendingReasoningSubSeq = null;
      }
      return assistantMessage;
    };

    for (const section of sections) {
      if (section.memorySummaryText) {
        const coverageRange: SeqSubSeqRange = {
          fromSeq: Number.isInteger(section.memoryRangeFromSeq) ? section.memoryRangeFromSeq : msg.seq,
          fromSubSeq: Number.isInteger(section.memoryRangeFromSubSeq) ? section.memoryRangeFromSubSeq : section.subSeq,
          toSeq: Number.isInteger(section.memoryRangeToSeq) ? section.memoryRangeToSeq : msg.seq,
          toSubSeq: Number.isInteger(section.memoryRangeToSubSeq) ? section.memoryRangeToSubSeq : section.subSeq,
        };
        const summaryMessage = {
          role: 'assistant',
          content: section.memorySummaryText,
        };
        roundMessages.push(summaryMessage);
        summaryMessages.push(summaryMessage);
        summaryAnchors.push({ seq: msg.seq, subSeq: section.subSeq });
        summaryCoverageRanges.push(coverageRange);
        coveredRanges.push(coverageRange);
        if (Number.isInteger(section.memoryPrevSummarySeq) && Number.isInteger(section.memoryPrevSummarySubSeq)) {
          summaryPrevAnchors.push({
            seq: section.memoryPrevSummarySeq,
            subSeq: section.memoryPrevSummarySubSeq,
          });
        }
        hitMemorySummary = true;
        continue;
      }

      const point = { seq: msg.seq, subSeq: section.subSeq };
      if (isPointCoveredByAnyRange(point, coveredRanges)) {
        continue;
      }

      if (section.type === 'reasoning' && section.reasoning) {
        pendingReasoning += section.reasoning;
        if (pendingReasoningSubSeq === null) {
          pendingReasoningSubSeq = section.subSeq;
        }
        continue;
      }

      if (section.type === 'content' && section.content) {
        const assistantMessage = attachPendingReasoning({ role: 'assistant', content: section.content });
        roundMessages.push(assistantMessage);
        unsummarizedMessages.push(assistantMessage);
        unsummarizedAnchors.push({ seq: msg.seq, subSeq: section.subSeq });
        continue;
      }

      if (section.type === 'tool' && section.toolname && section.toolCallId) {
        const toolArgsStr = this.toToolArgsString(section.toolargs);
        // Skip malformed historical tool_calls: provider rejects non-JSON function.arguments.
        if (!this.isValidJsonString(toolArgsStr)) {
          continue;
        }

        const toolCallMessage = attachPendingReasoning({
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: section.toolCallId,
            type: 'function',
            function: {
              name: section.toolname,
              arguments: toolArgsStr,
            },
          }],
        });
        const toolResultMessage = {
          role: 'tool',
          tool_call_id: section.toolCallId,
          content: this.buildHistoricalToolContent(section),
        };

        roundMessages.push(toolCallMessage);
        roundMessages.push(toolResultMessage);
        unsummarizedMessages.push(toolCallMessage);
        unsummarizedMessages.push(toolResultMessage);
        unsummarizedAnchors.push({ seq: msg.seq, subSeq: section.subSeq });
      }
    }

    if (pendingReasoning) {
      const orphanReasoningMessage = {
        role: 'assistant',
        content: '',
        reasoning_content: pendingReasoning,
      };
      roundMessages.push(orphanReasoningMessage);
      unsummarizedMessages.push(orphanReasoningMessage);
      unsummarizedAnchors.push({
        seq: msg.seq,
        subSeq: pendingReasoningSubSeq ?? 0,
      });
    }

    roundMessages.unshift(userMessage);
    unsummarizedMessages.unshift(userMessage);

    return {
      messages: roundMessages,
      summaryMessages,
      unsummarizedMessages,
      summaryAnchors,
      summaryCoverageRanges,
      summaryPrevAnchors,
      unsummarizedAnchors,
      hitMemorySummary,
    };
  }

  buildLatestToolCompensation(
    historicalMessages: any[],
  ): { toolCallId: string; messages: any[] } | null {
    if (!historicalMessages.length) {
      return null;
    }

    const latest = historicalMessages[historicalMessages.length - 1];
    const sections = Array.isArray(latest.sections) ? latest.sections : [];
    if (!sections.length) {
      return null;
    }

    const latestTool = [...sections]
      .reverse()
      .find((section) => {
        if (!(section.type === 'tool' && section.toolname && section.toolCallId)) {
          return false;
        }
        const toolArgsStr = this.toToolArgsString(section.toolargs);
        return this.isValidJsonString(toolArgsStr);
      });

    if (!latestTool) {
      return null;
    }

    const toolArgsStr = this.toToolArgsString(latestTool.toolargs);
    const latestToolSubSeq = Number.isInteger(latestTool.subSeq) ? latestTool.subSeq : Number.MAX_SAFE_INTEGER;
    const latestReasoningBeforeTool = [...sections]
      .filter((section) => (
        section?.type === 'reasoning'
        && typeof section?.reasoning === 'string'
        && section.reasoning.length > 0
        && Number.isInteger(section?.subSeq)
        && Number(section.subSeq) <= latestToolSubSeq
      ))
      .sort((a, b) => Number(b.subSeq) - Number(a.subSeq))[0];

    const assistantToolCallMessage = {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: latestTool.toolCallId,
        type: 'function',
        function: {
          name: latestTool.toolname,
          arguments: toolArgsStr,
        },
      }],
      ...(latestReasoningBeforeTool
        ? { reasoning_content: latestReasoningBeforeTool.reasoning }
        : {}),
    };

    if (latestTool.toolrsp) {
      return {
        toolCallId: latestTool.toolCallId,
        messages: [
          assistantToolCallMessage,
          {
            role: 'tool',
            tool_call_id: latestTool.toolCallId,
            content: typeof latestTool.toolrsp === 'string'
              ? latestTool.toolrsp
              : JSON.stringify(latestTool.toolrsp),
          },
        ],
      };
    }

    const fallback = {
      success: false,
      error_code: latestTool.toolExecutionState === 'error' ? 'TOOL_EXECUTION_ERROR' : 'TOOL_RESULT_MISSING',
      error_message: latestTool.error || 'Tool result unavailable, fallback injected from latest section state.',
      tool_name: latestTool.toolname,
      state: latestTool.toolExecutionState || 'error',
      seq: latestTool.parentSeq,
      sub_seq: latestTool.subSeq,
    };

    return {
      toolCallId: latestTool.toolCallId,
      messages: [
        assistantToolCallMessage,
        {
          role: 'tool',
          tool_call_id: latestTool.toolCallId,
          content: JSON.stringify(fallback),
        },
      ],
    };
  }

  historyContainsToolCall(messages: any[], toolCallId: string): boolean {
    return messages.some((msg) => Array.isArray(msg?.tool_calls)
      && msg.tool_calls.some((call: any) => call?.id === toolCallId));
  }
}
