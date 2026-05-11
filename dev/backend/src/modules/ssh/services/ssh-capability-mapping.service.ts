import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { connect as connectSocket, Socket } from 'net';
import { SshConnectionPoolService } from './ssh-connection-pool.service';
import { SSHConnection } from './ssh-connection';

export interface SshCapabilityMapping {
  mappingId: string;
  remotePort: number;
  state: 'ready' | 'closed';
  baseUrl: string;
  helpUrl: string;
}

interface MappingEntry {
  key: string;
  sessionId: string;
  sshEnvironmentId: string;
  userId?: string;
  mappingId: string;
  remotePort: number;
  state: 'ready' | 'closed';
  connection: SSHConnection;
  tcpHandler: (details: any, accept: () => NodeJS.ReadWriteStream, reject: () => void) => void;
  connectionClosedHandler: () => void;
  connectionErrorHandler: (error: Error) => void;
}

@Injectable()
export class SshCapabilityMappingService implements OnModuleDestroy {
  private readonly logger = new Logger(SshCapabilityMappingService.name);
  private readonly mappings = new Map<string, MappingEntry>();
  private readonly backendPort = Number(process.env.PORT || 31020);

  constructor(private readonly sshConnectionPoolService: SshConnectionPoolService) {}

  async onModuleDestroy(): Promise<void> {
    for (const entry of Array.from(this.mappings.values())) {
      await this.teardownEntry(entry, false);
    }
    this.mappings.clear();
  }

  async ensureMapping(sessionId: string, sshEnvironmentId: string, userId?: string): Promise<SshCapabilityMapping> {
    const key = this.getKey(sessionId, sshEnvironmentId);
    const existing = this.mappings.get(key);
    if (existing && existing.state === 'ready' && existing.connection.isConnected()) {
      return this.toPublicMapping(existing);
    }

    if (existing) {
      await this.teardownEntry(existing);
    }

    const connection = await this.sshConnectionPoolService.getConnection(sshEnvironmentId, userId);
    const client = connection.getClient();
    const remotePort = await new Promise<number>((resolve, reject) => {
      client.forwardIn('127.0.0.1', 0, (error, port) => {
        if (error) {
          this.logger.error(
            `Failed to bind SSH capability mapping session=${sessionId} env=${sshEnvironmentId}: ${String(error)}`,
          );
          reject(error);
          return;
        }
        resolve(port);
      });
    });

    const mappingId = randomUUID();
    const tcpHandler = (details: any, accept: () => NodeJS.ReadWriteStream, reject: () => void) => {
      const destPort = Number(details?.destPort ?? details?.destport ?? 0);
      if (destPort !== remotePort) {
        return;
      }

      let channel: NodeJS.ReadWriteStream;
      try {
        channel = accept();
        this.logger.debug(
          `Accepted mapped tcp connection mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId} remotePort=${remotePort}`,
        );
      } catch (error) {
        this.logger.error(`Failed to accept forwarded tcp connection for mapping ${mappingId}: ${String(error)}`);
        reject();
        return;
      }

      const localSocket: Socket = connectSocket({
        host: '127.0.0.1',
        port: this.backendPort,
      });

      const destroyBoth = () => {
        if (!localSocket.destroyed) {
          localSocket.destroy();
        }
        if (typeof (channel as any).destroy === 'function') {
          (channel as any).destroy();
        }
      };

      localSocket.on('error', (error) => {
        this.logger.warn(
          `Mapped local socket error mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId} remotePort=${remotePort}: ${String(error)}`,
        );
        destroyBoth();
      });
      channel.on('error', (error) => {
        this.logger.warn(
          `Mapped channel error mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId} remotePort=${remotePort}: ${String(error)}`,
        );
        destroyBoth();
      });

      channel.pipe(localSocket);
      localSocket.pipe(channel);
    };

    const connectionClosedHandler = () => {
      this.logger.log(
        `SSH connection closed for capability mapping mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId}`,
      );
      void this.removeMapping(sessionId, sshEnvironmentId);
    };

    const connectionErrorHandler = (error: Error) => {
      this.logger.warn(
        `SSH connection errored for capability mapping mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId}: ${String(error?.message || error)}`,
      );
      void this.removeMapping(sessionId, sshEnvironmentId);
    };

    client.on('tcp connection', tcpHandler);
    connection.on('close', connectionClosedHandler);
    connection.on('error', connectionErrorHandler);

    const entry: MappingEntry = {
      key,
      sessionId,
      sshEnvironmentId,
      userId,
      mappingId,
      remotePort,
      state: 'ready',
      connection,
      tcpHandler,
      connectionClosedHandler,
      connectionErrorHandler,
    };

    this.mappings.set(key, entry);
    this.logger.log(
      `Created SSH capability mapping mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId} remotePort=${remotePort}`,
    );
    return this.toPublicMapping(entry);
  }

  async removeMapping(sessionId: string, sshEnvironmentId: string): Promise<void> {
    const key = this.getKey(sessionId, sshEnvironmentId);
    const entry = this.mappings.get(key);
    if (!entry) {
      return;
    }

    await this.teardownEntry(entry);
  }

  private async teardownEntry(entry: MappingEntry, deleteEntry: boolean = true): Promise<void> {
    entry.state = 'closed';

    const client = entry.connection.getClient();
    client.off('tcp connection', entry.tcpHandler);
    entry.connection.off('close', entry.connectionClosedHandler);
    entry.connection.off('error', entry.connectionErrorHandler);

    if (entry.connection.isConnected()) {
      await new Promise<void>((resolve) => {
        client.unforwardIn('127.0.0.1', entry.remotePort, (error) => {
          if (error) {
            this.logger.warn(
              `Failed to unforward SSH capability mapping mappingId=${entry.mappingId} session=${entry.sessionId} env=${entry.sshEnvironmentId} remotePort=${entry.remotePort}: ${String(error)}`,
            );
          }
          resolve();
        });
      }).catch(() => undefined);
    }

    if (deleteEntry) {
      this.mappings.delete(entry.key);
      this.logger.log(
        `Removed SSH capability mapping mappingId=${entry.mappingId} session=${entry.sessionId} env=${entry.sshEnvironmentId} remotePort=${entry.remotePort}`,
      );
    }
  }

  private toPublicMapping(entry: MappingEntry): SshCapabilityMapping {
    return {
      mappingId: entry.mappingId,
      remotePort: entry.remotePort,
      state: entry.state,
      baseUrl: `http://127.0.0.1:${entry.remotePort}/v1/capabilities`,
      helpUrl: `http://127.0.0.1:${entry.remotePort}/v1/capabilities/help`,
    };
  }

  private getKey(sessionId: string, sshEnvironmentId: string): string {
    return `${sessionId}:${sshEnvironmentId}`;
  }
}