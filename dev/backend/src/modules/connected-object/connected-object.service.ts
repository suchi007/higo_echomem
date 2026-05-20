import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { In, LessThanOrEqual, Repository } from 'typeorm';
import { ConnectedObject, ConnectedObjectState } from './entities/connected-object.entity';
import { UpsertConnectedObjectDto } from './dto/upsert-connected-object.dto';
import { ObjectRefDto } from './dto/object-ref.dto';
import { ConnectedObjectToolBinding } from './entities/connected-object-tool-binding.entity';
import { RegisterConnectedObjectToolDto } from './dto/register-connected-object-tool.dto';
import { ConnectedToolDefinition } from './entities/connected-tool-definition.entity';
import { ConnectedObjectToolCallDto } from './dto/connected-object-tool-call.dto';
import { ConnectedObjectToolCallResult } from './entities/connected-object-tool-call-result.entity';
import { ReportConnectedObjectToolResultDto } from './dto/report-connected-object-tool-result.dto';
import { ConnectedObjectInvocationHubService } from './connected-object-invocation-hub.service';

interface DiscoveryQuery {
  query?: string;
  objectType?: string;
  states?: ConnectedObjectState[];
  limit?: number;
}

const STALE_AFTER_MS = 5 * 60 * 1000;
const CLEANUP_AFTER_MS = 30 * 60 * 1000;
const TOOL_CALL_WAIT_TIMEOUT_MS = 45 * 1000;

type PendingToolCallResolver = (value: ConnectedObjectToolCallResult | null) => void;

@Injectable()
export class ConnectedObjectService {
  private readonly pendingToolCallResolvers = new Map<string, PendingToolCallResolver>();
  private readonly settledToolCallResults = new Map<string, ConnectedObjectToolCallResult>();

  constructor(
    @InjectRepository(ConnectedObject)
    private readonly connectedObjectRepo: Repository<ConnectedObject>,
    @InjectRepository(ConnectedObjectToolBinding)
    private readonly connectedObjectToolBindingRepo: Repository<ConnectedObjectToolBinding>,
    @InjectRepository(ConnectedToolDefinition)
    private readonly connectedToolDefinitionRepo: Repository<ConnectedToolDefinition>,
    @InjectRepository(ConnectedObjectToolCallResult)
    private readonly connectedObjectToolCallResultRepo: Repository<ConnectedObjectToolCallResult>,
    private readonly connectedObjectInvocationHubService: ConnectedObjectInvocationHubService,
  ) {}

  async upsert(userId: string, dto: UpsertConnectedObjectDto) {
    const objectType = dto.objectType.trim();
    const objectIdempotencyKey = this.normalizeKey(dto.objectIdempotencyKey);

    const existing = await this.connectedObjectRepo.findOne({
      where: {
        userId,
        objectType,
        objectIdempotencyKey,
      },
    });

    const now = new Date();
    const nextState = this.computeState(now, now);

    const normalizedOperationSummary = this.normalizeOperationSummary(dto.operationSummary);
    const hasOperationSummary = dto.operationSummary !== undefined;

    if (existing) {
      existing.displayName = dto.displayName?.trim() || existing.displayName || '连接对象';
      if (dto.metadata !== undefined) {
        existing.metadata = dto.metadata;
      }
      if (hasOperationSummary) {
        existing.metadata = this.withOperationSummary(existing.metadata, normalizedOperationSummary);
      }
      existing.lastHeartbeatAt = now;
      existing.staleAt = new Date(now.getTime() + STALE_AFTER_MS);
      existing.cleanupAt = new Date(now.getTime() + CLEANUP_AFTER_MS);
      existing.state = nextState;
      const saved = await this.connectedObjectRepo.save(existing);
      return { object: saved, mode: 'existing' as const };
    }

    const baseMetadata = dto.metadata ?? null;
    const created = this.connectedObjectRepo.create({
      userId,
      objectType,
      objectIdempotencyKey,
      displayName: dto.displayName?.trim() || '连接对象',
      metadata: hasOperationSummary
        ? this.withOperationSummary(baseMetadata, normalizedOperationSummary)
        : baseMetadata,
      lastHeartbeatAt: now,
      staleAt: new Date(now.getTime() + STALE_AFTER_MS),
      cleanupAt: new Date(now.getTime() + CLEANUP_AFTER_MS),
      state: nextState,
    });

    const saved = await this.connectedObjectRepo.save(created);
    return { object: saved, mode: 'created' as const };
  }

  async heartbeat(userId: string, ref: ObjectRefDto, ts?: number): Promise<ConnectedObject> {
    const object = await this.mustFindByRef(userId, ref);
    const now = ts ? new Date(ts) : new Date();
    object.lastHeartbeatAt = now;
    object.staleAt = new Date(now.getTime() + STALE_AFTER_MS);
    object.cleanupAt = new Date(now.getTime() + CLEANUP_AFTER_MS);
    object.state = this.computeState(now, now);
    return this.connectedObjectRepo.save(object);
  }

  async unregister(userId: string, ref: ObjectRefDto): Promise<void> {
    const object = await this.mustFindByRef(userId, ref);
    object.state = 'offline_pending_cleanup';
    object.cleanupAt = new Date();
    await this.connectedObjectRepo.save(object);
  }

  async list(userId: string, state?: ConnectedObjectState): Promise<ConnectedObject[]> {
    await this.purgeExpiredObjects(userId);

    const where = state
      ? { userId, state }
      : { userId };

    const rows = await this.connectedObjectRepo.find({
      where,
      order: { updatedAt: 'DESC' },
    });

    return Promise.all(rows.map((row) => this.refreshState(row)));
  }

  async discovery(userId: string, query: DiscoveryQuery) {
    await this.purgeExpiredObjects(userId);

    const normalizedLimit = Math.min(Math.max(query.limit || 20, 1), 100);
    const rows = await this.connectedObjectRepo.find({
      where: {
        userId,
        ...(query.objectType ? { objectType: query.objectType.trim() } : {}),
        ...(query.states && query.states.length > 0 ? { state: In(query.states) } : {}),
      },
      order: { updatedAt: 'DESC' },
      take: normalizedLimit,
    });

    const refreshed = await Promise.all(rows.map((row) => this.refreshState(row)));
    const q = query.query?.trim().toLowerCase();
    if (!q) {
      return refreshed;
    }

    return refreshed.filter((item) => {
      const text = `${item.displayName} ${item.objectType} ${item.objectIdempotencyKey}`.toLowerCase();
      return text.includes(q);
    });
  }

  async registerTool(userId: string, objectId: string, dto: RegisterConnectedObjectToolDto) {
    const object = await this.mustFindById(userId, objectId);
    const normalizedSchema = this.normalizeInputSchema(dto.inputSchema);
    const toolKey = this.computeToolKey(object.objectType, dto.name, normalizedSchema);

    const existingDef = await this.connectedToolDefinitionRepo.findOne({
      where: { toolKey },
    });

    if (!existingDef) {
      const signatureHash = createHash('sha256')
        .update(this.stableStringify(normalizedSchema))
        .digest('hex');
      await this.connectedToolDefinitionRepo.save(
        this.connectedToolDefinitionRepo.create({
          toolKey,
          objectType: object.objectType,
          normalizedSchema,
          signatureHash,
        }),
      );
    }

    const existingBinding = await this.connectedObjectToolBindingRepo.findOne({
      where: {
        objectId,
        toolName: dto.name,
      },
    });

    if (existingBinding) {
      existingBinding.description = dto.description;
      existingBinding.inputSchema = dto.inputSchema ?? null;
      existingBinding.toolKey = toolKey;
      existingBinding.enabled = true;
      return this.connectedObjectToolBindingRepo.save(existingBinding);
    }

    return this.connectedObjectToolBindingRepo.save(
      this.connectedObjectToolBindingRepo.create({
        objectId,
        toolKey,
        toolName: dto.name,
        description: dto.description,
        inputSchema: dto.inputSchema ?? null,
        enabled: true,
      }),
    );
  }

  async unregisterTool(userId: string, objectId: string, toolName: string): Promise<void> {
    await this.mustFindById(userId, objectId);
    await this.connectedObjectToolBindingRepo.delete({ objectId, toolName });
  }

  async getToolGuide(userId: string, objectId: string, toolName?: string) {
    const object = await this.mustFindById(userId, objectId);

    const bindings = await this.connectedObjectToolBindingRepo.find({
      where: {
        objectId,
        ...(toolName ? { toolName } : {}),
      },
      order: { toolName: 'ASC' },
    });

    return {
      object: this.serializeObject(object),
      tools: bindings.map((item) => ({
        name: item.toolName,
        description: item.description,
        inputSchema: item.inputSchema,
        enabled: item.enabled,
      })),
    };
  }

  async callTool(
    userId: string,
    objectId: string,
    dto: ConnectedObjectToolCallDto,
    options?: { callId?: string; waitTimeoutMs?: number },
  ) {
    const object = await this.mustFindById(userId, objectId);
    await this.assertToolRegistered(objectId, dto.toolName);
    const connectionId = this.resolveConnectionIdFromMetadata(object.metadata);
    if (!connectionId) {
      throw new BadRequestException('CONNECTED_OBJECT_CONNECTION_UNAVAILABLE');
    }

    const callId = this.resolveCallId(options?.callId);

    this.connectedObjectInvocationHubService.publish({
      user_id: userId,
      connection_id: connectionId,
      object_id: object.id,
      object_type: object.objectType,
      object_idempotency_key: object.objectIdempotencyKey,
      call_id: callId,
      tool_name: dto.toolName,
      args: dto.args,
      issued_at: Date.now(),
    });

    const existing = await this.connectedObjectToolCallResultRepo.findOne({
      where: { objectId, callId },
    });

    if (existing) {
      existing.toolName = dto.toolName;
      existing.argsPayload = dto.args;
      existing.ok = null;
      existing.resultPayload = null;
      existing.errorMessage = null;
      await this.connectedObjectToolCallResultRepo.save(existing);
    } else {
      await this.connectedObjectToolCallResultRepo.save(
        this.connectedObjectToolCallResultRepo.create({
          objectId,
          callId,
          toolName: dto.toolName,
          argsPayload: dto.args,
          ok: null,
          resultPayload: null,
          errorMessage: null,
        }),
      );
    }

    const settled = await this.waitForToolCallSettlement(
      objectId,
      callId,
      Math.max(1_000, options?.waitTimeoutMs ?? TOOL_CALL_WAIT_TIMEOUT_MS),
    );

    if (!settled) {
      return {
        callId,
        status: 'failed' as const,
        object: this.serializeObject(object),
        toolName: dto.toolName,
        errorMessage: `tool call timeout after ${options?.waitTimeoutMs ?? TOOL_CALL_WAIT_TIMEOUT_MS}ms`,
      };
    }

    const ok = settled.ok === true;

    return {
      callId,
      status: ok ? ('completed' as const) : ('failed' as const),
      object: this.serializeObject(object),
      toolName: dto.toolName,
      result: settled.resultPayload,
      errorMessage: ok ? null : (settled.errorMessage || 'tool call failed'),
    };
  }

  async reportToolResult(
    userId: string,
    objectId: string,
    dto: ReportConnectedObjectToolResultDto,
  ) {
    await this.mustFindById(userId, objectId);

    const existing = await this.connectedObjectToolCallResultRepo.findOne({
      where: { objectId, callId: dto.callId },
    });
    const fallback = existing ?? await this.connectedObjectToolCallResultRepo.findOne({
      where: { callId: dto.callId },
    });

    const errorMessage = dto.errorMessage ?? dto.error?.message ?? null;

    if (fallback) {
      fallback.objectId = existing ? fallback.objectId : objectId;
      fallback.ok = dto.ok;
      fallback.resultPayload = dto.result;
      fallback.errorMessage = errorMessage;
      const saved = await this.connectedObjectToolCallResultRepo.save(fallback);
      this.settledToolCallResults.set(this.callResultKey(saved.callId), saved);
      this.resolvePendingToolCall(saved.objectId, saved.callId, saved);
      return saved;
    }

    const saved = await this.connectedObjectToolCallResultRepo.save(
      this.connectedObjectToolCallResultRepo.create({
        objectId,
        callId: dto.callId,
        toolName: 'unknown',
        argsPayload: null,
        ok: dto.ok,
        resultPayload: dto.result,
        errorMessage,
      }),
    );
    this.settledToolCallResults.set(this.callResultKey(saved.callId), saved);
    this.resolvePendingToolCall(saved.objectId, saved.callId, saved);
    return saved;
  }

  async getObjectEvents(userId: string, objectId: string) {
    await this.mustFindById(userId, objectId);
    return {
      items: [],
      nextCursor: null,
    };
  }

  async getOperationSummary(userId: string, objectId: string): Promise<string | undefined> {
    const object = await this.connectedObjectRepo.findOne({
      where: {
        id: objectId,
        userId,
      },
    });

    if (!object) {
      return undefined;
    }

    return this.extractOperationSummary(object.metadata);
  }

  async resolveConnectionIdByObjectId(userId: string, objectId: string): Promise<string> {
    const object = await this.connectedObjectRepo.findOne({
      where: {
        id: objectId,
        userId,
      },
      select: {
        id: true,
        metadata: true,
      },
    });

    if (!object) {
      throw new NotFoundException('连接对象不存在');
    }

    return this.resolveConnectionIdFromMetadata(object.metadata);
  }

  private async mustFindByRef(userId: string, ref: ObjectRefDto): Promise<ConnectedObject> {
    const object = await this.connectedObjectRepo.findOne({
      where: {
        userId,
        objectType: ref.objectType.trim(),
        objectIdempotencyKey: this.normalizeKey(ref.objectIdempotencyKey),
      },
    });

    if (!object) {
      throw new NotFoundException('连接对象不存在');
    }

    return this.refreshState(object);
  }

  private async mustFindById(userId: string, objectId: string): Promise<ConnectedObject> {
    const object = await this.connectedObjectRepo.findOne({
      where: {
        id: objectId,
        userId,
      },
    });

    if (!object) {
      throw new NotFoundException('连接对象不存在');
    }

    return this.refreshState(object);
  }

  private async assertToolRegistered(objectId: string, toolName: string): Promise<void> {
    const tool = await this.connectedObjectToolBindingRepo.findOne({
      where: { objectId, toolName, enabled: true },
    });

    if (!tool) {
      throw new BadRequestException('对象工具未注册');
    }
  }

  private normalizeInputSchema(schema?: Record<string, unknown>): Record<string, unknown> {
    const draft = schema ? JSON.parse(JSON.stringify(schema)) : {};
    if (!draft || typeof draft !== 'object') {
      return {};
    }

    const root = draft as Record<string, unknown>;
    if (Array.isArray(root.required)) {
      root.required = [...root.required].map((item) => String(item)).sort();
    }

    return this.pruneSchemaNoise(root);
  }

  private pruneSchemaNoise(value: unknown): any {
    if (Array.isArray(value)) {
      return value.map((item) => this.pruneSchemaNoise(item));
    }

    if (!value || typeof value !== 'object') {
      return value;
    }

    const obj = value as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(obj)) {
      if (key === 'description' || key === 'example' || key === 'examples') {
        continue;
      }
      next[key] = this.pruneSchemaNoise(obj[key]);
    }
    return next;
  }

  private computeToolKey(objectType: string, toolName: string, normalizedSchema: Record<string, unknown>): string {
    const canonical = `${objectType.trim()}\n${toolName.trim()}\n${this.stableStringify(normalizedSchema)}`;
    return createHash('sha256').update(canonical).digest('hex');
  }

  private stableStringify(value: unknown): string {
    const normalize = (input: unknown): unknown => {
      if (Array.isArray(input)) {
        return input.map(normalize);
      }

      if (!input || typeof input !== 'object') {
        return input;
      }

      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(input as Record<string, unknown>).sort()) {
        sorted[key] = normalize((input as Record<string, unknown>)[key]);
      }
      return sorted;
    };

    return JSON.stringify(normalize(value));
  }

  private normalizeKey(key: string): string {
    return key.trim();
  }

  private normalizeOperationSummary(summary?: string): string | undefined {
    if (typeof summary !== 'string') {
      return undefined;
    }

    const normalized = summary.replace(/\s+/g, ' ').trim();
    if (!normalized) {
      return undefined;
    }

    return normalized.slice(0, 150);
  }

  private resolveConnectionIdFromMetadata(metadata: Record<string, unknown> | null | undefined): string {
    if (!metadata || typeof metadata !== 'object') {
      return '';
    }

    const raw = (metadata as Record<string, unknown>).__higoConnectionId;
    return typeof raw === 'string' ? raw.trim() : '';
  }

  private withOperationSummary(
    metadata: Record<string, unknown> | null | undefined,
    operationSummary?: string,
  ): Record<string, unknown> | null {
    const next = metadata && typeof metadata === 'object'
      ? { ...metadata }
      : {};

    if (operationSummary) {
      next.operationSummary = operationSummary;
      return next;
    }

    if (typeof next.operationSummary === 'string') {
      delete next.operationSummary;
    }

    return Object.keys(next).length > 0 ? next : null;
  }

  private extractOperationSummary(metadata: Record<string, unknown> | null | undefined): string | undefined {
    if (!metadata || typeof metadata !== 'object') {
      return undefined;
    }

    const value = (metadata as Record<string, unknown>).operationSummary;
    return this.normalizeOperationSummary(typeof value === 'string' ? value : undefined);
  }

  private resolveCallId(candidate?: string): string {
    const normalized = (candidate || '').trim();
    if (!normalized) {
      return `call_${randomUUID().replace(/-/g, '')}`;
    }
    if (normalized.length > 120) {
      throw new BadRequestException('callId 长度不能超过 120');
    }
    return normalized;
  }

  private waiterKey(objectId: string, callId: string): string {
    return `${objectId}:${callId}`;
  }

  private callResultKey(callId: string): string {
    return `call:${callId}`;
  }

  private resolvePendingToolCall(objectId: string, callId: string, value: ConnectedObjectToolCallResult): void {
    const key = this.waiterKey(objectId, callId);
    const resolver = this.pendingToolCallResolvers.get(key);
    if (!resolver) {
      return;
    }
    this.pendingToolCallResolvers.delete(key);
    resolver(value);
  }

  private async waitForToolCallSettlement(
    objectId: string,
    callId: string,
    timeoutMs: number,
  ): Promise<ConnectedObjectToolCallResult | null> {
    const cacheHit = this.settledToolCallResults.get(this.callResultKey(callId));
    if (cacheHit && cacheHit.ok !== null) {
      return cacheHit;
    }

    const readSettled = async (): Promise<ConnectedObjectToolCallResult | null> => {
      const exact = await this.connectedObjectToolCallResultRepo.findOne({
        where: { objectId, callId },
      });
      if (exact && exact.ok !== null) {
        return exact;
      }

      const global = exact ?? await this.connectedObjectToolCallResultRepo.findOne({
        where: { callId },
      });
      if (global && global.ok !== null) {
        return global;
      }

      return null;
    };

    const initial = await readSettled();
    if (initial) {
      this.settledToolCallResults.set(this.callResultKey(callId), initial);
      return initial;
    }

    const key = this.waiterKey(objectId, callId);
    return new Promise<ConnectedObjectToolCallResult | null>((resolve) => {
      const poll = () => {
        void readSettled()
          .then((settled) => {
            if (settled) {
              this.settledToolCallResults.set(this.callResultKey(callId), settled);
              const resolver = this.pendingToolCallResolvers.get(key);
              if (resolver) {
                this.pendingToolCallResolvers.delete(key);
                resolver(settled);
              } else {
                resolve(settled);
              }
              return;
            }

            if (Date.now() >= deadlineAt) {
              this.pendingToolCallResolvers.delete(key);
              resolve(null);
              return;
            }

            pollTimer = setTimeout(poll, 250);
          })
          .catch(() => {
            if (Date.now() >= deadlineAt) {
              this.pendingToolCallResolvers.delete(key);
              resolve(null);
              return;
            }

            pollTimer = setTimeout(poll, 250);
          });
      };

      const deadlineAt = Date.now() + timeoutMs;
      let pollTimer: ReturnType<typeof setTimeout> | null = null;

      const resolver: PendingToolCallResolver = (value) => {
        if (pollTimer) {
          clearTimeout(pollTimer);
        }
        if (value) {
          this.settledToolCallResults.set(this.callResultKey(callId), value);
        }
        resolve(value);
      };

      this.pendingToolCallResolvers.set(key, resolver);

      pollTimer = setTimeout(poll, 0);
      setTimeout(() => {
        const current = this.pendingToolCallResolvers.get(key);
        if (current === resolver) {
          this.pendingToolCallResolvers.delete(key);
          resolve(null);
        }
      }, timeoutMs + 10);
    });
  }

  private computeState(lastHeartbeatAt: Date | null, now: Date): ConnectedObjectState {
    if (!lastHeartbeatAt) {
      return 'offline_pending_cleanup';
    }

    const diff = now.getTime() - lastHeartbeatAt.getTime();
    if (diff <= STALE_AFTER_MS) {
      return 'online';
    }
    if (diff <= CLEANUP_AFTER_MS) {
      return 'stale';
    }
    return 'offline_pending_cleanup';
  }

  private async refreshState(object: ConnectedObject): Promise<ConnectedObject> {
    const now = new Date();
    const expected = this.computeState(object.lastHeartbeatAt, now);
    if (expected === object.state) {
      return object;
    }

    object.state = expected;
    if (object.lastHeartbeatAt) {
      object.staleAt = new Date(object.lastHeartbeatAt.getTime() + STALE_AFTER_MS);
      object.cleanupAt = new Date(object.lastHeartbeatAt.getTime() + CLEANUP_AFTER_MS);
    }

    return this.connectedObjectRepo.save(object);
  }

  private async purgeExpiredObjects(userId: string): Promise<void> {
    const now = new Date();
    await this.connectedObjectRepo.delete({
      userId,
      cleanupAt: LessThanOrEqual(now),
    });
  }

  serializeObject(object: ConnectedObject) {
    return {
      id: object.id,
      objectType: object.objectType,
      objectIdempotencyKey: object.objectIdempotencyKey,
      displayName: object.displayName,
      metadata: object.metadata,
      state: object.state,
      lastHeartbeatAt: object.lastHeartbeatAt?.toISOString(),
      staleAt: object.staleAt?.toISOString(),
      cleanupAt: object.cleanupAt?.toISOString(),
      createdAt: object.createdAt?.toISOString(),
      updatedAt: object.updatedAt?.toISOString(),
    };
  }
}
