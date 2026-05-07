import { Injectable, NotFoundException } from '@nestjs/common';
import { ToolOutputCacheService } from './tool-output-cache.service';
import type { ToolViewSnapshotPayload } from '../tool.types';

export type ToolStreamType = 'stdout' | 'stderr';
export type ToolStreamState = 'wait' | 'running' | 'completed' | 'error';

export type ToolStreamEventType =
  | 'start'
  | 'update'
  | 'append'
  | 'invoke'
  | 'state'
  | 'done'
  | 'error'
  | 'heartbeat'
  | 'control';

export interface ToolStreamEvent {
  eventIndex: number;
  eventType: ToolStreamEventType;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface ToolViewSnapshot {
  version: 1;
  mime: 'text/plain' | 'text/x-ansi' | 'application/json';
  content: string;
  meta?: Record<string, unknown>;
}

interface ToolStreamContext {
  key: string;
  sessionId: string;
  contextPath: string;
  seq: number;
  subSeq: number;
  toolName: string;
  nextEventIndex: number;
  retainedStartIndex: number;
  retainedEvents: ToolStreamEvent[];
  subscribers: Set<(event: ToolStreamEvent) => void>;
  state: ToolStreamState;
  completedAt?: number;
  pendingOutput: {
    stdout: string;
    stderr: string;
    startedAt?: number;
    timer?: NodeJS.Timeout;
  };
  pendingViewSnapshot?: ToolViewSnapshot;
  snapshotTimer?: NodeJS.Timeout;
  lastSnapshotEmittedAt?: number;
  lastSnapshotEventIndex?: number;
  lastSnapshot?: ToolViewSnapshot;
}

const MAX_RETAINED_EVENTS = 2000;
const HEARTBEAT_INTERVAL_MS = 20000;
const COMPLETED_CONTEXT_TTL_MS = 5 * 60 * 1000;
const OUTPUT_BATCH_WINDOW_MS = 80;
const OUTPUT_BATCH_MAX_WAIT_MS = 400;
const OUTPUT_BATCH_FLUSH_CHARS = 2048;
const SNAPSHOT_MIN_INTERVAL_MS = 5000;
const SNAPSHOT_MAX_CONTENT_CHARS = 8 * 1024;

@Injectable()
export class ToolStreamHubService {
  private readonly contexts = new Map<string, ToolStreamContext>();

  constructor(private readonly toolOutputCacheService: ToolOutputCacheService) {}

  buildKey(sessionId: string, contextPath: string, seq: number, subSeq: number): string {
    return `${sessionId}:${contextPath}:${seq}:${subSeq}`;
  }

  startStream(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    subSeq: number;
    toolName: string;
  }): string {
    const key = this.buildKey(params.sessionId, params.contextPath, params.seq, params.subSeq);
    const existing = this.contexts.get(key);
    if (existing) {
      return key;
    }

    const context: ToolStreamContext = {
      key,
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      seq: params.seq,
      subSeq: params.subSeq,
      toolName: params.toolName,
      nextEventIndex: 0,
      retainedStartIndex: 0,
      retainedEvents: [],
      subscribers: new Set(),
      state: 'wait',
      pendingOutput: {
        stdout: '',
        stderr: '',
      },
    };

    this.contexts.set(key, context);
    this.toolOutputCacheService.create(key);

    this.emit(context, 'start', {
      sub_seq: params.subSeq,
      tool_name: params.toolName,
    }, true);
    this.emitState(context, 'wait');
    return key;
  }

  ensureStream(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    subSeq: number;
    toolName?: string;
  }): string {
    const key = this.buildKey(params.sessionId, params.contextPath, params.seq, params.subSeq);
    if (!this.contexts.has(key)) {
      this.startStream({
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        seq: params.seq,
        subSeq: params.subSeq,
        toolName: params.toolName ?? 'unknown',
      });
    }
    return key;
  }

  appendOutput(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    chunk: string,
    stream: ToolStreamType = 'stdout',
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    const pending = context.pendingOutput;
    pending[stream] += chunk;
    if (!pending.startedAt) {
      pending.startedAt = Date.now();
    }

    const totalPending = pending.stdout.length + pending.stderr.length;
    const pendingMs = Date.now() - pending.startedAt;
    if (totalPending >= OUTPUT_BATCH_FLUSH_CHARS || pendingMs >= OUTPUT_BATCH_MAX_WAIT_MS) {
      this.flushPendingOutput(context);
      return;
    }

    if (!pending.timer) {
      pending.timer = setTimeout(() => {
        pending.timer = undefined;
        this.flushPendingOutput(context);
      }, OUTPUT_BATCH_WINDOW_MS);
    }
  }

  resizeStream(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    cols: number,
    rows: number,
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.toolOutputCacheService.resize(context.key, cols, rows);
  }

  emitStateByKey(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    state: ToolStreamState,
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.emitState(context, state);
  }

  publishViewSnapshot(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    snapshot: ToolViewSnapshot,
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.enqueueViewSnapshot(context, snapshot);
  }

  publishToolViewSnapshot(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    snapshot: Extract<ToolViewSnapshotPayload, { feature: 'content_snapshot' }>,
  ): void {
    this.publishViewSnapshot(sessionId, contextPath, seq, subSeq, {
      version: 1,
      mime: snapshot.mime,
      content: snapshot.content,
      meta: snapshot.meta,
    });
  }

  publishToolInvocation(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    payload: {
      callId: string;
      toolName: string;
      args: unknown;
      meta?: Record<string, unknown>;
    },
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.emit(context, 'invoke', {
      sub_seq: subSeq,
      call_id: payload.callId,
      tool_name: payload.toolName,
      args: payload.args,
      meta: payload.meta,
    }, true);
  }

  getLatestViewSnapshot(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
  ): { eventIndex: number; snapshot: ToolViewSnapshot } | null {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    if (context.lastSnapshotEventIndex === undefined || !context.lastSnapshot) {
      return null;
    }

    return {
      eventIndex: context.lastSnapshotEventIndex,
      snapshot: context.lastSnapshot,
    };
  }

  emitControlResize(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    cols: number,
    rows: number,
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.emit(context, 'control', {
      sub_seq: subSeq,
      op: 'resize',
      cols,
      rows,
      source: 'server_applied',
    }, true);
  }

  completeStream(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    success: boolean,
    error?: string,
  ): void {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.flushPendingOutput(context);
    this.emitState(context, success ? 'completed' : 'error');
    if (!success && error) {
      this.emit(context, 'error', {
        sub_seq: subSeq,
        error,
      }, true);
    }
    this.emit(context, 'done', {
      sub_seq: subSeq,
      state: success ? 'completed' : 'error',
    }, true);

    context.completedAt = Date.now();
    setTimeout(() => {
      if (context.snapshotTimer) {
        clearTimeout(context.snapshotTimer);
      }
      this.contexts.delete(context.key);
      this.toolOutputCacheService.delete(context.key);
    }, COMPLETED_CONTEXT_TTL_MS);
  }

  async getFinalOutput(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
  ): Promise<{ stdout: string; stderr: string; screen: string; buffer: string }> {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);
    this.flushPendingOutput(context);
    return this.toolOutputCacheService.getFinalOutput(context.key);
  }

  async *streamEvents(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    fromEventIndex: number,
  ): AsyncGenerator<ToolStreamEvent> {
    const context = this.getContextOrThrow(sessionId, contextPath, seq, subSeq);

    yield* this.replay(context, fromEventIndex);

    if (context.completedAt) {
      return;
    }

    const queue: ToolStreamEvent[] = [];
    let resolveNext: ((value: ToolStreamEvent | null) => void) | null = null;

    const subscriber = (event: ToolStreamEvent) => {
      if (resolveNext) {
        resolveNext(event);
        resolveNext = null;
      } else {
        queue.push(event);
      }
    };

    const heartbeatTimer = setInterval(() => {
      if (context.completedAt) {
        return;
      }
      const heartbeatEvent: ToolStreamEvent = {
        eventIndex: this.nextEventIndex(context),
        eventType: 'heartbeat',
        createdAt: Date.now(),
        payload: {
          sub_seq: subSeq,
        },
      };
      if (resolveNext) {
        resolveNext(heartbeatEvent);
        resolveNext = null;
      } else {
        queue.push(heartbeatEvent);
      }
    }, HEARTBEAT_INTERVAL_MS);

    context.subscribers.add(subscriber);

    try {
      while (!context.completedAt || queue.length > 0) {
        if (queue.length > 0) {
          const event = queue.shift();
          if (event) {
            yield event;
          }
          continue;
        }

        const nextEvent = await new Promise<ToolStreamEvent | null>((resolve) => {
          resolveNext = resolve;
        });

        if (nextEvent) {
          yield nextEvent;
        }
      }
    } finally {
      context.subscribers.delete(subscriber);
      clearInterval(heartbeatTimer);
    }
  }

  private *replay(context: ToolStreamContext, fromEventIndex: number): Generator<ToolStreamEvent> {
    const replayEvents: ToolStreamEvent[] = [];

    const outputReplay = this.toolOutputCacheService.buildReplay(context.key, fromEventIndex);
    if (outputReplay.merged) {
      replayEvents.push({
        eventIndex: outputReplay.merged.mergeStartIndex,
        eventType: 'update',
        createdAt: Date.now(),
        payload: {
          sub_seq: context.subSeq,
          merge_start_index: outputReplay.merged.mergeStartIndex,
          merge_end_index: outputReplay.merged.mergeEndIndex,
          stream: outputReplay.merged.stream,
          chunk: outputReplay.merged.chunk,
        },
      });
    }

    replayEvents.push(
      ...outputReplay.appendEvents.map((record) => ({
        eventIndex: record.eventIndex,
        eventType: 'append' as const,
        createdAt: Date.now(),
        payload: {
          sub_seq: context.subSeq,
          stream: record.stream,
          chunk: record.chunk,
        },
      })),
    );

    const minIndex = Math.max(fromEventIndex, context.retainedStartIndex);
    for (const event of context.retainedEvents) {
      if (event.eventIndex >= minIndex) {
        replayEvents.push(event);
      }
    }

    replayEvents.sort((a, b) => a.eventIndex - b.eventIndex);
    for (const event of replayEvents) {
      yield event;
    }
  }

  private emitState(context: ToolStreamContext, state: ToolStreamState): void {
    context.state = state;
    const payload: Record<string, unknown> = {
      sub_seq: context.subSeq,
      state,
    };

    const stateEvent = this.emit(context, 'state', payload, true);
    const snapshot = payload.view_snapshot as ToolViewSnapshot | undefined;
    if (snapshot) {
      context.lastSnapshot = snapshot;
      context.lastSnapshotEventIndex = stateEvent.eventIndex;
      context.lastSnapshotEmittedAt = Date.now();
    }
  }

  private emit(
    context: ToolStreamContext,
    eventType: ToolStreamEventType,
    payload: Record<string, unknown>,
    retain: boolean,
  ): ToolStreamEvent {
    const event: ToolStreamEvent = {
      eventIndex: this.nextEventIndex(context),
      eventType,
      payload,
      createdAt: Date.now(),
    };

    if (retain) {
      context.retainedEvents.push(event);
      this.trimRetainedEvents(context);
    }

    context.subscribers.forEach((subscriber) => subscriber(event));
    return event;
  }

  private flushPendingOutput(context: ToolStreamContext): void {
    const pending = context.pendingOutput;
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = undefined;
    }

    const flushStream = (stream: ToolStreamType, chunk: string) => {
      if (!chunk) {
        return;
      }
      const event = this.emit(context, 'append', {
        sub_seq: context.subSeq,
        stream,
        chunk,
      }, false);
      this.toolOutputCacheService.append(context.key, event.eventIndex, stream, chunk);
    };

    flushStream('stdout', pending.stdout);
    flushStream('stderr', pending.stderr);

    pending.stdout = '';
    pending.stderr = '';
    pending.startedAt = undefined;

  }

  private enqueueViewSnapshot(context: ToolStreamContext, snapshot: ToolViewSnapshot): void {
    context.pendingViewSnapshot = this.normalizeSnapshot(snapshot);

    if (context.snapshotTimer) {
      return;
    }

    const now = Date.now();
    const last = context.lastSnapshotEmittedAt;
    const elapsed = last ? now - last : SNAPSHOT_MIN_INTERVAL_MS;
    const waitMs = Math.max(0, SNAPSHOT_MIN_INTERVAL_MS - elapsed);

    if (waitMs === 0) {
      this.flushQueuedSnapshot(context);
      return;
    }

    context.snapshotTimer = setTimeout(() => {
      context.snapshotTimer = undefined;
      this.flushQueuedSnapshot(context);
    }, waitMs);
  }

  private flushQueuedSnapshot(context: ToolStreamContext): void {
    const snapshot = context.pendingViewSnapshot;
    if (!snapshot) {
      return;
    }

    context.pendingViewSnapshot = undefined;

    const event = this.emit(context, 'update', {
      sub_seq: context.subSeq,
      view_snapshot: snapshot,
    }, true);

    context.lastSnapshot = snapshot;
    context.lastSnapshotEventIndex = event.eventIndex;
    context.lastSnapshotEmittedAt = Date.now();
  }

  private normalizeSnapshot(snapshot: ToolViewSnapshot): ToolViewSnapshot {
    return {
      ...snapshot,
      content: this.trimTail(snapshot.content || '', SNAPSHOT_MAX_CONTENT_CHARS),
    };
  }

  private trimTail(input: string, maxChars: number): string {
    if (input.length <= maxChars) {
      return input;
    }
    return input.slice(-maxChars);
  }

  private nextEventIndex(context: ToolStreamContext): number {
    const current = context.nextEventIndex;
    context.nextEventIndex += 1;
    return current;
  }

  private trimRetainedEvents(context: ToolStreamContext): void {
    while (context.retainedEvents.length > MAX_RETAINED_EVENTS) {
      const dropped = context.retainedEvents.shift();
      if (!dropped) {
        break;
      }
      context.retainedStartIndex = dropped.eventIndex + 1;
    }
  }

  private getContextOrThrow(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
  ): ToolStreamContext {
    const key = this.buildKey(sessionId, contextPath, seq, subSeq);
    const context = this.contexts.get(key);
    if (!context) {
      throw new NotFoundException('TOOL_STREAM_NOT_FOUND');
    }
    return context;
  }
}
