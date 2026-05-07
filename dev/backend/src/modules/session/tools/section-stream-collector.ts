export type SectionStreamEventType = 'create' | 'append' | 'update' | 'done' | 'error' | string;

export interface SectionStreamEventData {
  subSeq?: number;
  type?: 'reasoning' | 'content' | 'tool';
  completed?: boolean;
  reasoning?: string;
  content?: string;
  toolname?: string;
  toolargs?: string;
  tool_call_id?: string;
  argsReady?: boolean;
  toolrsp?: string;
  tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
}

interface SectionEntry {
  subSeq: number;
  type: 'reasoning' | 'content' | 'tool';
  text: string;
  completed: boolean;
  snapshotEmitted: boolean;
  toolName?: string;
  toolCallId?: string;
  toolArgs: string;
  toolResponse: string;
  toolExecutionState?: 'wait' | 'running' | 'error' | 'completed';
  argsReadySnapshotEmitted: boolean;
  resultSnapshotEmitted: boolean;
}

interface SubAgentConclusionPayload {
  conclusion?: unknown;
  summary?: unknown;
  action?: unknown;
}

export interface SectionCollectorResult {
  outputDelta?: string;
  snapshots: Array<{
    subSeq: number;
    type: 'reasoning' | 'content' | 'tool';
    mime: 'text/plain' | 'application/json';
    content: string;
    meta?: Record<string, unknown>;
  }>;
}

/**
 * Consume section-stream events and build per-section text snapshots.
 * The behavior mirrors frontend section event semantics: create initializes,
 * append extends, update(completed=true) closes a section.
 */
export class SectionStreamCollector {
  private readonly sections = new Map<number, SectionEntry>();

  consume(eventType: SectionStreamEventType, data?: SectionStreamEventData): SectionCollectorResult {
    if (!data || typeof data.subSeq !== 'number') {
      return { snapshots: [] };
    }

    const subSeq = data.subSeq;
    const sectionType = data.type ?? this.sections.get(subSeq)?.type;
    if (!sectionType) {
      return { snapshots: [] };
    }

    const section = this.getOrCreateSection(subSeq, sectionType);
    const delta = this.extractDelta(section.type, data);

    if (section.type === 'tool') {
      this.applyToolDelta(section, eventType, data);
    }

    if (eventType === 'create' || eventType === 'append') {
      if (delta) {
        section.text += delta;
      }
    }

    if (eventType === 'update' && delta) {
      section.text += delta;
    }

    const snapshots: SectionCollectorResult['snapshots'] = [];

    if (section.type === 'tool') {
      if (data.argsReady === true && !section.argsReadySnapshotEmitted) {
        snapshots.push({
          subSeq,
          type: 'tool',
          mime: 'text/plain',
          content: this.buildToolArgsSnapshotContent(section),
          meta: {
            section_type: 'tool',
            stage: 'args_ready',
            snapshot_scope: 'section',
            ...(section.toolCallId ? { tool_call_id: section.toolCallId } : {}),
          },
        });
        section.argsReadySnapshotEmitted = true;
      }

      const finalState = section.toolExecutionState;
      const hasToolResponse = section.toolResponse.trim().length > 0;
      if (!section.resultSnapshotEmitted && (hasToolResponse || finalState === 'completed' || finalState === 'error')) {
        snapshots.push({
          subSeq,
          type: 'tool',
          mime: 'application/json',
          content: this.buildToolResultSnapshotContent(section),
          meta: {
            section_type: 'tool',
            stage: 'tool_result',
            snapshot_scope: 'section',
            state: finalState,
            toolrsp_present: hasToolResponse,
          },
        });
        section.resultSnapshotEmitted = true;
      }
    }

    if (data.completed === true) {
      section.completed = true;
      if (!section.snapshotEmitted) {
        const normalized = section.text.trim();
        if (normalized && (section.type === 'reasoning' || section.type === 'content')) {
          snapshots.push({
            subSeq,
            type: section.type,
            mime: 'text/plain',
            content: normalized,
            meta: {
              section_type: section.type,
              snapshot_scope: 'section',
            },
          });
        }
        if (section.type === 'tool' && !section.resultSnapshotEmitted) {
          const hasToolResponse = section.toolResponse.trim().length > 0;
          snapshots.push({
            subSeq,
            type: 'tool',
            mime: 'application/json',
            content: this.buildToolResultSnapshotContent(section),
            meta: {
              section_type: 'tool',
              stage: 'tool_result',
              snapshot_scope: 'section',
              state: section.toolExecutionState,
              toolrsp_present: hasToolResponse,
            },
          });
          section.resultSnapshotEmitted = true;
        }
        section.snapshotEmitted = true;
      }
    }

    return {
      outputDelta: delta,
      snapshots,
    };
  }

  buildCombinedText(): string {
    const sorted = Array.from(this.sections.values()).sort((a, b) => a.subSeq - b.subSeq);
    return sorted
      .filter((section) => section.type === 'reasoning' || section.type === 'content')
      .map((section) => section.text)
      .join('')
      .trim();
  }

  getSubmittedConclusion(): string | null {
    const sorted = Array.from(this.sections.values()).sort((a, b) => a.subSeq - b.subSeq);
    for (const section of sorted) {
      if (section.type !== 'tool') {
        continue;
      }

      if (section.toolName !== 'sub_agent') {
        continue;
      }

      const actionFromRsp = this.extractActionFromPayload(section.toolResponse);
      const actionFromArgs = this.extractActionFromPayload(section.toolArgs);
      const action = actionFromRsp || actionFromArgs;
      if (action !== 'report') {
        continue;
      }

      const fromRsp = this.extractConclusionFromPayload(section.toolResponse);
      if (fromRsp) {
        return fromRsp;
      }

      const fromArgs = this.extractConclusionFromPayload(section.toolArgs);
      if (fromArgs) {
        return fromArgs;
      }
    }
    return null;
  }

  private getOrCreateSection(subSeq: number, type: 'reasoning' | 'content' | 'tool'): SectionEntry {
    const existing = this.sections.get(subSeq);
    if (existing) {
      if (existing.type !== type) {
        existing.type = type;
      }
      return existing;
    }

    const created: SectionEntry = {
      subSeq,
      type,
      text: '',
      completed: false,
      snapshotEmitted: false,
      toolArgs: '',
      toolResponse: '',
      argsReadySnapshotEmitted: false,
      resultSnapshotEmitted: false,
    };
    this.sections.set(subSeq, created);
    return created;
  }

  private applyToolDelta(section: SectionEntry, eventType: SectionStreamEventType, data: SectionStreamEventData): void {
    if (typeof data.toolname === 'string' && data.toolname.trim()) {
      section.toolName = data.toolname.trim();
    }

    if (typeof data.tool_call_id === 'string' && data.tool_call_id.trim()) {
      section.toolCallId = data.tool_call_id.trim();
    }

    if (typeof data.toolargs === 'string') {
      if (eventType === 'append') {
        section.toolArgs += data.toolargs;
      } else {
        section.toolArgs = data.toolargs;
      }
    }

    if (typeof data.toolrsp === 'string') {
      section.toolResponse = data.toolrsp;
    }

    if (data.tool_execution_state) {
      section.toolExecutionState = data.tool_execution_state;
    }
  }

  private buildToolArgsSnapshotContent(section: SectionEntry): string {
    return [
      `tool: ${section.toolName || 'unknown_tool'}`,
      'stage: args_ready',
      '',
      section.toolArgs || '{}',
    ].join('\n');
  }

  private buildToolResultSnapshotContent(section: SectionEntry): string {
    const hasToolResponse = section.toolResponse.trim().length > 0;
    const { command, purpose } = this.extractToolCommandAndPurpose(section.toolArgs);
    const resultPayload = {
      tool: section.toolName || 'unknown_tool',
      stage: 'tool_result',
      state: section.toolExecutionState || (section.completed ? 'completed' : 'unknown'),
      ...(section.toolName === 'ssh_execute' ? {} : { command }),
      purpose,
      toolrsp: hasToolResponse
        ? section.toolResponse
        : '[TOOLRSP_MISSING] tool section completed but no toolrsp was observed in section stream',
    };
    return JSON.stringify(resultPayload, null, 2);
  }

  private extractToolCommandAndPurpose(toolArgs: string): { command: string | null; purpose: string | null } {
    const parsed = this.safeParseJson(toolArgs);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { command: null, purpose: null };
    }

    const obj = parsed as Record<string, unknown>;
    const command = typeof obj.command === 'string' && obj.command.trim().length > 0
      ? obj.command
      : null;
    const purpose = typeof obj.purpose === 'string' && obj.purpose.trim().length > 0
      ? obj.purpose
      : null;

    return { command, purpose };
  }

  private safeParseJson(raw: string): unknown {
    if (!raw || typeof raw !== 'string') {
      return null;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private extractConclusionFromPayload(raw: string): string | null {
    const parsed = this.safeParseJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const payload = parsed as SubAgentConclusionPayload;
    const conclusion = typeof payload.conclusion === 'string' && payload.conclusion.trim()
      ? payload.conclusion.trim()
      : typeof payload.summary === 'string' && payload.summary.trim()
        ? payload.summary.trim()
        : '';

    const normalized = conclusion;
    return normalized || null;
  }

  private extractActionFromPayload(raw: string): string | null {
    const parsed = this.safeParseJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const payload = parsed as SubAgentConclusionPayload;
    if (typeof payload.action !== 'string') {
      return null;
    }

    const normalized = payload.action.trim();
    return normalized || null;
  }

  private extractDelta(type: 'reasoning' | 'content' | 'tool', data: SectionStreamEventData): string | undefined {
    if (type === 'reasoning') {
      return data.reasoning;
    }
    if (type === 'content') {
      return data.content;
    }
    return undefined;
  }
}
