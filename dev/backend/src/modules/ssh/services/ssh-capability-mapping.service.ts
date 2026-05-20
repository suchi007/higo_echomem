import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { connect as connectSocket, Socket } from 'net';
import { posix as pathPosix } from 'path';
import type { SFTPWrapper } from 'ssh2';
import { SshConnectionPoolService } from './ssh-connection-pool.service';
import { SSHConnection } from './ssh-connection';

export interface SshCapabilityMapping {
  mappingId: string;
  remotePort: number;
  state: 'ready' | 'closed';
  baseUrl: string;
  helpUrl: string;
}

export interface CapabilityPropertiesSnapshot {
  timeoutMs?: number;
  allowedMethods?: string[];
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
  hasCapabilityHold: boolean;
}

@Injectable()
export class SshCapabilityMappingService implements OnModuleDestroy {
  private readonly logger = new Logger(SshCapabilityMappingService.name);
  private readonly mappings = new Map<string, MappingEntry>();
  private readonly backendPort = Number(process.env.PORT || 31020);
  private readonly propertiesFileRelativePath = '.higo/sys/capabilities.properties';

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
      hasCapabilityHold: true,
    };

    this.sshConnectionPoolService.acquireCapabilityHold(sshEnvironmentId);

    this.mappings.set(key, entry);
    await this.syncCapabilityPropertiesFileForEntry(entry, {}).catch(() => undefined);
    this.logger.log(
      `Created SSH capability mapping mappingId=${mappingId} session=${sessionId} env=${sshEnvironmentId} remotePort=${remotePort}`,
    );
    return this.toPublicMapping(entry);
  }

  async updateCapabilityPropertiesFile(
    sessionId: string,
    sshEnvironmentId: string,
    snapshot: CapabilityPropertiesSnapshot,
    userId?: string,
  ): Promise<void> {
    const mapping = await this.ensureMapping(sessionId, sshEnvironmentId, userId);
    const key = this.getKey(sessionId, sshEnvironmentId);
    const entry = this.mappings.get(key);
    if (!entry || entry.state !== 'ready') {
      this.logger.warn(
        `Skip capability properties file update because mapping is unavailable session=${sessionId} env=${sshEnvironmentId} mappingId=${mapping.mappingId}`,
      );
      return;
    }

    await this.syncCapabilityPropertiesFileForEntry(entry, snapshot);
  }

  getCapabilityPropertiesFileEnvPath(): string {
    return `~/${this.propertiesFileRelativePath}`;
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

    if (entry.hasCapabilityHold) {
      this.sshConnectionPoolService.releaseCapabilityHold(entry.sshEnvironmentId);
      entry.hasCapabilityHold = false;
    }
  }

  async refreshMappingsByEnvironment(sshEnvironmentId: string): Promise<void> {
    const targets = Array.from(this.mappings.values()).filter((entry) => entry.sshEnvironmentId === sshEnvironmentId);
    if (targets.length === 0) {
      return;
    }

    for (const entry of targets) {
      await this.teardownEntry(entry);
    }

    for (const entry of targets) {
      try {
        await this.ensureMapping(entry.sessionId, entry.sshEnvironmentId, entry.userId);
      } catch (error) {
        this.logger.warn(
          `Failed to refresh capability mapping after force reconnect session=${entry.sessionId} env=${entry.sshEnvironmentId}: ${String(error)}`,
        );
      }
    }
  }

  private async syncCapabilityPropertiesFileForEntry(
    entry: MappingEntry,
    snapshot: CapabilityPropertiesSnapshot,
  ): Promise<void> {
    const sftp = await entry.connection.getSftp();
    try {
      const homeDir = await this.resolveHomeDir(sftp);
      if (!homeDir) {
        this.logger.warn(
          `Skip capability properties file update because home directory cannot be resolved mappingId=${entry.mappingId}`,
        );
        return;
      }

      const root = this.normalizeRemotePath(homeDir);
      const higoDir = pathPosix.join(root, '.higo');
      const sysDir = pathPosix.join(higoDir, 'sys');
      const propertiesFile = pathPosix.join(sysDir, 'capabilities.properties');
      const tmpFile = `${propertiesFile}.tmp`;

      await this.ensureRemoteDir(sftp, higoDir);
      await this.ensureRemoteDir(sftp, sysDir);
      await this.writeRemoteTextFile(sftp, tmpFile, this.buildCapabilityPropertiesText(entry, snapshot));
      await this.renameRemotePath(sftp, tmpFile, propertiesFile);
    } finally {
      sftp.end();
    }
  }

  private buildCapabilityPropertiesText(
    entry: MappingEntry,
    snapshot: CapabilityPropertiesSnapshot,
  ): string {
    const lines = [
      '# HIGO capability runtime properties',
      'version=1',
      `base_url=http\\://127.0.0.1\\:${entry.remotePort}/v1/capabilities`,
      `help_url=http\\://127.0.0.1\\:${entry.remotePort}/v1/capabilities/help`,
    ];

    if (typeof snapshot.timeoutMs === 'number' && Number.isFinite(snapshot.timeoutMs) && snapshot.timeoutMs > 0) {
      lines.push(`timeout_ms=${Math.trunc(snapshot.timeoutMs)}`);
    }

    if (snapshot.allowedMethods && snapshot.allowedMethods.length > 0) {
      lines.push(`allowed_methods=${snapshot.allowedMethods.join(',')}`);
    }

    lines.push('auth_key_env=HIGO_CAP_AUTH_KEY');
    return `${lines.join('\n')}\n`;
  }

  private normalizeRemotePath(input: string): string {
    return input.replace(/\\/g, '/');
  }

  private resolveHomeDir(sftp: SFTPWrapper): Promise<string | null> {
    return new Promise((resolve) => {
      sftp.realpath('.', (err, resolvedPath) => {
        if (err || !resolvedPath) {
          resolve(null);
          return;
        }
        resolve(this.normalizeRemotePath(resolvedPath));
      });
    });
  }

  private statRemotePath(sftp: SFTPWrapper, remotePath: string): Promise<boolean> {
    return new Promise((resolve) => {
      sftp.stat(remotePath, (err) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve(true);
      });
    });
  }

  private async ensureRemoteDir(sftp: SFTPWrapper, remotePath: string): Promise<void> {
    if (await this.statRemotePath(sftp, remotePath)) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      sftp.mkdir(remotePath, (err) => {
        if (!err) {
          resolve();
          return;
        }
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          resolve();
          return;
        }
        reject(err);
      });
    });
  }

  private writeRemoteTextFile(sftp: SFTPWrapper, remotePath: string, text: string): Promise<void> {
    const payload = Buffer.from(text, 'utf8');
    return new Promise<void>((resolve, reject) => {
      sftp.open(remotePath, 'w', (openErr, handle) => {
        if (openErr || !handle) {
          reject(openErr || new Error('Failed to open remote file'));
          return;
        }

        sftp.write(handle, payload, 0, payload.length, 0, (writeErr) => {
          sftp.close(handle, () => undefined);
          if (writeErr) {
            reject(writeErr);
            return;
          }
          resolve();
        });
      });
    });
  }

  private renameRemotePath(sftp: SFTPWrapper, fromPath: string, toPath: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      sftp.rename(fromPath, toPath, (renameErr) => {
        if (!renameErr) {
          resolve();
          return;
        }

        sftp.unlink(toPath, () => {
          sftp.rename(fromPath, toPath, (fallbackErr) => {
            if (fallbackErr) {
              reject(fallbackErr);
              return;
            }
            resolve();
          });
        });
      });
    });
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