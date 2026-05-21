import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  SessionMemoryEngine,
  SessionMemoryEngineTestStatus,
} from './entities/session-memory-engine.entity';

export interface SessionMemoryEngineView {
  sessionId: string;
  enabled: boolean;
  endpoint: string;
  lastTestStatus: SessionMemoryEngineTestStatus;
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

@Injectable()
export class SessionMemoryEngineService {
  constructor(
    @InjectRepository(SessionMemoryEngine)
    private readonly sessionMemoryEngineRepository: Repository<SessionMemoryEngine>,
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
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);

      const response = await fetch(normalizedEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'probe',
          sessionId,
          timestamp: new Date().toISOString(),
          source: 'higo',
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const bodyText = await response.text();
      let payload: any = null;
      try {
        payload = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        payload = null;
      }

      ok = response.ok && payload?.ok === true;
      if (ok) {
        summary = typeof payload?.summary === 'string' && payload.summary.trim()
          ? payload.summary.trim()
          : 'probe ok';
        if (payload?.engine && typeof payload.engine === 'object') {
          engine = {
            name: typeof payload.engine.name === 'string' ? payload.engine.name : undefined,
            version: typeof payload.engine.version === 'string' ? payload.engine.version : undefined,
          };
        }
      } else {
        const reason = typeof payload?.summary === 'string' && payload.summary.trim()
          ? payload.summary.trim()
          : `probe failed: status=${response.status}`;
        summary = reason;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'probe request failed';
      summary = `probe failed: ${message}`;
      ok = false;
    }

    const latencyMs = Date.now() - startedAt;
    await this.persistTestResult(sessionId, userId, normalizedEndpoint, ok ? 'success' : 'error', summary);

    return { ok, summary, latencyMs, ...(engine ? { engine } : {}) };
  }

  async transformRequest(params: {
    sessionId: string;
    contextPath: string;
    anchor: { seq: number; subSeq: number };
    endpoint: string;
    requestMessages: any[];
    modelContextWindowTokens: number;
    fixedAnchors: {
      systemMessage: any | null;
      contextEnvironmentMessage: any | null;
      currentUserMessage: any;
    };
  }): Promise<{ messages: any[] }> {
    const normalizedEndpoint = this.normalizeEndpoint(params.endpoint);
    if (!normalizedEndpoint) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_ENDPOINT_EMPTY');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    let payload: any;
    try {
      const response = await fetch(normalizedEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode: 'transform',
          sessionId: params.sessionId,
          contextPath: params.contextPath,
          anchor: params.anchor,
          request: {
            messages: params.requestMessages,
          },
          meta: {
            modelContextWindowTokens: params.modelContextWindowTokens,
            historyDefaultCount: 0,
            historySource: 'none',
            requestKind: 'user_turn',
            source: 'higo',
          },
        }),
      });

      const text = await response.text();
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
      }

      if (!response.ok || payload?.ok !== true) {
        const summary = typeof payload?.summary === 'string' ? payload.summary : `status=${response.status}`;
        throw new BadRequestException(`SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${summary}`);
      }
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(`SESSION_MEMORY_ENGINE_TRANSFORM_FAILED: ${(error as Error)?.message || String(error)}`);
    } finally {
      clearTimeout(timeout);
    }

    const request = payload?.result?.request;
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }

    const requestKeys = Object.keys(request);
    if (requestKeys.length !== 1 || requestKeys[0] !== 'messages') {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }

    const transformedMessages = request.messages;
    if (!Array.isArray(transformedMessages)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }

    const containsMessage = (target: any): boolean => {
      if (!target) {
        return true;
      }
      const signature = JSON.stringify(target);
      return transformedMessages.some((message) => JSON.stringify(message) === signature);
    };

    if (!containsMessage(params.fixedAnchors.systemMessage)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }
    if (!containsMessage(params.fixedAnchors.contextEnvironmentMessage)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }
    if (!containsMessage(params.fixedAnchors.currentUserMessage)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }

    const lastUserMessage = [...transformedMessages].reverse().find((message) => message?.role === 'user');
    if (!lastUserMessage || JSON.stringify(lastUserMessage) !== JSON.stringify(params.fixedAnchors.currentUserMessage)) {
      throw new BadRequestException('SESSION_MEMORY_ENGINE_INVALID_RESPONSE');
    }

    return { messages: transformedMessages };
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
}
