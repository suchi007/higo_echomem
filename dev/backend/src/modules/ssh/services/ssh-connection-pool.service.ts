import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SshEnvironment } from '../entities/ssh-environment.entity';
import { SSHConnection, SSHConnectionConfig } from './ssh-connection';
import { ConnectionState } from '../enums/connection-state.enum';
import { EncryptionService } from '../../../common/services/encryption.service';

interface PoolEntry {
  connection: SSHConnection;
  promise: Promise<SSHConnection> | null;
  requestQueue: Array<{
    resolve: (value: SSHConnection) => void;
    reject: (reason: Error) => void;
  }>;
}

@Injectable()
export class SshConnectionPoolService implements OnModuleDestroy, OnModuleInit {
  private readonly logger = new Logger(SshConnectionPoolService.name);
  private readonly pool = new Map<string, PoolEntry>();
  private readonly capabilityHolds = new Map<string, number>();
  private readonly reconnectTimers = new Map<string, NodeJS.Timeout>();
  private readonly reconnectInFlight = new Set<string>();
  private readonly lastDropHandledAtByEnvId = new Map<string, number>();
  private readonly suppressDropHandling = new Set<string>();
  private periodicHealthProbeTimer: NodeJS.Timeout | null = null;
  private readonly healthProbeDueAtByEnvId = new Map<string, number>();
  private readonly healthProbeInFlight = new Set<string>();
  private readonly dropDedupWindowMs = 1500;
  private readonly healthProbeIntervalMs = 30 * 60 * 1000;
  private readonly healthProbeTickMs = 30 * 1000;
  private readonly healthProbeRetryDelayMs = 60 * 1000;
  private readonly startupRecoveryJitterMs = 3000;
  private readonly minRetryMs = 5000;
  private readonly maxRetryMs = 30 * 60 * 1000;
  private readonly maxRetryAttempts = 5;
  private readonly recentSuccessWindowMs = 24 * 60 * 60 * 1000;

  constructor(
    @InjectRepository(SshEnvironment)
    private readonly sshEnvRepository: Repository<SshEnvironment>,
    private readonly encryptionService: EncryptionService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.bootstrapAutoReconnectCandidates();
    this.startPeriodicHealthProbes();
  }

  async onModuleDestroy() {
    this.logger.log('Shutting down SSH connection pool...');
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    this.reconnectInFlight.clear();
    this.lastDropHandledAtByEnvId.clear();
    this.healthProbeInFlight.clear();
    this.healthProbeDueAtByEnvId.clear();
    if (this.periodicHealthProbeTimer) {
      clearInterval(this.periodicHealthProbeTimer);
      this.periodicHealthProbeTimer = null;
    }

    for (const [envId, entry] of this.pool.entries()) {
      try {
        await entry.connection.disconnect();
        this.logger.log(`Disconnected SSH environment: ${envId}`);
      } catch (err) {
        this.logger.error(`Error disconnecting ${envId}:`, err);
      }
    }
    this.pool.clear();
  }

  async getConnection(envId: string, userId?: string): Promise<SSHConnection> {
    const entry = this.getOrCreateEntry(envId);
    const connection = entry.connection;
    const state = connection.getState();

    // 如果已连接，直接使用
    if (state === ConnectionState.CONNECTED) {
      await this.reconcileConnectedState(envId);
      connection.resetIdleTimer();
      return connection;
    }

    // 如果正在连接中，排队等待
    if (state === ConnectionState.CONNECTING && entry.promise) {
      return this.waitForConnection(envId);
    }

    // 需要新建连接
    return this.createConnection(envId, userId);
  }

  async getConnectionConfig(envId: string, userId?: string): Promise<SSHConnectionConfig> {
    const where = userId
      ? { id: envId, ownerUserId: userId }
      : { id: envId };
    const env = await this.sshEnvRepository.findOne({ where });
    if (!env) {
      throw new Error(`SSH environment not found: ${envId}`);
    }

    return {
      host: env.host,
      port: env.port,
      username: env.username,
      authType: env.authType,
      authValue: this.encryptionService.decrypt(env.authValue),
    };
  }

  async releaseConnection(envId: string): Promise<void> {
    const entry = this.pool.get(envId);
    if (!entry) return;

    // 检查是否有排队的请求
    if (entry.requestQueue.length > 0) {
      // 有等待的请求，直接交给下一个
      const next = entry.requestQueue.shift()!;
      next.resolve(entry.connection);
      return;
    }

    if ((this.capabilityHolds.get(envId) || 0) > 0) {
      this.logger.debug(`Skip idle timer for ${envId} because capability hold is active`);
      return;
    }

    // 启动空闲计时器
    entry.connection.startIdleTimer(() => {
      this.logger.log(`SSH environment ${envId} idle timeout, disconnecting...`);
      this.disconnect(envId);
    });
  }

  async healthCheck(envId: string): Promise<'healthy' | 'unhealthy' | 'disconnected'> {
    const entry = this.pool.get(envId);
    if (!entry) {
      return 'disconnected';
    }

    const connection = entry.connection;
    if (!connection.isConnected()) {
      return 'disconnected';
    }

    const isHealthy = await connection.healthCheck();
    return isHealthy ? 'healthy' : 'unhealthy';
  }

  async touchEnvironmentCheckActivity(envId: string): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      lastCheckAt: new Date(),
    });
  }

  async disconnect(envId: string): Promise<void> {
    const entry = this.pool.get(envId);
    if (!entry) return;

    this.suppressDropHandling.add(envId);
    try {
      await entry.connection.disconnect();
    } catch (err) {
      this.logger.error(`Error disconnecting ${envId}:`, err);
    } finally {
      this.suppressDropHandling.delete(envId);
      this.pool.delete(envId);
      this.capabilityHolds.delete(envId);
      this.lastDropHandledAtByEnvId.delete(envId);
      this.healthProbeDueAtByEnvId.delete(envId);
      this.healthProbeInFlight.delete(envId);
    }
  }

  async restart(envId: string): Promise<void> {
    await this.disconnect(envId);
  }

  async forceReconnect(envId: string, userId?: string): Promise<void> {
    this.clearReconnectTimer(envId);
    const now = new Date();
    const nextAttemptAt = new Date(now.getTime() + this.minRetryMs);
    this.logger.log(
      `Force reconnect requested env=${envId} nextAttemptInMs=${this.minRetryMs}`,
    );
    await this.transitionToReconnectingResetStart(envId, {
      lastActiveAt: now,
      reconnectFailureCount: 0,
      reconnectFirstFailureAt: null,
      reconnectLastAttemptAt: null,
      reconnectNextAttemptAt: nextAttemptAt,
      reconnectLastError: null,
      reconnectDeadAt: null,
    });

    await this.disconnect(envId);
    this.scheduleReconnect(envId, this.minRetryMs, 'backoff', userId);
  }

  async touchEnvironmentActivity(envId: string): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      lastActiveAt: new Date(),
      lastCheckAt: new Date(),
    });
  }

  acquireCapabilityHold(envId: string): void {
    const next = (this.capabilityHolds.get(envId) || 0) + 1;
    this.capabilityHolds.set(envId, next);
    const entry = this.pool.get(envId);
    if (entry) {
      entry.connection.resetIdleTimer();
    }
  }

  releaseCapabilityHold(envId: string): void {
    const current = this.capabilityHolds.get(envId) || 0;
    if (current <= 1) {
      this.capabilityHolds.delete(envId);
    } else {
      this.capabilityHolds.set(envId, current - 1);
    }

    void this.releaseConnection(envId).catch(() => undefined);
  }

  private getOrCreateEntry(envId: string): PoolEntry {
    let entry = this.pool.get(envId);
    if (!entry) {
      const connection = new SSHConnection({
        host: '',
        port: 22,
        username: '',
        authType: 'password',
        authValue: '',
      });

      connection.on('close', () => {
        this.pool.delete(envId);
        void this.handleDroppedConnectionEvent(envId, 'closed').catch(() => undefined);
      });

      connection.on('error', (err) => {
        this.logger.error(`SSH connection error for ${envId}:`, err);
        void this.handleDroppedConnectionEvent(
          envId,
          err instanceof Error ? err.message : String(err),
        ).catch(() => undefined);
      });

      entry = {
        connection,
        promise: null,
        requestQueue: [],
      };
      this.pool.set(envId, entry);
    }
    return entry;
  }

  private async createConnection(envId: string, userId?: string): Promise<SSHConnection> {
    const entry = this.pool.get(envId)!;
    const connection = entry.connection;

    const config = await this.getConnectionConfig(envId, userId);

    // 创建新的连接实例
    const newConnection = new SSHConnection(config);
    newConnection.on('close', () => {
      this.pool.delete(envId);
      void this.handleDroppedConnectionEvent(envId, 'closed').catch(() => undefined);
    });
    newConnection.on('error', (err) => {
      this.logger.error(`SSH connection error for ${envId}:`, err);
      void this.handleDroppedConnectionEvent(
        envId,
        err instanceof Error ? err.message : String(err),
      ).catch(() => undefined);
    });

    entry.connection = newConnection;

    entry.promise = newConnection
      .connect()
      .then(async () => {
        entry.promise = null;
        await this.markReconnectSuccess(envId);
        this.resolveQueuedRequests(entry, newConnection);
        return newConnection;
      })
      .catch(async (error) => {
        entry.promise = null;
        this.rejectQueuedRequests(entry, error instanceof Error ? error : new Error(String(error)));
        await this.recordReconnectFailureAndSchedule(envId, error instanceof Error ? error.message : String(error));
        throw error;
      });

    return entry.promise;
  }

  private waitForConnection(envId: string): Promise<SSHConnection> {
    const entry = this.pool.get(envId)!;
    return new Promise((resolve, reject) => {
      entry.requestQueue.push({ resolve, reject });
    });
  }

  getConnectionState(envId: string): ConnectionState {
    const entry = this.pool.get(envId);
    if (!entry) {
      return ConnectionState.DISCONNECTED;
    }
    return entry.connection.getState();
  }

  /**
   * 获取所有SSH环境列表
   */
  async getAllEnvironments(userId: string): Promise<SshEnvironment[]> {
    return this.sshEnvRepository.find({
      where: { ownerUserId: userId },
      order: { createdAt: 'DESC' },
    });
  }

  private resolveQueuedRequests(entry: PoolEntry, connection: SSHConnection): void {
    while (entry.requestQueue.length > 0) {
      const queued = entry.requestQueue.shift();
      queued?.resolve(connection);
    }
  }

  private rejectQueuedRequests(entry: PoolEntry, error: Error): void {
    while (entry.requestQueue.length > 0) {
      const queued = entry.requestQueue.shift();
      queued?.reject(error);
    }
  }

  private async bootstrapAutoReconnectCandidates(): Promise<void> {
    const candidates = await this.sshEnvRepository.find();
    const now = Date.now();

    for (const env of candidates) {
      if (env.reconnectState === 'dead') {
        continue;
      }

      const activityAnchor = env.lastActiveAt ?? env.lastConnectSuccessAt;
      if (!activityAnchor) {
        continue;
      }

      const elapsed = now - new Date(activityAnchor).getTime();
      if (elapsed > this.recentSuccessWindowMs) {
        continue;
      }

      const delay = this.minRetryMs + Math.floor(Math.random() * this.startupRecoveryJitterMs);
      this.scheduleReconnect(env.id, delay, 'startup', env.ownerUserId);
    }
  }

  private async handleConnectionDrop(envId: string, reason: string): Promise<void> {
    await this.recordReconnectFailureAndSchedule(envId, reason);
  }

  private async handleDroppedConnectionEvent(envId: string, reason: string): Promise<void> {
    if (this.suppressDropHandling.has(envId)) {
      return;
    }

    const now = Date.now();
    const lastHandledAt = this.lastDropHandledAtByEnvId.get(envId) || 0;
    if (now - lastHandledAt < this.dropDedupWindowMs) {
      this.logger.debug(`Skip duplicated drop event env=${envId} reason=${reason}`);
      return;
    }

    this.lastDropHandledAtByEnvId.set(envId, now);
    await this.handleConnectionDrop(envId, reason);
  }

  private async markReconnectSuccess(envId: string): Promise<void> {
    this.clearReconnectTimer(envId);
    this.logger.log(`Reconnect succeeded env=${envId}`);
    const now = new Date();
    await this.transitionToIdle(envId, {
      lastConnectSuccessAt: now,
      lastActiveAt: now,
      lastCheckAt: now,
      reconnectFailureCount: 0,
      reconnectFirstFailureAt: null,
      reconnectLastAttemptAt: null,
      reconnectNextAttemptAt: null,
      reconnectLastError: null,
      reconnectDeadAt: null,
    });
  }

  private async reconcileConnectedState(envId: string): Promise<void> {
    const env = await this.sshEnvRepository.findOne({ where: { id: envId } });
    if (!env || env.reconnectState === 'idle') {
      return;
    }

    this.clearReconnectTimer(envId);
    const now = new Date();
    await this.transitionToIdle(envId, {
      lastConnectSuccessAt: env.lastConnectSuccessAt ?? now,
      lastActiveAt: now,
      lastCheckAt: now,
      reconnectFailureCount: 0,
      reconnectFirstFailureAt: null,
      reconnectLastAttemptAt: null,
      reconnectNextAttemptAt: null,
      reconnectLastError: null,
      reconnectDeadAt: null,
    });
    this.logger.log(`Reconciled stale reconnect state to idle env=${envId}`);
  }

  private async recordReconnectFailureAndSchedule(envId: string, rawReason: string): Promise<void> {
    const env = await this.sshEnvRepository.findOne({ where: { id: envId } });
    if (!env) {
      this.clearReconnectTimer(envId);
      return;
    }
    if (env.reconnectState === 'dead') {
      this.clearReconnectTimer(envId);
      return;
    }
    const activityAnchor = env.lastActiveAt ?? env.lastConnectSuccessAt;
    if (!activityAnchor) {
      this.clearReconnectTimer(envId);
      return;
    }
    const nowTs = Date.now();
    const lastSuccessTs = new Date(activityAnchor).getTime();
    if (nowTs - lastSuccessTs > this.recentSuccessWindowMs) {
      this.clearReconnectTimer(envId);
      await this.sshEnvRepository.update(envId, {
        reconnectState: 'dead',
        reconnectDeadAt: new Date(),
        reconnectLastError: 'No SSH activity in the last 24 hours',
        reconnectNextAttemptAt: null,
      });
      return;
    }

    const now = new Date();
    const firstFailureAt = env.reconnectFirstFailureAt ? new Date(env.reconnectFirstFailureAt) : now;
    const attemptCount = (env.reconnectFailureCount || 0) + 1;
    const firstFailureElapsedMs = now.getTime() - firstFailureAt.getTime();
    const shouldMarkDead = attemptCount > this.maxRetryAttempts || firstFailureElapsedMs >= this.maxRetryMs;
    const reason = rawReason.slice(0, 1000);

    if (shouldMarkDead) {
      this.clearReconnectTimer(envId);
      this.logger.warn(
        `Reconnect marked dead env=${envId} attempts=${attemptCount} reason=${reason}`,
      );
      await this.transitionToDead(envId, {
        reconnectFailureCount: attemptCount,
        reconnectFirstFailureAt: firstFailureAt,
        reconnectLastAttemptAt: now,
        reconnectNextAttemptAt: null,
        reconnectLastError: reason,
        reconnectDeadAt: now,
      });
      return;
    }

    const backoffMs = Math.min(this.minRetryMs * Math.pow(2, attemptCount - 1), this.maxRetryMs);
    const jitterMs = Math.floor(Math.random() * 3000);
    const delayMs = Math.max(this.minRetryMs, backoffMs + jitterMs);
    const nextAttemptAt = new Date(now.getTime() + delayMs);

    this.logger.warn(
      `Reconnect scheduled env=${envId} attempts=${attemptCount} delayMs=${delayMs} reason=${reason}`,
    );

    await this.transitionToReconnectingKeepStart(envId, {
      reconnectFailureCount: attemptCount,
      reconnectFirstFailureAt: firstFailureAt,
      reconnectLastAttemptAt: now,
      reconnectNextAttemptAt: nextAttemptAt,
      reconnectLastError: reason,
      reconnectDeadAt: null,
    });

    this.scheduleReconnect(envId, delayMs, 'backoff', env.ownerUserId);
  }

  private scheduleReconnect(envId: string, delayMs: number, reason: 'startup' | 'backoff', userId?: string): void {
    if (this.reconnectTimers.has(envId)) {
      this.logger.debug(`Reconnect timer already exists env=${envId}, skip reason=${reason}`);
      return;
    }

    this.logger.log(`Reconnect timer set env=${envId} delayMs=${delayMs} reason=${reason}`);

    const timer = setTimeout(() => {
      this.reconnectTimers.delete(envId);
      void this.tryAutoReconnect(envId, reason, userId);
    }, delayMs);

    this.reconnectTimers.set(envId, timer);
  }

  private async tryAutoReconnect(envId: string, reason: 'startup' | 'backoff', userId?: string): Promise<void> {
    if (this.reconnectInFlight.has(envId)) {
      return;
    }

    this.reconnectInFlight.add(envId);
    try {
      const env = await this.sshEnvRepository.findOne({ where: { id: envId } });
      if (!env) {
        this.clearReconnectTimer(envId);
        return;
      }
      if (env.reconnectState === 'dead') {
        this.clearReconnectTimer(envId);
        return;
      }
      const activityAnchor = env.lastActiveAt ?? env.lastConnectSuccessAt;
      if (!activityAnchor) {
        this.clearReconnectTimer(envId);
        return;
      }

      await this.transitionToReconnectingKeepStart(envId, {});

      await this.getConnection(envId, userId || env.ownerUserId);
      this.logger.log(`Auto reconnect succeeded env=${envId} reason=${reason}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Auto reconnect failed env=${envId} reason=${reason}: ${message}`);
      await this.recordReconnectFailureAndSchedule(envId, message);
    } finally {
      this.reconnectInFlight.delete(envId);
    }
  }

  private clearReconnectTimer(envId: string): void {
    const timer = this.reconnectTimers.get(envId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(envId);
    }
  }

  private startPeriodicHealthProbes(): void {
    if (this.periodicHealthProbeTimer) {
      return;
    }

    this.periodicHealthProbeTimer = setInterval(() => {
      void this.runPeriodicHealthProbeTick();
    }, this.healthProbeTickMs);

    // Trigger an initial pass to seed staggered schedules without waiting for the first tick.
    void this.runPeriodicHealthProbeTick();
  }

  private async runPeriodicHealthProbeTick(): Promise<void> {
    const now = Date.now();

    for (const [envId, entry] of this.pool.entries()) {
      if (!entry.connection.isConnected()) {
        this.healthProbeDueAtByEnvId.delete(envId);
        continue;
      }

      if (!this.healthProbeDueAtByEnvId.has(envId)) {
        const initialJitter = Math.floor(Math.random() * this.healthProbeIntervalMs);
        this.healthProbeDueAtByEnvId.set(envId, now + initialJitter);
      }

      const dueAt = this.healthProbeDueAtByEnvId.get(envId)!;
      if (now < dueAt) {
        continue;
      }

      if (
        this.healthProbeInFlight.has(envId)
        || this.reconnectInFlight.has(envId)
        || this.reconnectTimers.has(envId)
      ) {
        this.healthProbeDueAtByEnvId.set(envId, now + this.healthProbeRetryDelayMs);
        continue;
      }

      this.healthProbeInFlight.add(envId);
      this.healthProbeDueAtByEnvId.set(envId, now + this.healthProbeIntervalMs);
      void this.runPeriodicHealthProbeForEnv(envId);
    }
  }

  private async runPeriodicHealthProbeForEnv(envId: string): Promise<void> {
    try {
      await this.touchEnvironmentCheckActivity(envId);
      const probeStatus = await this.healthCheck(envId);
      if (probeStatus === 'healthy') {
        // Successful probes count as recent activity for staleness checks.
        await this.touchEnvironmentActivity(envId);
        return;
      }

      this.logger.warn(`Periodic health probe failed env=${envId} status=${probeStatus}`);
      await this.disconnect(envId);
      await this.recordReconnectFailureAndSchedule(
        envId,
        `Periodic health probe failed (${probeStatus})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Periodic health probe error env=${envId}: ${message}`);
      await this.disconnect(envId);
      await this.recordReconnectFailureAndSchedule(envId, `Periodic health probe error: ${message}`);
    } finally {
      this.healthProbeInFlight.delete(envId);
    }
  }

  private async transitionToIdle(
    envId: string,
    patch: {
      lastConnectSuccessAt?: Date;
      lastActiveAt?: Date;
      lastCheckAt?: Date;
      reconnectFailureCount?: number;
      reconnectFirstFailureAt?: Date | null;
      reconnectLastAttemptAt?: Date | null;
      reconnectNextAttemptAt?: Date | null;
      reconnectLastError?: string | null;
      reconnectDeadAt?: Date | null;
    },
  ): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      reconnectState: 'idle',
      reconnectStartedAt: null,
      ...patch,
    });
  }

  private async transitionToReconnectingKeepStart(
    envId: string,
    patch: {
      reconnectFailureCount?: number;
      reconnectFirstFailureAt?: Date | null;
      reconnectLastAttemptAt?: Date | null;
      reconnectNextAttemptAt?: Date | null;
      reconnectLastError?: string | null;
      reconnectDeadAt?: Date | null;
    },
  ): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      reconnectState: 'reconnecting',
      reconnectStartedAt: () => 'COALESCE(reconnect_started_at, CURRENT_TIMESTAMP)',
      ...patch,
    });
  }

  private async transitionToReconnectingResetStart(
    envId: string,
    patch: {
      lastActiveAt?: Date;
      reconnectFailureCount?: number;
      reconnectFirstFailureAt?: Date | null;
      reconnectLastAttemptAt?: Date | null;
      reconnectNextAttemptAt?: Date | null;
      reconnectLastError?: string | null;
      reconnectDeadAt?: Date | null;
    },
  ): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      reconnectState: 'reconnecting',
      reconnectStartedAt: new Date(),
      ...patch,
    });
  }

  private async transitionToDead(
    envId: string,
    patch: {
      reconnectFailureCount: number;
      reconnectFirstFailureAt: Date;
      reconnectLastAttemptAt: Date;
      reconnectNextAttemptAt: Date | null;
      reconnectLastError: string;
      reconnectDeadAt: Date;
    },
  ): Promise<void> {
    await this.sshEnvRepository.update(envId, {
      reconnectState: 'dead',
      reconnectStartedAt: () => 'COALESCE(reconnect_started_at, CURRENT_TIMESTAMP)',
      reconnectFailureCount: patch.reconnectFailureCount,
      reconnectFirstFailureAt: patch.reconnectFirstFailureAt,
      reconnectLastAttemptAt: patch.reconnectLastAttemptAt,
      reconnectNextAttemptAt: patch.reconnectNextAttemptAt,
      reconnectLastError: patch.reconnectLastError,
      reconnectDeadAt: patch.reconnectDeadAt,
    });
  }
}
