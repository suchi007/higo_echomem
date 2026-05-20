import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { EncryptionService } from '../../../common/services/encryption.service';
import { SshCapabilityAuthBinding } from '../entities/ssh-capability-auth-binding.entity';
import { SshCapabilityMappingService } from './ssh-capability-mapping.service';

export class CapabilityHttpError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly detail?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface CapabilityExecutionBinding {
  executionId: string;
  sessionId: string;
  sshEnvironmentId: string;
  contextPath: string;
  mappingId: string;
  allowedMethods: string[];
}

export interface CapabilityExecutionAuthContext extends CapabilityExecutionBinding {
  authKey: string;
  baseUrl: string;
  helpUrl: string;
}

interface StoredBinding extends CapabilityExecutionBinding {
  authKey: string;
  keyHash: string;
  contextBindingKey: string;
}

@Injectable()
export class SshCapabilityExecutionAuthService implements OnModuleDestroy, OnModuleInit {
  private readonly logger = new Logger(SshCapabilityExecutionAuthService.name);
  private readonly bindingByExecutionId = new Map<string, StoredBinding>();
  private readonly bindingByKeyHash = new Map<string, StoredBinding>();
  private readonly bindingByContextBindingKey = new Map<string, StoredBinding>();
  private readonly defaultAllowedMethods = ['model.call', 'model.call.await', 'focus.update', 'sub_agent.launch', 'sub_agent.await', 'sub_agent.query'];

  constructor(
    private readonly mappingService: SshCapabilityMappingService,
    @InjectRepository(SshCapabilityAuthBinding)
    private readonly bindingRepository: Repository<SshCapabilityAuthBinding>,
    private readonly encryptionService: EncryptionService,
  ) {}

  async onModuleInit(): Promise<void> {
    const restoredBindings = await this.restoreActiveBindings();
    await this.bootstrapCapabilityRuntimeFiles(restoredBindings);
  }

  onModuleDestroy(): void {
    this.bindingByExecutionId.clear();
    this.bindingByKeyHash.clear();
    this.bindingByContextBindingKey.clear();
  }

  async issueExecutionAuthContext(params: {
    sessionId: string;
    sshEnvironmentId: string;
    contextPath: string;
    userId?: string;
    allowedMethods?: string[];
  }): Promise<CapabilityExecutionAuthContext> {
    const mapping = await this.mappingService.ensureMapping(params.sessionId, params.sshEnvironmentId, params.userId);
    const contextBindingKey = this.computeContextBindingKey(params.sessionId, params.sshEnvironmentId, params.contextPath);
    const requestedAllowedMethods = params.allowedMethods?.length
      ? [...params.allowedMethods]
      : [...this.defaultAllowedMethods];

    const existing = this.bindingByContextBindingKey.get(contextBindingKey);
    if (existing) {
      existing.mappingId = mapping.mappingId;
      existing.allowedMethods = Array.from(new Set([...existing.allowedMethods, ...requestedAllowedMethods]));
      await this.persistBinding(existing);

      return {
        executionId: existing.executionId,
        sessionId: existing.sessionId,
        sshEnvironmentId: existing.sshEnvironmentId,
        contextPath: existing.contextPath,
        mappingId: existing.mappingId,
        allowedMethods: [...existing.allowedMethods],
        authKey: existing.authKey,
        baseUrl: mapping.baseUrl,
        helpUrl: mapping.helpUrl,
      };
    }

    const existingRecord = await this.bindingRepository.findOne({
      where: {
        sessionId: params.sessionId,
        sshEnvironmentId: params.sshEnvironmentId,
        contextPath: params.contextPath,
      },
    });

    if (existingRecord && existingRecord.status === 'active') {
      const restored = this.hydrateFromRecord(existingRecord);
      if (restored) {
        restored.mappingId = mapping.mappingId;
        restored.allowedMethods = Array.from(new Set([...restored.allowedMethods, ...requestedAllowedMethods]));
        this.bindToMemory(restored);
        await this.persistBinding(restored);

        return {
          executionId: restored.executionId,
          sessionId: restored.sessionId,
          sshEnvironmentId: restored.sshEnvironmentId,
          contextPath: restored.contextPath,
          mappingId: restored.mappingId,
          allowedMethods: [...restored.allowedMethods],
          authKey: restored.authKey,
          baseUrl: mapping.baseUrl,
          helpUrl: mapping.helpUrl,
        };
      }
    }

    const executionId = randomUUID();
    const authKey = randomBytes(32).toString('base64url');
    const keyHash = this.computeHash(authKey);
    const binding: StoredBinding = {
      executionId,
      sessionId: params.sessionId,
      sshEnvironmentId: params.sshEnvironmentId,
      contextPath: params.contextPath,
      mappingId: mapping.mappingId,
      allowedMethods: requestedAllowedMethods,
      authKey,
      keyHash,
      contextBindingKey,
    };

    this.bindToMemory(binding);
    await this.persistBinding(binding);

    return {
      executionId: binding.executionId,
      sessionId: binding.sessionId,
      sshEnvironmentId: binding.sshEnvironmentId,
      contextPath: binding.contextPath,
      mappingId: binding.mappingId,
      allowedMethods: [...binding.allowedMethods],
      authKey,
      baseUrl: mapping.baseUrl,
      helpUrl: mapping.helpUrl,
    };
  }

  authorize(authHeader: string | undefined, requestedMethod?: string): CapabilityExecutionBinding {
    const authKey = this.extractBearer(authHeader, requestedMethod);
    const keyHash = this.computeHash(authKey);
    const binding = this.bindingByKeyHash.get(keyHash);
    if (!binding) {
      this.logger.warn(
        `Capability auth rejected reason=invalid_key method=${requestedMethod || '-'} keyHashPrefix=${keyHash.slice(0, 8)}`,
      );
      throw new CapabilityHttpError('CAP_UNAUTHORIZED', 'auth key missing or invalid', 401);
    }
    if (requestedMethod && !binding.allowedMethods.includes(requestedMethod)) {
      this.logger.warn(
        `Capability auth rejected reason=method_not_allowed method=${requestedMethod} executionId=${binding.executionId} sessionId=${binding.sessionId} contextPath=${binding.contextPath}`,
      );
      throw new CapabilityHttpError('CAP_METHOD_NOT_ALLOWED', `method ${requestedMethod} is not allowed`, 403, {
        method: requestedMethod,
      });
    }

    return {
      executionId: binding.executionId,
      sessionId: binding.sessionId,
      sshEnvironmentId: binding.sshEnvironmentId,
      contextPath: binding.contextPath,
      mappingId: binding.mappingId,
      allowedMethods: [...binding.allowedMethods],
    };
  }

  authorizeOptional(authHeader: string | undefined): CapabilityExecutionBinding | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }

    const authKey = authHeader.slice('Bearer '.length).trim();
    if (!authKey) {
      return null;
    }

    const keyHash = this.computeHash(authKey);
    const binding = this.bindingByKeyHash.get(keyHash);
    if (!binding) {
      return null;
    }

    return {
      executionId: binding.executionId,
      sessionId: binding.sessionId,
      sshEnvironmentId: binding.sshEnvironmentId,
      contextPath: binding.contextPath,
      mappingId: binding.mappingId,
      allowedMethods: [...binding.allowedMethods],
    };
  }

  revokeExecution(executionId: string): void {
    const binding = this.bindingByExecutionId.get(executionId);
    if (!binding) {
      return;
    }

    this.bindingByExecutionId.delete(executionId);
    this.bindingByKeyHash.delete(binding.keyHash);
    this.bindingByContextBindingKey.delete(binding.contextBindingKey);

    void this.bindingRepository
      .update({ executionId }, { status: 'revoked' })
      .catch((error) => this.logger.warn(`Failed to revoke persisted capability binding executionId=${executionId}: ${error?.message || error}`));
  }

  private async restoreActiveBindings(): Promise<StoredBinding[]> {
    const rows = await this.bindingRepository.find({ where: { status: 'active' } });
    let restoredCount = 0;
    const restoredBindings: StoredBinding[] = [];

    for (const row of rows) {
      const binding = this.hydrateFromRecord(row);
      if (!binding) {
        continue;
      }
      this.bindToMemory(binding);
      restoredBindings.push(binding);
      restoredCount += 1;
    }

    if (restoredCount > 0) {
      this.logger.log(`Restored ${restoredCount} active capability auth binding(s) from persistence`);
    }

    return restoredBindings;
  }

  private async bootstrapCapabilityRuntimeFiles(bindings: StoredBinding[]): Promise<void> {
    if (bindings.length === 0) {
      return;
    }

    const bindingsBySessionEnv = new Map<string, { sessionId: string; sshEnvironmentId: string; allowedMethods: Set<string> }>();
    for (const binding of bindings) {
      const scopeKey = `${binding.sessionId}::${binding.sshEnvironmentId}`;
      const existing = bindingsBySessionEnv.get(scopeKey);
      if (existing) {
        for (const method of binding.allowedMethods) {
          existing.allowedMethods.add(method);
        }
        continue;
      }

      bindingsBySessionEnv.set(scopeKey, {
        sessionId: binding.sessionId,
        sshEnvironmentId: binding.sshEnvironmentId,
        allowedMethods: new Set(binding.allowedMethods),
      });
    }

    let restoredRuntimeCount = 0;
    for (const scope of bindingsBySessionEnv.values()) {
      try {
        await this.mappingService.updateCapabilityPropertiesFile(
          scope.sessionId,
          scope.sshEnvironmentId,
          {
            allowedMethods: Array.from(scope.allowedMethods),
          },
        );
        restoredRuntimeCount += 1;
      } catch (error) {
        this.logger.warn(
          `Failed to restore capability runtime file session=${scope.sessionId} env=${scope.sshEnvironmentId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (restoredRuntimeCount > 0) {
      this.logger.log(`Restored capability runtime files for ${restoredRuntimeCount} session/env scope(s)`);
    }
  }

  private bindToMemory(binding: StoredBinding): void {
    this.bindingByExecutionId.set(binding.executionId, binding);
    this.bindingByKeyHash.set(binding.keyHash, binding);
    this.bindingByContextBindingKey.set(binding.contextBindingKey, binding);
  }

  private async persistBinding(binding: StoredBinding): Promise<void> {
    const existingRecord =
      (await this.bindingRepository.findOne({
        where: {
          sessionId: binding.sessionId,
          sshEnvironmentId: binding.sshEnvironmentId,
          contextPath: binding.contextPath,
        },
      })) ?? (await this.bindingRepository.findOne({ where: { executionId: binding.executionId } }));

    const target = existingRecord ?? this.bindingRepository.create();
    target.executionId = binding.executionId;
    target.sessionId = binding.sessionId;
    target.sshEnvironmentId = binding.sshEnvironmentId;
    target.contextPath = binding.contextPath;
    target.mappingId = binding.mappingId;
    target.authKeyHash = binding.keyHash;
    target.authKeyEncrypted = this.encryptionService.encrypt(binding.authKey);
    target.allowedMethodsJson = JSON.stringify(binding.allowedMethods);
    target.status = 'active';

    await this.bindingRepository.save(target);
  }

  private hydrateFromRecord(record: SshCapabilityAuthBinding): StoredBinding | null {
    try {
      const authKey = this.encryptionService.decrypt(record.authKeyEncrypted);
      const allowedMethods = this.parseAllowedMethods(record.allowedMethodsJson);

      return {
        executionId: record.executionId,
        sessionId: record.sessionId,
        sshEnvironmentId: record.sshEnvironmentId,
        contextPath: record.contextPath,
        mappingId: record.mappingId,
        allowedMethods,
        authKey,
        keyHash: record.authKeyHash,
        contextBindingKey: this.computeContextBindingKey(record.sessionId, record.sshEnvironmentId, record.contextPath),
      };
    } catch (error) {
      this.logger.warn(
        `Skipped invalid persisted capability binding executionId=${record.executionId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private parseAllowedMethods(payload: string): string[] {
    try {
      const parsed = JSON.parse(payload);
      if (!Array.isArray(parsed)) {
        return [...this.defaultAllowedMethods];
      }
      return parsed.filter((method): method is string => typeof method === 'string' && method.length > 0);
    } catch {
      return [...this.defaultAllowedMethods];
    }
  }

  private computeContextBindingKey(sessionId: string, sshEnvironmentId: string, contextPath: string): string {
    return `${sessionId}::${sshEnvironmentId}::${contextPath}`;
  }

  private extractBearer(authHeader: string | undefined, requestedMethod?: string): string {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      this.logger.warn(
        `Capability auth rejected reason=missing_bearer method=${requestedMethod || '-'} hasAuthHeader=${Boolean(authHeader)}`,
      );
      throw new CapabilityHttpError('CAP_UNAUTHORIZED', 'missing bearer auth key', 401);
    }
    const authKey = authHeader.slice('Bearer '.length).trim();
    if (!authKey) {
      this.logger.warn(
        `Capability auth rejected reason=empty_bearer method=${requestedMethod || '-'} hasAuthHeader=true`,
      );
      throw new CapabilityHttpError('CAP_UNAUTHORIZED', 'missing bearer auth key', 401);
    }
    return authKey;
  }

  private computeHash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }
}