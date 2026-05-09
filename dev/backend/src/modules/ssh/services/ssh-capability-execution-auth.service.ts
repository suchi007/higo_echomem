import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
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
export class SshCapabilityExecutionAuthService implements OnModuleDestroy {
  private readonly logger = new Logger(SshCapabilityExecutionAuthService.name);
  private readonly bindingByExecutionId = new Map<string, StoredBinding>();
  private readonly bindingByKeyHash = new Map<string, StoredBinding>();
  private readonly bindingByContextBindingKey = new Map<string, StoredBinding>();
  private readonly defaultAllowedMethods = ['model.call', 'focus.update', 'sub_agent.launch', 'sub_agent.await', 'sub_agent.status', 'sub_agent.query'];

  constructor(private readonly mappingService: SshCapabilityMappingService) {}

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

    this.bindingByExecutionId.set(executionId, binding);
    this.bindingByKeyHash.set(keyHash, binding);
    this.bindingByContextBindingKey.set(contextBindingKey, binding);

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