import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  SessionMemoryEngine,
  SessionMemoryEngineTestStatus,
} from './entities/session-memory-engine.entity';
import { MessageService } from './message.service';

export interface SessionMemoryEngineView {
  sessionId: string;
  enabled: boolean;
  endpoint: string;
  lastTestStatus: SessionMemoryEngineTestStatus;
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

type MemoryEngineQueryAction = 'help' | 'query';

interface EngineInfoView {
  name?: string;
  version?: string;
  capabilities?: string[];
}

interface MemoryQueryByEngineResult {
  success: boolean;
  action: MemoryEngineQueryAction;
  summary?: string;
  engine?: EngineInfoView;
  data: unknown;
  nextCursor?: string | null;
}

type SessionMemoryEngineOperation = 'test' | 'transform' | 'result' | 'memory_query';
type SessionMemoryEngineCallOutcome = 'success' | 'error' | 'skipped';

export interface SessionMemoryEngineCallLogView {
  occurredAt: string;
  operation: SessionMemoryEngineOperation;
  outcome: SessionMemoryEngineCallOutcome;
  endpoint: string;
  message: string;
  sessionId: string;
  contextPath?: string;
  roundId?: string;
  seq?: number;
  subSeq?: number;
  statusCode?: number;
}

export interface SessionMemoryEngineErrorLogView {
  occurredAt: string;
  operation: SessionMemoryEngineOperation;
  endpoint: string;
  message: string;
  sessionId: string;
  contextPath?: string;
  roundId?: string;
  seq?: number;
  subSeq?: number;
  statusCode?: number;
}

@Injectable()
export class SessionMemoryEngineService {
  private readonly logger = new Logger(SessionMemoryEngineService.name);
  private readonly recentCallLogsBySession = new Map<string, SessionMemoryEngineCallLogView[]>();
  private static readonly MAX_CALL_LOGS = 10;

  constructor(
    @InjectRepository(SessionMemoryEngine)
    private readonly sessionMemoryEngineRepository: Repository<SessionMemoryEngine>,
    private readonly messageService: MessageService,
  ) {}

  async getConfig(sessionId: string): Promise<SessionMemoryEngineView> {
    const existing = await this.sessionMemoryEngineRepository.findOne({
      where: { sessionId },
    });

    if (!existing) {
      return {
        sessionId,
        enabled: false,
        endpoint: '',
        lastTestStatus: 'unknown',
        lastTestMessage: null,
        lastTestedAt: null,
      };
    }

    return this.toView(existing);
  }

  async updateConfig(
    sessionId: string,
    userId: string,
    dto: { enabled?: boolean; endpoint?: string },
  ): Promise<SessionMemoryEngineView> {
    const existing = await this.sessionMemoryEngineRepository.findOne({
      where: { sessionId },
    });

    const nextEnabled = dto.enabled ?? existing?.enabled ?? false;
    const nextEndpoint = this.normalizeEndpoint(dto.endpoint ?? existing?.endpoint ?? '');

    if (nextEnabled && !nextEndpoint) {
      throw new BadRequestException('启用自定义记忆引擎时 endpoint 必填');
    }

    // Enabling requires a successful probe against the same endpoint.
    if (nextEnabled) {
      if (!existing || existing.lastTestStatus !== 'success') {
        throw new BadRequestException('启用前需要先测试成功');
      }
      const testedEndpoint = this.normalizeEndpoint(existing.endpoint ?? '');
      if (!testedEndpoint || testedEndpoint !== nextEndpoint) {
        throw new BadRequestException('endpoint 已变更，请重新测试后再启用');
      }
    }

    const entity = existing ?? this.sessionMemoryEngineRepository.create({ sessionId });
    entity.enabled = nextEnabled;
    entity.endpoint = nextEndpoint || null;
    entity.updatedByUserId = userId;

    if (!existing) {
      entity.lastTestStatus = 'unknown';
      entity.lastTestMessage = null;
      entity.lastTestedAt = null;
    }

    const saved = await this.sessionMemoryEngineRepository.save(entity);
    return this.toView(saved);
  }

  async testEndpoint(
    sessionId: string,
    userId: string,
    endpoint: string,
  ): Promise<{
    ok: boolean;
    summary: string;
    latencyMs: number;
    engine?: { name?: string; version?: string };
  }> {
    const normalizedEndpoint = this.normalizeEndpoint(endpoint);
    if (!normalizedEndpoint) {
      throw new BadRequestException('endpoint 不能为空');
    }

    const startedAt = Date.now();
    let ok = false;
    let summary = 'probe failed';
    let engine: { name?: string; version?: string } | undefined;

    try {
      const probeTimestamp = new Date().toISOString();
      const probe = await this.postJson(
        normalizedEndpoint,
        {
          mode: 'probe',
          protocolVersion: '2026-05-25',
          source: 'higo',
          session: { sessionId },
          timestamp: probeTimestamp,
        },
        3000,
      );

      if (summary === 'probe failed') {
        ok = probe.response.ok && probe.payload?.ok === true;
        if (ok) {
          summary = typeof probe.payload?.summary === 'string' && probe.payload.summary.trim()
            ? probe.payload.summary.trim()
            : 'probe ok';
          this.appendCallLog({
            operation: 'test',
            outcome: 'success',
            endpoint: normalizedEndpoint,
            message: summary,
            sessionId,
            statusCode: probe.response.status,
          });
          if (probe.payload?.engine && typeof probe.payload.engine === 'object') {
            engine = {
              name: typeof probe.payload.engine.name === 'string' ? probe.payload.engine.name : undefined,
              version: typeof probe.payload.engine.version === 'string' ? probe.payload.engine.version : undefined,
            };
          }
        } else {
          const reason = typeof probe.payload?.summary === 'string' && probe.payload.summary.trim()
            ? probe.payload.summary.trim()
            : `probe failed: status=${probe.response.status}`;
          summary = reason;
          this.appendErrorLog({
            operation: 'test',
            endpoint: normalizedEndpoint,
            message: reason,
            sessionId,
            statusCode: probe.response.status,
          });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'probe request failed';
      summary = `probe failed: ${message}`;
      ok = false;
      this.appendErrorLog({
        operation: 'test',
        endpoint: normalizedEndpoint,
        message: summary,
        sessionId,
      });
    }

    const latencyMs = Date.now() - startedAt;
    await this.persistTestResult(sessionId, userId, normalizedEndpoint, ok ? 'success' : 'error', summary);

    return { ok, summary, latencyMs, ...(engine ? { engine } : {}) };
  }

  async transformRequest(params: {
    sessionId: string;
    contextPath: string;
    anchor: { seq: number; subSeq: number };
    roundId: string;
    roundStartedAt: string;
    endpoint: string;
    requestMessages: any[];
    modelContextWindowTokens: number;
    fixedAnchors: {
      systemMessage: any | null;
      contextEnvironmentMessage: any | null;
      currentUserMessage: any;
    };
  }): Promise<{ messages: any[]; summary?: string; pluginContext?: Record<string, unknown> | null }> {
    const normalizedEndpoint = this.normalizeEndpoint(params.endpoint);
    if (!normalizedEndpoint) {
      this.appendCallLog({
        operation: 'transform',
        outcome: 'skipped',
        endpoint: '',
        message: 'SESSION_MEMORY_ENGINE_ENDPOINT_EMPTY',
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        subSeq: params.anchor.subSeq,
      });
      throw new BadRequestException('SESSION_MEMORY_ENGINE_ENDPOINT_EMPTY');
    }

    const userId = await this.messageService.getSessionOwnerId(params.sessionId);

    const transformPayload = {
      mode: 'transform',
      protocolVersion: '2026-05-25',
      source: 'higo',
      session: {
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        ...(userId ? { userId } : {}),
      },
      round: {
        roundId: params.roundId,
        seq: params.anchor.seq,
        startedAt: params.roundStartedAt,
      },
      request: {
        messages: params.requestMessages,
      },
      meta: {
        modelContextWindowTokens: params.modelContextWindowTokens,
      },
    };

    let payload: any = null;
    try {
      const transformResult = await this.postJson(
        normalizedEndpoint,
        transformPayload,
        30000,
      );

      if (!transformResult.response.ok || transformResult.payload?.ok !== true) {
        const summary = typeof transformResult.payload?.summary === 'string'
          ? transformResult.payload.summary
          : `status=${transformResult.response.status}`;
        this.appendErrorLog({
          operation: 'transform',
          endpoint: normalizedEndpoint,
          message: `SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${summary}`,
          sessionId: params.sessionId,
          contextPath: params.contextPath,
          roundId: params.roundId,
          seq: params.anchor.seq,
          statusCode: transformResult.response.status,
        });
        throw new BadRequestException(`SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${summary}`);
      }

      payload = transformResult.payload;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      this.appendErrorLog({
        operation: 'transform',
        endpoint: normalizedEndpoint,
        message: `SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${(error as Error)?.message || String(error)}`,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
      });
      throw new BadRequestException(`SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${(error as Error)?.message || String(error)}`);
    }

    const request = payload?.result?.request;
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'result.request must be an object',
      });
    }

    const requestKeys = Object.keys(request);
    if (requestKeys.length !== 1 || requestKeys[0] !== 'messages') {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: `result.request keys invalid: [${requestKeys.join(', ')}]`,
      });
    }

    const transformedMessages = request.messages;
    if (!Array.isArray(transformedMessages)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'result.request.messages must be an array',
      });
    }

    const containsMessage = (target: any): boolean => {
      if (!target) {
        return true;
      }
      const signature = JSON.stringify(target);
      return transformedMessages.some((message) => JSON.stringify(message) === signature);
    };

    if (!containsMessage(params.fixedAnchors.systemMessage)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'fixed systemMessage anchor missing in transformed messages',
      });
    }
    if (!containsMessage(params.fixedAnchors.contextEnvironmentMessage)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'fixed contextEnvironmentMessage anchor missing in transformed messages',
      });
    }
    if (!containsMessage(params.fixedAnchors.currentUserMessage)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'fixed currentUserMessage anchor missing in transformed messages',
      });
    }

    const lastUserMessage = [...transformedMessages].reverse().find((message) => message?.role === 'user');
    if (!lastUserMessage || JSON.stringify(lastUserMessage) !== JSON.stringify(params.fixedAnchors.currentUserMessage)) {
      this.throwInvalidTransformResponse({
        endpoint: normalizedEndpoint,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.anchor.seq,
        reason: 'last user message does not match fixed currentUserMessage anchor',
      });
    }

    this.appendCallLog({
      operation: 'transform',
      outcome: 'success',
      endpoint: normalizedEndpoint,
      message: `transform ok (messages=${transformedMessages.length})`,
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      roundId: params.roundId,
      seq: params.anchor.seq,
      subSeq: params.anchor.subSeq,
      statusCode: 200,
    });

    return {
      messages: transformedMessages,
      summary: typeof payload?.summary === 'string' ? payload.summary : undefined,
      pluginContext: payload?.result?.pluginContext && typeof payload.result.pluginContext === 'object'
        ? payload.result.pluginContext as Record<string, unknown>
        : null,
    };
  }

  async sendRoundResult(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    endpoint: string;
    roundId: string;
    startedAt: string;
    endedAt: string;
    status: 'completed' | 'aborted' | 'failed';
    finishReason: string;
    errorMessage?: string;
    transform?: {
      applied: boolean;
      summary?: string;
      pluginContext?: Record<string, unknown> | null;
      systemPrompt?: string;
      contextEnvironment?: string;
    };
  }): Promise<void> {
    const normalizedEndpoint = this.normalizeEndpoint(params.endpoint);
    if (!normalizedEndpoint) {
      this.appendCallLog({
        operation: 'result',
        outcome: 'skipped',
        endpoint: '',
        message: 'result not sent: endpoint is empty',
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.seq,
      });
      return;
    }

    const message = await this.messageService.getMessageBySeq(
      params.sessionId,
      params.contextPath,
      params.seq,
    );
    if (!message) {
      this.logger.warn(
        `[memory-engine-result] message not found for session=${params.sessionId} context=${params.contextPath} seq=${params.seq}, fallback to minimal payload`,
      );
    }

    const sections = await this.messageService.getSections(
      params.sessionId,
      params.seq,
      params.contextPath,
    );

    const userId = await this.messageService.getSessionOwnerId(params.sessionId);
    const requestBody = {
      mode: 'result',
      protocolVersion: '2026-05-25',
      source: 'higo',
      session: {
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        ...(userId ? { userId } : {}),
      },
      round: {
        roundId: params.roundId,
        seq: params.seq,
        status: params.status,
        finishReason: params.finishReason,
        startedAt: params.startedAt,
        endedAt: params.endedAt,
      },
      transform: {
        applied: Boolean(params.transform?.applied),
        summary: params.transform?.summary,
        pluginContext: params.transform?.pluginContext ?? null,
      },
      message: {
        seq: message?.seq ?? params.seq,
        usermsg: message?.usermsg ?? '',
        systemPrompt: params.transform?.systemPrompt ?? '',
        contextEnvironment: params.transform?.contextEnvironment ?? '',
        sections: sections.map((section) => ({
          subSeq: section.subSeq,
          type: section.type,
          reasoning: section.reasoning ?? null,
          content: section.content ?? null,
          toolname: section.toolname ?? null,
          toolCallId: section.toolCallId ?? null,
          toolargs: section.toolargs ?? null,
          argsReady: section.argsReady,
          toolrsp: section.toolrsp ?? null,
          toolExecutionState: section.toolExecutionState ?? null,
          error: section.error ?? null,
        })),
      },
      errors: params.errorMessage
        ? [{ code: 'ROUND_FAILED', message: params.errorMessage, at: params.endedAt }]
        : [],
    };

    try {
      const resultResponse = await this.postJson(
        normalizedEndpoint,
        requestBody,
        15000,
      );

      if (!resultResponse.response.ok || resultResponse.payload?.ok !== true) {
        const summary = typeof resultResponse.payload?.summary === 'string'
          ? resultResponse.payload.summary
          : `status=${resultResponse.response.status}`;
        this.appendErrorLog({
          operation: 'result',
          endpoint: normalizedEndpoint,
          message: `callback failed: ${summary}`,
          sessionId: params.sessionId,
          contextPath: params.contextPath,
          roundId: params.roundId,
          seq: params.seq,
          statusCode: resultResponse.response.status,
        });
        this.logger.warn(
          `[memory-engine-result] callback failed session=${params.sessionId} seq=${params.seq}: ${summary}`,
        );
      } else {
        const resultSummary = typeof resultResponse.payload?.summary === 'string' && resultResponse.payload.summary.trim()
          ? resultResponse.payload.summary.trim()
          : 'result callback ok';
        this.appendCallLog({
          operation: 'result',
          outcome: 'success',
          endpoint: normalizedEndpoint,
          message: resultSummary,
          sessionId: params.sessionId,
          contextPath: params.contextPath,
          roundId: params.roundId,
          seq: params.seq,
          statusCode: resultResponse.response.status,
        });
      }
    } catch (error) {
      this.appendErrorLog({
        operation: 'result',
        endpoint: normalizedEndpoint,
        message: `callback error: ${(error as Error)?.message || String(error)}`,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        roundId: params.roundId,
        seq: params.seq,
      });
      this.logger.warn(
        `[memory-engine-result] callback error session=${params.sessionId} seq=${params.seq}: ${
          (error as Error)?.message || String(error)
        }`,
      );
    }
  }

  async queryMemoryByEngine(params: {
    endpoint: string;
    sessionId: string;
    contextPath: string;
    seq: number;
    subSeq: number;
    action: MemoryEngineQueryAction;
    queryPayload?: Record<string, unknown>;
    timeoutMs?: number;
  }): Promise<MemoryQueryByEngineResult> {
    const normalizedEndpoint = this.normalizeEndpoint(params.endpoint);
    if (!normalizedEndpoint) {
      this.appendCallLog({
        operation: 'memory_query',
        outcome: 'skipped',
        endpoint: '',
        message: 'SESSION_MEMORY_ENGINE_ENDPOINT_EMPTY',
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        seq: params.seq,
        subSeq: params.subSeq,
      });
      throw new BadRequestException('SESSION_MEMORY_ENGINE_ENDPOINT_EMPTY');
    }

    if (params.action !== 'help' && params.action !== 'query') {
      throw new BadRequestException('MEMORY_ENGINE_QUERY_FAILED: invalid action');
    }

    if (
      params.action === 'query'
      && (!params.queryPayload || typeof params.queryPayload !== 'object' || Array.isArray(params.queryPayload))
    ) {
      throw new BadRequestException('MEMORY_ENGINE_QUERY_FAILED: query object is required');
    }

    const userId = await this.messageService.getSessionOwnerId(params.sessionId);

    const requestBody = {
      mode: 'memory_query',
      action: params.action,
      protocolVersion: '2026-05-26',
      source: 'higo',
      session: {
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        ...(userId ? { userId } : {}),
      },
      anchor: {
        seq: params.seq,
        subSeq: params.subSeq,
      },
      ...(params.action === 'query'
        ? {
            query: params.queryPayload,
          }
        : {}),
    };

    let response: Response;
    let payload: any;
    try {
      const requestResult = await this.postJson(
        normalizedEndpoint,
        requestBody,
        params.timeoutMs ?? 8000,
      );
      response = requestResult.response;
      payload = requestResult.payload;
    } catch (error) {
      this.appendErrorLog({
        operation: 'memory_query',
        endpoint: normalizedEndpoint,
        message: `MEMORY_ENGINE_QUERY_FAILED: ${(error as Error)?.message || String(error)}`,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        seq: params.seq,
        subSeq: params.subSeq,
      });
      throw new BadRequestException(
        `MEMORY_ENGINE_QUERY_FAILED: ${(error as Error)?.message || String(error)}`,
      );
    }

    if (!response.ok || payload?.ok !== true) {
      const summary = typeof payload?.summary === 'string' && payload.summary.trim()
        ? payload.summary.trim()
        : `status=${response.status}`;
      this.appendErrorLog({
        operation: 'memory_query',
        endpoint: normalizedEndpoint,
        message: `MEMORY_ENGINE_QUERY_FAILED: ${summary}`,
        sessionId: params.sessionId,
        contextPath: params.contextPath,
        seq: params.seq,
        subSeq: params.subSeq,
        statusCode: response.status,
      });
      throw new BadRequestException(`MEMORY_ENGINE_QUERY_FAILED: ${summary}`);
    }

    const querySummary = typeof payload?.summary === 'string' && payload.summary.trim()
      ? payload.summary.trim()
      : `memory_query ${params.action} ok`;
    this.appendCallLog({
      operation: 'memory_query',
      outcome: 'success',
      endpoint: normalizedEndpoint,
      message: querySummary,
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      seq: params.seq,
      subSeq: params.subSeq,
      statusCode: response.status,
    });

    return this.validateMemoryQueryResponse(payload, params.action);
  }

  recordResultSkipped(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    roundId: string;
    reason: string;
    endpoint?: string;
  }): void {
    this.appendCallLog({
      operation: 'result',
      outcome: 'skipped',
      endpoint: this.normalizeEndpoint(params.endpoint ?? ''),
      message: params.reason,
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      roundId: params.roundId,
      seq: params.seq,
    });
  }

  getRecentCallLogs(sessionId: string, limit = 10): SessionMemoryEngineCallLogView[] {
    const entries = this.recentCallLogsBySession.get(sessionId) ?? [];
    const normalizedLimit = Number.isFinite(limit) && limit > 0
      ? Math.min(Math.floor(limit), SessionMemoryEngineService.MAX_CALL_LOGS)
      : SessionMemoryEngineService.MAX_CALL_LOGS;
    return entries.slice(0, normalizedLimit);
  }

  getRecentErrorLogs(sessionId: string, limit = 10): SessionMemoryEngineErrorLogView[] {
    return this.getRecentCallLogs(sessionId, limit)
      .filter((entry) => entry.outcome === 'error')
      .map((entry) => ({
        occurredAt: entry.occurredAt,
        operation: entry.operation,
        endpoint: entry.endpoint,
        message: entry.message,
        sessionId: entry.sessionId,
        ...(entry.contextPath ? { contextPath: entry.contextPath } : {}),
        ...(entry.roundId ? { roundId: entry.roundId } : {}),
        ...(typeof entry.seq === 'number' ? { seq: entry.seq } : {}),
        ...(typeof entry.subSeq === 'number' ? { subSeq: entry.subSeq } : {}),
        ...(typeof entry.statusCode === 'number' ? { statusCode: entry.statusCode } : {}),
      }));
  }

  private async persistTestResult(
    sessionId: string,
    userId: string,
    endpoint: string,
    status: SessionMemoryEngineTestStatus,
    message: string,
  ): Promise<void> {
    const existing = await this.sessionMemoryEngineRepository.findOne({
      where: { sessionId },
    });

    const entity = existing ?? this.sessionMemoryEngineRepository.create({ sessionId });
    entity.enabled = existing?.enabled ?? false;
    entity.endpoint = endpoint;
    entity.lastTestStatus = status;
    entity.lastTestMessage = message;
    entity.lastTestedAt = new Date();
    entity.updatedByUserId = userId;

    await this.sessionMemoryEngineRepository.save(entity);
  }

  private normalizeEndpoint(value?: string | null): string {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
      return '';
    }
    return trimmed;
  }

  private validateMemoryQueryResponse(
    payload: any,
    action: MemoryEngineQueryAction,
  ): MemoryQueryByEngineResult {
    const result = payload?.result;
    if (typeof payload !== 'object' || payload === null) {
      throw new BadRequestException('MEMORY_ENGINE_QUERY_INVALID_RESPONSE');
    }

    const engine = payload?.engine && typeof payload.engine === 'object'
      ? {
          name: typeof payload.engine.name === 'string' ? payload.engine.name : undefined,
          version: typeof payload.engine.version === 'string' ? payload.engine.version : undefined,
          capabilities: Array.isArray(payload.engine.capabilities)
            ? payload.engine.capabilities.filter((value: unknown): value is string => typeof value === 'string')
            : undefined,
        }
      : undefined;

    const nextCursorRaw = (result && typeof result === 'object' && !Array.isArray(result))
      ? (result as { nextCursor?: unknown }).nextCursor
      : undefined;
    const nextCursor = nextCursorRaw === null
      ? null
      : typeof nextCursorRaw === 'string'
        ? nextCursorRaw
        : undefined;

    return {
      success: true,
      action,
      summary: typeof payload?.summary === 'string' ? payload.summary : undefined,
      engine,
      data: result ?? null,
      ...(nextCursor !== undefined ? { nextCursor } : {}),
    };
  }

  private async postJson(
    url: string,
    body: unknown,
    timeoutMs: number,
  ): Promise<{ response: Response; payload: any }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();
      let payload: any = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }

      return { response, payload };
    } finally {
      clearTimeout(timeout);
    }
  }

  private toView(entity: SessionMemoryEngine): SessionMemoryEngineView {
    return {
      sessionId: entity.sessionId,
      enabled: Boolean(entity.enabled),
      endpoint: entity.endpoint ?? '',
      lastTestStatus: entity.lastTestStatus ?? 'unknown',
      lastTestMessage: entity.lastTestMessage ?? null,
      lastTestedAt: entity.lastTestedAt ? entity.lastTestedAt.toISOString() : null,
    };
  }

  private appendCallLog(entry: {
    operation: SessionMemoryEngineOperation;
    outcome: SessionMemoryEngineCallOutcome;
    endpoint: string;
    message: string;
    sessionId: string;
    contextPath?: string;
    roundId?: string;
    seq?: number;
    subSeq?: number;
    statusCode?: number;
  }): void {
    const normalizedEndpoint = this.normalizeEndpoint(entry.endpoint);
    const next: SessionMemoryEngineCallLogView = {
      occurredAt: new Date().toISOString(),
      operation: entry.operation,
      outcome: entry.outcome,
      endpoint: normalizedEndpoint,
      message: entry.message,
      sessionId: entry.sessionId,
      ...(entry.contextPath ? { contextPath: entry.contextPath } : {}),
      ...(entry.roundId ? { roundId: entry.roundId } : {}),
      ...(typeof entry.seq === 'number' ? { seq: entry.seq } : {}),
      ...(typeof entry.subSeq === 'number' ? { subSeq: entry.subSeq } : {}),
      ...(typeof entry.statusCode === 'number' ? { statusCode: entry.statusCode } : {}),
    };

    const current = this.recentCallLogsBySession.get(entry.sessionId) ?? [];
    const updated = [next, ...current].slice(0, SessionMemoryEngineService.MAX_CALL_LOGS);
    this.recentCallLogsBySession.set(entry.sessionId, updated);
  }

  private appendErrorLog(entry: {
    operation: SessionMemoryEngineOperation;
    endpoint: string;
    message: string;
    sessionId: string;
    contextPath?: string;
    roundId?: string;
    seq?: number;
    subSeq?: number;
    statusCode?: number;
  }): void {
    this.appendCallLog({
      ...entry,
      outcome: 'error',
    });
  }

  private throwInvalidTransformResponse(params: {
    endpoint: string;
    sessionId: string;
    contextPath: string;
    roundId: string;
    seq: number;
    reason: string;
  }): never {
    const detail = `SESSION_MEMORY_ENGINE_INVALID_RESPONSE: ${params.reason}`;
    this.appendErrorLog({
      operation: 'transform',
      endpoint: params.endpoint,
      message: detail,
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      roundId: params.roundId,
      seq: params.seq,
    });
    throw new BadRequestException(detail);
  }
}
