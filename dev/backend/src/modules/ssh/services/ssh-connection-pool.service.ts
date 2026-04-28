import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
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
export class SshConnectionPoolService implements OnModuleDestroy {
  private readonly logger = new Logger(SshConnectionPoolService.name);
  private readonly pool = new Map<string, PoolEntry>();

  constructor(
    @InjectRepository(SshEnvironment)
    private readonly sshEnvRepository: Repository<SshEnvironment>,
    private readonly encryptionService: EncryptionService,
  ) {}

  async onModuleDestroy() {
    this.logger.log('Shutting down SSH connection pool...');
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

  async disconnect(envId: string): Promise<void> {
    const entry = this.pool.get(envId);
    if (!entry) return;

    try {
      await entry.connection.disconnect();
    } catch (err) {
      this.logger.error(`Error disconnecting ${envId}:`, err);
    } finally {
      this.pool.delete(envId);
    }
  }

  async restart(envId: string): Promise<void> {
    await this.disconnect(envId);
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
      });

      connection.on('error', (err) => {
        this.logger.error(`SSH connection error for ${envId}:`, err);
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
    });
    newConnection.on('error', (err) => {
      this.logger.error(`SSH connection error for ${envId}:`, err);
    });

    entry.connection = newConnection;

    entry.promise = newConnection.connect().then(() => {
      entry.promise = null;
      return newConnection;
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
}
