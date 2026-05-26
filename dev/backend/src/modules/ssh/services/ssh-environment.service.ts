import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Request } from 'express';
import { Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { posix as pathPosix } from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import busboy = require('busboy');
import { SFTPWrapper } from 'ssh2';
import { Repository } from 'typeorm';
import { SshEnvironment } from '../entities/ssh-environment.entity';
import { CreateSshEnvironmentDto } from '../dtos/create-ssh-environment.dto';
import { UpdateSshEnvironmentDto } from '../dtos/update-ssh-environment.dto';
import { SshEnvironmentResponseDto } from '../dtos/ssh-environment-response.dto';
import { EncryptionService } from '../../../common/services/encryption.service';
import { SshConnectionPoolService } from './ssh-connection-pool.service';
import { SshCapabilityMappingService } from './ssh-capability-mapping.service';

interface UploadFileResult {
  name: string;
  path: string;
  size: number;
  contentType: string;
  status: 'success' | 'failed';
  error?: string;
}

interface UploadResponse {
  envId: string;
  path: string;
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    uploadedAt: string;
  };
  files: UploadFileResult[];
}

@Injectable()
export class SshEnvironmentService {
  private static readonly MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
  private static readonly MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
  private static readonly MAX_UPLOAD_FILES = 20;
  private static readonly MAX_UPLOAD_FILE_BYTES = 200 * 1024 * 1024;
  private static readonly STALE_SUCCESS_WINDOW_MS = 24 * 60 * 60 * 1000;

  constructor(
    @InjectRepository(SshEnvironment)
    private readonly sshEnvRepository: Repository<SshEnvironment>,
    private readonly encryptionService: EncryptionService,
    private readonly connectionPool: SshConnectionPoolService,
    private readonly capabilityMappingService: SshCapabilityMappingService,
  ) {}

  async findAll(userId: string): Promise<SshEnvironmentResponseDto[]> {
    const envs = await this.sshEnvRepository.find({
      where: { ownerUserId: userId },
      order: { createdAt: 'DESC' },
    });
    return envs.map((env) => this.toResponseDto(env));
  }

  async findOne(userId: string, id: string): Promise<SshEnvironmentResponseDto> {
    const env = await this.findOwnedEnvironmentOrFail(userId, id);
    return this.toResponseDto(env);
  }

  async create(userId: string, dto: CreateSshEnvironmentDto): Promise<SshEnvironmentResponseDto> {
    const hasExistingEnv = (await this.sshEnvRepository.count({ where: { ownerUserId: userId } })) > 0;
    const env = this.sshEnvRepository.create({
      ...dto,
      ownerUserId: userId,
      sourceType: 'manual',
      isDefault: !hasExistingEnv,
      provisionStatus: 'ready',
      provisionError: null,
      authValue: this.encryptionService.encrypt(dto.authValue),
    });

    const saved = await this.sshEnvRepository.save(env);
    return this.toResponseDto(saved);
  }

  async update(userId: string, id: string, dto: UpdateSshEnvironmentDto): Promise<SshEnvironmentResponseDto> {
    const env = await this.findOwnedEnvironmentOrFail(userId, id);

    // 更新字段
    if (dto.name !== undefined) env.name = dto.name;
    if (dto.networkEnvironmentId !== undefined) env.networkEnvironmentId = dto.networkEnvironmentId;
    if (dto.host !== undefined) env.host = dto.host;
    if (dto.port !== undefined) env.port = dto.port;
    if (dto.username !== undefined) env.username = dto.username;
    if (dto.authType !== undefined) env.authType = dto.authType;
    if (dto.authValue !== undefined) {
      env.authValue = this.encryptionService.encrypt(dto.authValue);
    }

    // 配置变更后断开现有连接
    await this.connectionPool.disconnect(id);

    const saved = await this.sshEnvRepository.save(env);
    return this.toResponseDto(saved);
  }

  async remove(userId: string, id: string): Promise<void> {
    const env = await this.findOwnedEnvironmentOrFail(userId, id);
    const removedDefault = env.isDefault;

    // 断开连接
    await this.connectionPool.disconnect(id);

    await this.sshEnvRepository.remove(env);

    if (removedDefault) {
      const replacement = await this.sshEnvRepository.findOne({
        where: { ownerUserId: userId },
        order: { createdAt: 'DESC' },
      });

      if (replacement) {
        await this.applyDefaultSelection(userId, replacement.id);
      }
    }
  }

  async findDefault(userId: string): Promise<SshEnvironmentResponseDto | null> {
    const env = await this.sshEnvRepository.findOne({
      where: { ownerUserId: userId, isDefault: true },
    });

    return env ? this.toResponseDto(env) : null;
  }

  async setDefault(userId: string, id: string): Promise<SshEnvironmentResponseDto> {
    await this.findOwnedEnvironmentOrFail(userId, id);
    await this.applyDefaultSelection(userId, id);

    const env = await this.findOwnedEnvironmentOrFail(userId, id);
    return this.toResponseDto(env);
  }

  async connect(userId: string, id: string): Promise<{ id: string; status: string; message: string }> {
    await this.findOwnedEnvironmentOrFail(userId, id);

    // 检查是否已连接
    const poolStatus = await this.connectionPool.healthCheck(id);
    if (poolStatus === 'healthy') {
      throw new ConflictException('SSH连接已存在');
    }

    try {
      // 尝试建立连接
      await this.connectionPool.getConnection(id, userId);

      return {
        id,
        status: 'CONNECTED',
        message: 'SSH连接已建立',
      };
    } catch (error) {
      // 使用403表示SSH认证失败（与系统401区分）
      throw new ForbiddenException(`SSH认证失败: ${error.message}`);
    }
  }

  async healthCheck(userId: string, id: string): Promise<{ status: 'healthy' | 'unhealthy' | 'disconnected' | 'reconnecting' | 'dead' | 'fault'; message?: string }> {
    const env = await this.findOwnedEnvironmentOrFail(userId, id);

    await this.connectionPool.touchEnvironmentCheckActivity(id);

    if (env.reconnectState === 'reconnecting') {
      return {
        status: 'reconnecting',
        message: 'Connection is reconnecting',
      };
    }

    if (env.reconnectState === 'dead') {
      return {
        status: 'dead',
        message: 'Connection is marked dead link',
      };
    }

    if (this.isStaleFault(this.getActivityAnchor(env))) {
      return {
        status: 'fault',
        message: 'No SSH activity in the last 24 hours',
      };
    }

    const poolStatus = await this.connectionPool.healthCheck(id);

    if (poolStatus === 'healthy') {
      await this.connectionPool.touchEnvironmentActivity(id);
    }

    const messages = {
      healthy: 'Connection is healthy',
      unhealthy: 'Connection is unhealthy',
      disconnected: 'Connection is disconnected',
    };

    return {
      status: poolStatus,
      message: messages[poolStatus],
    };
  }

  async restart(userId: string, id: string): Promise<{ id: string; status: string; message: string }> {
    await this.findOwnedEnvironmentOrFail(userId, id);

    await this.connectionPool.forceReconnect(id, userId);
    await this.capabilityMappingService.refreshMappingsByEnvironment(id);

    return {
      id,
      status: 'reconnecting',
      message: 'SSH通道已触发强制重连',
    };
  }

  async getSessions(userId: string, id: string): Promise<any[]> {
    const env = await this.sshEnvRepository.findOne({
      where: { id, ownerUserId: userId },
      relations: ['sessions'],
    });
    if (!env) {
      throw new NotFoundException(`SSH environment not found: ${id}`);
    }

    // 返回关联的会话列表
    return (env as any).sessions || [];
  }

  async uploadFiles(
    userId: string,
    envId: string,
    req: Request,
  ): Promise<UploadResponse> {
    await this.ensureEnvExists(userId, envId);

    const contentType = req.headers['content-type'];
    if (!contentType || !contentType.includes('multipart/form-data')) {
      throw this.createUploadException(
        HttpStatus.BAD_REQUEST,
        'SSH_UPLOAD_BAD_REQUEST',
      );
    }

    const ssh = await this.connectionPool.getConnection(envId, userId);
    const sftp = await ssh.getSftp();

    let targetPath = '';
    let overwrite = false;
    let foundFile = false;
    let uploadAborted = false;
    const uploadTasks: Array<Promise<UploadFileResult>> = [];
    const activeFileStreams = new Set<Readable>();

    try {
      await new Promise<void>((resolve, reject) => {
        let failed = false;
        const rejectOnce = (error: unknown) => {
          if (failed) {
            return;
          }
          failed = true;
          reject(error);
        };

        const cleanupAbortListeners = () => {
          req.off('aborted', onRequestAborted);
          req.off('close', onRequestClosed);
        };

        const abortUpload = () => {
          if (uploadAborted) {
            return;
          }
          uploadAborted = true;

          for (const stream of activeFileStreams) {
            try {
              stream.destroy();
            } catch {
              // ignore file stream destroy errors during abort
            }
          }
          activeFileStreams.clear();

          cleanupAbortListeners();
          try {
            req.unpipe(parser);
          } catch {
            // ignore unpipe errors during abort
          }
          try {
            parser.destroy();
          } catch {
            // ignore parser destroy errors during abort
          }

          rejectOnce(
            this.createUploadException(
              HttpStatus.BAD_REQUEST,
              'SSH_UPLOAD_ABORTED',
            ),
          );
        };

        const onRequestAborted = () => {
          abortUpload();
        };

        const onRequestClosed = () => {
          if (!req.complete) {
            abortUpload();
          }
        };

        const parser = busboy({
          headers: req.headers,
          limits: {
            files: SshEnvironmentService.MAX_UPLOAD_FILES,
            fileSize: SshEnvironmentService.MAX_UPLOAD_FILE_BYTES,
            fields: 10,
          },
        });

        parser.on('field', (name: string, value: string) => {
          if (name === 'path') {
            targetPath = value;
            return;
          }

          if (name === 'overwrite') {
            try {
              overwrite = this.parseOverwrite(value);
            } catch (error) {
              rejectOnce(error);
            }
          }
        });

        parser.on('file', (name, file, info) => {
          activeFileStreams.add(file);
          file.on('close', () => {
            activeFileStreams.delete(file);
          });

          const safeFileName = this.sanitizeUploadFileName(info.filename);
          const fileContentType = info.mimeType || 'application/octet-stream';

          if (name !== 'files') {
            file.resume();
            return;
          }

          foundFile = true;
          if (!targetPath) {
            file.resume();
            rejectOnce(
              this.createUploadException(
                HttpStatus.BAD_REQUEST,
                'SSH_UPLOAD_PATH_REQUIRED_FIRST',
              ),
            );
            return;
          }

          let normalizedPath: string;
          try {
            normalizedPath = this.validateAndNormalizeUploadDirectory(targetPath);
          } catch (error) {
            file.resume();
            rejectOnce(error);
            return;
          }

          const task = this.uploadSingleFileToRemote(
            ssh,
            sftp,
            envId,
            normalizedPath,
            safeFileName,
            file,
            fileContentType,
            overwrite,
          );
          uploadTasks.push(task);
        });

        parser.on('error', (error) => {
          if (uploadAborted) {
            return;
          }
          cleanupAbortListeners();
          rejectOnce(error);
        });
        parser.on('filesLimit', () => {
          cleanupAbortListeners();
          rejectOnce(
            this.createUploadException(
              HttpStatus.BAD_REQUEST,
              'SSH_UPLOAD_BAD_REQUEST',
            ),
          );
        });
        parser.on('partsLimit', () => {
          cleanupAbortListeners();
          rejectOnce(
            this.createUploadException(
              HttpStatus.BAD_REQUEST,
              'SSH_UPLOAD_BAD_REQUEST',
            ),
          );
        });
        parser.on('finish', () => {
          cleanupAbortListeners();
          resolve();
        });

        req.on('aborted', onRequestAborted);
        req.on('close', onRequestClosed);

        req.pipe(parser);
      });

      if (uploadAborted) {
        throw this.createUploadException(
          HttpStatus.BAD_REQUEST,
          'SSH_UPLOAD_ABORTED',
        );
      }

      const normalizedPath = this.validateAndNormalizeUploadDirectory(targetPath);
      if (!foundFile || uploadTasks.length === 0) {
        throw this.createUploadException(
          HttpStatus.BAD_REQUEST,
          'SSH_UPLOAD_BAD_REQUEST',
        );
      }

      const files = await Promise.all(uploadTasks);

      const succeeded = files.filter((item) => item.status === 'success').length;
      const failed = files.length - succeeded;

      return {
        envId,
        path: normalizedPath,
        summary: {
          total: files.length,
          succeeded,
          failed,
          uploadedAt: new Date().toISOString(),
        },
        files,
      };
    } finally {
      sftp.end();
    }
  }

  private async uploadSingleFileToRemote(
    ssh: {
      exec: (
        command: string,
        timeout?: number,
      ) => Promise<{ stdout: string; stderr: string; code: number }>;
    },
    sftp: SFTPWrapper,
    envId: string,
    targetDir: string,
    fileName: string,
    file: Readable,
    contentType: string,
    overwrite: boolean,
  ): Promise<UploadFileResult> {
    const finalPath = pathPosix.join(targetDir, fileName);
    let tempPath = this.buildRemoteTempPath(finalPath);
    let size = 0;
    let fileTooLarge = false;
    file.on('limit', () => {
      fileTooLarge = true;
    });

    const countingStream = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        size += chunk.length;
        callback(null, chunk);
      },
    });

    try {
      await this.ensureRemoteDirectory(ssh, targetDir);

      if (!overwrite && (await this.remotePathExists(ssh, finalPath))) {
        file.resume();
        return {
          name: fileName,
          path: finalPath,
          size,
          contentType,
          status: 'failed',
          error: 'SSH_FILE_EXISTS',
        };
      }

      if (await this.remotePathExists(ssh, tempPath)) {
        tempPath = this.buildRemoteTempPath(finalPath);
      }

      await pipeline(file, countingStream, sftp.createWriteStream(tempPath, { flags: 'w' }));

      if (fileTooLarge) {
        await this.removeRemoteFileIfExists(ssh, tempPath);
        return {
          name: fileName,
          path: finalPath,
          size,
          contentType,
          status: 'failed',
          error: 'SSH_UPLOAD_TOO_LARGE',
        };
      }

      if (!overwrite && (await this.remotePathExists(ssh, finalPath))) {
        await this.removeRemoteFileIfExists(ssh, tempPath);
        return {
          name: fileName,
          path: finalPath,
          size,
          contentType,
          status: 'failed',
          error: 'SSH_FILE_EXISTS',
        };
      }

      const moveCommand = `mv -f -- ${this.quoteShellArg(tempPath)} ${this.quoteShellArg(finalPath)}`;
      const moveResult = await ssh.exec(moveCommand, 60000);
      if (moveResult.code !== 0) {
        await this.removeRemoteFileIfExists(ssh, tempPath);
        return {
          name: fileName,
          path: finalPath,
          size,
          contentType,
          status: 'failed',
          error: 'SSH_UPLOAD_BAD_REQUEST',
        };
      }

      return {
        name: fileName,
        path: finalPath,
        size,
        contentType,
        status: 'success',
      };
    } catch (error) {
      await this.removeRemoteFileIfExists(ssh, tempPath);
      return {
        name: fileName,
        path: finalPath,
        size,
        contentType,
        status: 'failed',
        error: this.mapUploadError(error),
      };
    }
  }

  private parseOverwrite(value: string): boolean {
    if (value === 'true') {
      return true;
    }
    if (value === 'false' || value === '') {
      return false;
    }

    throw this.createUploadException(
      HttpStatus.BAD_REQUEST,
      'SSH_UPLOAD_BAD_REQUEST',
    );
  }

  private sanitizeUploadFileName(rawFileName: string): string {
    const decodedFileName = this.decodeMultipartFileName(rawFileName || '');
    const normalized = decodedFileName.replace(/\\/g, '/');
    const baseName = normalized.split('/').filter(Boolean).pop() || '';
    const trimmed = baseName.trim();
    if (!trimmed || trimmed === '.' || trimmed === '..') {
      return 'file';
    }
    return trimmed;
  }

  private decodeMultipartFileName(rawFileName: string): string {
    if (!rawFileName) {
      return '';
    }

    try {
      const decoded = Buffer.from(rawFileName, 'latin1').toString('utf8');
      return decoded.includes('\uFFFD') ? rawFileName : decoded;
    } catch {
      return rawFileName;
    }
  }

  private validateAndNormalizeUploadDirectory(rawPath: string): string {
    const normalized = this.validateAndNormalizePath(rawPath);
    if (normalized.includes('/../') || normalized.startsWith('../')) {
      throw this.createUploadException(HttpStatus.UNPROCESSABLE_ENTITY, 'SSH_INVALID_PATH');
    }
    return normalized;
  }

  private buildRemoteTempPath(finalPath: string): string {
    const randomSuffix = randomBytes(4).toString('hex');
    return `${finalPath}.${randomSuffix}.upload`;
  }

  private async ensureRemoteDirectory(
    ssh: {
      exec: (
        command: string,
        timeout?: number,
      ) => Promise<{ stdout: string; stderr: string; code: number }>;
    },
    targetDir: string,
  ): Promise<void> {
    const command = `mkdir -p -- ${this.quoteShellArg(targetDir)}`;
    const result = await ssh.exec(command, 30000);
    if (result.code !== 0) {
      throw this.createUploadException(HttpStatus.FORBIDDEN, 'SSH_FORBIDDEN');
    }
  }

  private async remotePathExists(
    ssh: {
      exec: (
        command: string,
        timeout?: number,
      ) => Promise<{ stdout: string; stderr: string; code: number }>;
    },
    path: string,
  ): Promise<boolean> {
    const command = `[ -e ${this.quoteShellArg(path)} ]`;
    const result = await ssh.exec(command, 30000);
    return result.code === 0;
  }

  private async removeRemoteFileIfExists(
    ssh: {
      exec: (
        command: string,
        timeout?: number,
      ) => Promise<{ stdout: string; stderr: string; code: number }>;
    },
    path: string,
  ): Promise<void> {
    await ssh.exec(`rm -f -- ${this.quoteShellArg(path)}`, 30000);
  }

  private mapUploadError(error: unknown): string {
    const message = String((error as { message?: string })?.message || '');
    if (message.includes('aborted') || message.includes('SSH_UPLOAD_ABORTED')) {
      return 'SSH_UPLOAD_ABORTED';
    }
    if (message.includes('timed out') || message.includes('timeout')) {
      return 'SSH_UPLOAD_TIMEOUT';
    }
    if (message.includes('No such file')) {
      return 'SSH_INVALID_PATH';
    }
    return 'SSH_UPLOAD_BAD_REQUEST';
  }

  private createUploadException(status: HttpStatus, message: string): HttpException {
    const codeByStatus: Record<number, number> = {
      [HttpStatus.BAD_REQUEST]: 40000,
      [HttpStatus.UNAUTHORIZED]: 40100,
      [HttpStatus.FORBIDDEN]: 40300,
      [HttpStatus.NOT_FOUND]: 40400,
      [HttpStatus.CONFLICT]: 40900,
      [HttpStatus.PAYLOAD_TOO_LARGE]: 41300,
      [HttpStatus.UNPROCESSABLE_ENTITY]: 42200,
      [HttpStatus.GATEWAY_TIMEOUT]: 50400,
    };
    return new HttpException(
      {
        code: codeByStatus[status] ?? 50000,
        message,
      },
      status,
    );
  }

  async readFilePreview(
    userId: string,
    envId: string,
    rawPath: string,
    rangeHeader?: string,
  ): Promise<{
    statusCode: number;
    body: Buffer;
    contentType: string;
    contentRange?: string;
    contentDisposition?: string;
  }> {
    await this.ensureEnvExists(userId, envId);

    let safePath = this.validateAndNormalizePath(rawPath);
    const ssh = await this.connectionPool.getConnection(envId, userId);

    let stat;
    try {
      stat = await this.getRemoteFileStat(ssh, safePath);
    } catch (error) {
      if (!safePath.startsWith('/') && error instanceof NotFoundException) {
        safePath = this.validateAndNormalizePath(`/${safePath}`);
        stat = await this.getRemoteFileStat(ssh, safePath);
      } else {
        throw error;
      }
    }

    const mimeType = await this.getRemoteMimeType(ssh, safePath);
    const fileName = this.extractFileName(safePath);
    const isTextLike = this.isTextLikeMimeType(mimeType);

    const range = this.parseRange(rangeHeader, stat.size);
    const hasRange = Boolean(range);
    const wantsBinaryDownload = !isTextLike;
    const byteLimit = wantsBinaryDownload
      ? SshEnvironmentService.MAX_DOWNLOAD_BYTES
      : SshEnvironmentService.MAX_PREVIEW_BYTES;

    const start = range?.start ?? 0;
    const end = range?.end ?? stat.size - 1;
    const count = end >= start ? end - start + 1 : 0;

    if (!hasRange && stat.size > byteLimit) {
      throw new PayloadTooLargeException(
        `File is too large for preview: ${stat.size} bytes`,
      );
    }

    try {
      const body = await this.readRemoteBytes(ssh, safePath, start, count);
      const contentType = wantsBinaryDownload
        ? 'application/octet-stream'
        : `${mimeType}; charset=utf-8`;

      return {
        statusCode: hasRange ? 206 : 200,
        body,
        contentType,
        contentRange: hasRange
          ? `bytes ${start}-${end}/${stat.size}`
          : undefined,
        contentDisposition: wantsBinaryDownload
          ? this.buildAttachmentContentDisposition(fileName)
          : undefined,
      };
    } catch (error) {
      if (String(error?.message || '').includes('timeout')) {
        throw new GatewayTimeoutException('SSH file read timeout');
      }
      throw error;
    }
  }

  async streamFilePreview(
    userId: string,
    envId: string,
    rawPath: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.ensureEnvExists(userId, envId);

    let safePath = this.validateAndNormalizePath(rawPath);
    const ssh = await this.connectionPool.getConnection(envId, userId);

    let stat;
    try {
      stat = await this.getRemoteFileStat(ssh, safePath);
    } catch (error) {
      if (!safePath.startsWith('/') && error instanceof NotFoundException) {
        safePath = this.validateAndNormalizePath(`/${safePath}`);
        stat = await this.getRemoteFileStat(ssh, safePath);
      } else {
        throw error;
      }
    }

    const mimeType = await this.getRemoteMimeType(ssh, safePath);

    if (!this.isTextLikeMimeType(mimeType)) {
      throw new UnsupportedMediaTypeException(
        `Unsupported file type for stream preview: ${mimeType}`,
      );
    }

    if (stat.size > SshEnvironmentService.MAX_DOWNLOAD_BYTES) {
      throw new PayloadTooLargeException(
        `File is too large for stream preview: ${stat.size} bytes`,
      );
    }

    const command = `tail -n +1 -f -- ${this.quoteShellArg(safePath)}`;
    try {
      await ssh.execStream(
        command,
        (output) => onChunk(output),
        5 * 60 * 1000,
        signal,
      );
    } catch (error) {
      if (String(error?.message || '').includes('timeout')) {
        throw new GatewayTimeoutException('SSH file stream timeout');
      }
      if (String(error?.message || '').includes('aborted')) {
        return;
      }
      throw error;
    }
  }

  async streamFileDownload(
    userId: string,
    envId: string,
    rawPath: string,
    res: Response,
    rangeHeader?: string,
  ): Promise<void> {
    await this.ensureEnvExists(userId, envId);

    let safePath = this.validateAndNormalizePath(rawPath);
    const ssh = await this.connectionPool.getConnection(envId, userId);
    let stat;

    try {
      stat = await this.getRemoteFileStat(ssh, safePath);
    } catch (error) {
      if (!safePath.startsWith('/') && error instanceof NotFoundException) {
        safePath = this.validateAndNormalizePath(`/${safePath}`);
        stat = await this.getRemoteFileStat(ssh, safePath);
      } else {
        throw error;
      }
    }

    const mimeType = await this.getRemoteMimeType(ssh, safePath);
    const fileName = this.extractFileName(safePath);
    const range = this.parseRange(rangeHeader, stat.size);
    const hasRange = Boolean(range);

    const start = range?.start ?? 0;
    const end = range?.end ?? stat.size - 1;
    const contentLength = end >= start ? end - start + 1 : 0;
    const sftp = await ssh.getSftp();

    res.status(hasRange ? HttpStatus.PARTIAL_CONTENT : HttpStatus.OK);
    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', this.buildAttachmentContentDisposition(fileName));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(contentLength));
    if (hasRange) {
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    }

    await new Promise<void>((resolve, reject) => {
      const stream = sftp.createReadStream(safePath, {
        start,
        end,
      });

      let settled = false;
      const finish = (error?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          sftp.end();
        } catch {
          // ignore sftp close errors
        }

        if (error) {
          reject(error);
          return;
        }
        resolve();
      };

      stream.on('error', finish);
      res.on('error', finish);
      res.on('close', () => finish());
      stream.on('end', () => finish());
      stream.pipe(res);
    });
  }

  private async ensureEnvExists(userId: string, envId: string): Promise<void> {
    await this.findOwnedEnvironmentOrFail(userId, envId);
  }

  private async findOwnedEnvironmentOrFail(userId: string, envId: string): Promise<SshEnvironment> {
    const env = await this.sshEnvRepository.findOne({ where: { id: envId, ownerUserId: userId } });
    if (!env) {
      throw new NotFoundException(`SSH environment not found: ${envId}`);
    }
    return env;
  }

  private async applyDefaultSelection(userId: string, envId: string): Promise<void> {
    await this.sshEnvRepository.manager.transaction(async (manager) => {
      await manager.update(SshEnvironment, { ownerUserId: userId, isDefault: true }, { isDefault: false });
      await manager.update(SshEnvironment, { id: envId, ownerUserId: userId }, { isDefault: true });
    });
  }

  private validateAndNormalizePath(rawPath: string): string {
    if (!rawPath) {
      throw new BadRequestException('File path is required');
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      throw new BadRequestException('Invalid encoded file path');
    }

    const normalized = decoded.replace(/\\/g, '/').trim();
    if (!normalized) {
      throw new BadRequestException('File path is required');
    }

    if (normalized.includes('\0')) {
      throw new BadRequestException('Invalid file path');
    }

    const segments = normalized.split('/').filter(Boolean);
    if (segments.includes('..')) {
      throw new ForbiddenException('Path traversal is not allowed');
    }

    return normalized;
  }

  private async getRemoteFileStat(
    ssh: { exec: (command: string, timeout?: number) => Promise<{ stdout: string; stderr: string; code: number }> },
    path: string,
  ): Promise<{ size: number }> {
    const quotedPath = this.quoteShellArg(path);
    const command = `if [ ! -e ${quotedPath} ]; then exit 44; fi; if [ -d ${quotedPath} ]; then exit 45; fi; stat -c %s -- ${quotedPath}`;
    const result = await ssh.exec(command, 30000);

    if (result.code === 44) {
      throw new NotFoundException('SSH file not found');
    }
    if (result.code === 45) {
      throw new BadRequestException('Path points to a directory, not a file');
    }
    if (result.code !== 0) {
      throw new BadRequestException(result.stderr || 'Failed to stat remote file');
    }

    const size = Number(result.stdout.trim());
    if (!Number.isFinite(size) || size < 0) {
      throw new BadRequestException('Invalid remote file size');
    }

    return { size };
  }

  private async getRemoteMimeType(
    ssh: { exec: (command: string, timeout?: number) => Promise<{ stdout: string; stderr: string; code: number }> },
    path: string,
  ): Promise<string> {
    const quotedPath = this.quoteShellArg(path);
    const command = `file -b --mime-type -- ${quotedPath} 2>/dev/null || echo application/octet-stream`;
    const result = await ssh.exec(command, 30000);
    if (result.code !== 0) {
      return 'application/octet-stream';
    }

    const mime = result.stdout.trim().split('\n')[0] || 'application/octet-stream';
    return mime;
  }

  private async readRemoteBytes(
    ssh: { exec: (command: string, timeout?: number) => Promise<{ stdout: string; stderr: string; code: number }> },
    path: string,
    start: number,
    count: number,
  ): Promise<Buffer> {
    const quotedPath = this.quoteShellArg(path);
    if (count <= 0) {
      return Buffer.alloc(0);
    }

    const command = `dd if=${quotedPath} bs=1 skip=${start} count=${count} 2>/dev/null | base64 | tr -d '\\n'`;
    const result = await ssh.exec(command, 120000);
    if (result.code !== 0) {
      throw new BadRequestException(result.stderr || 'Failed to read remote file');
    }

    const encoded = result.stdout.trim();
    if (!encoded) {
      return Buffer.alloc(0);
    }

    return Buffer.from(encoded, 'base64');
  }

  private parseRange(
    rangeHeader: string | undefined,
    totalSize: number,
  ): { start: number; end: number } | null {
    if (!rangeHeader) {
      return null;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      this.throwRangeNotSatisfiable('Invalid Range header format');
    }

    const startText = match[1];
    const endText = match[2];

    let start: number;
    let end: number;

    if (startText === '' && endText === '') {
      this.throwRangeNotSatisfiable('Invalid Range header');
    }

    if (startText === '') {
      const suffixLength = Number(endText);
      if (!Number.isInteger(suffixLength) || suffixLength <= 0) {
        this.throwRangeNotSatisfiable('Invalid Range header suffix');
      }
      start = Math.max(totalSize - suffixLength, 0);
      end = totalSize - 1;
    } else {
      start = Number(startText);
      if (!Number.isInteger(start) || start < 0) {
        this.throwRangeNotSatisfiable('Invalid Range start');
      }
      if (endText === '') {
        end = totalSize - 1;
      } else {
        end = Number(endText);
        if (!Number.isInteger(end) || end < start) {
          this.throwRangeNotSatisfiable('Invalid Range end');
        }
      }
    }

    if (start >= totalSize) {
      this.throwRangeNotSatisfiable('Range start exceeds file size');
    }

    if (end >= totalSize) {
      end = totalSize - 1;
    }

    return { start, end };
  }

  private isTextLikeMimeType(mimeType: string): boolean {
    if (mimeType.startsWith('text/')) {
      return true;
    }

    return [
      'application/json',
      'application/xml',
      'application/javascript',
      'application/x-sh',
      'application/yaml',
      'application/x-yaml',
      'application/toml',
      'application/x-empty',
    ].includes(mimeType);
  }

  private quoteShellArg(value: string): string {
    return `'${value.replace(/'/g, `'"'"'`)}'`;
  }

  private throwRangeNotSatisfiable(message: string): never {
    throw new HttpException(message, HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
  }

  private extractFileName(path: string): string {
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) {
      return 'file';
    }
    return parts[parts.length - 1];
  }

  private buildAttachmentContentDisposition(fileName: string): string {
    const sanitizedAsciiFileName = fileName
      .replace(/[\r\n"]/g, '_')
      .replace(/[^\x20-\x7E]/g, '_');

    const encodedFileName = encodeURIComponent(fileName)
      .replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
      .replace(/\*/g, '%2A');

    return `attachment; filename="${sanitizedAsciiFileName || 'file'}"; filename*=UTF-8''${encodedFileName}`;
  }

  private toResponseDto(env: SshEnvironment): SshEnvironmentResponseDto {
    const now = Date.now();
    const reconnectingDurationSeconds =
      env.reconnectState === 'reconnecting' && env.reconnectStartedAt
        ? Math.max(0, Math.floor((now - new Date(env.reconnectStartedAt).getTime()) / 1000))
        : 0;

    return {
      id: env.id,
      name: env.name,
      networkEnvironmentId: env.networkEnvironmentId,
      host: env.host,
      port: env.port,
      username: env.username,
      authType: env.authType,
      sourceType: env.sourceType,
      isDefault: env.isDefault,
      provisionStatus: env.provisionStatus,
      provisionError: env.provisionError,
      remoteHomeDirectory: env.remoteHomeDirectory,
      status: this.deriveDisplayStatus(env),
      lastConnectSuccessAt: env.lastConnectSuccessAt,
      lastActiveAt: env.lastActiveAt,
      lastCheckAt: env.lastCheckAt,
      reconnectState: env.reconnectState,
      reconnectStartedAt: env.reconnectStartedAt,
      reconnectingDurationSeconds,
      reconnectFailureCount: env.reconnectFailureCount,
      reconnectNextAttemptAt: env.reconnectNextAttemptAt,
      reconnectLastError: env.reconnectLastError,
      createdAt: env.createdAt,
      updatedAt: env.updatedAt,
    };
  }

  private deriveDisplayStatus(env: SshEnvironment): 'healthy' | 'disconnected' | 'reconnecting' | 'dead' | 'fault' {
    if (env.reconnectState === 'reconnecting') {
      return 'reconnecting';
    }
    if (env.reconnectState === 'dead') {
      return 'dead';
    }
    const activityAnchor = this.getActivityAnchor(env);
    if (this.isStaleFault(activityAnchor)) {
      return 'fault';
    }
    return activityAnchor ? 'healthy' : 'disconnected';
  }

  private getActivityAnchor(env: Pick<SshEnvironment, 'lastActiveAt' | 'lastConnectSuccessAt'>): Date | null {
    return env.lastActiveAt ?? env.lastConnectSuccessAt;
  }

  private isStaleFault(lastConnectSuccessAt: Date | null): boolean {
    if (!lastConnectSuccessAt) {
      return false;
    }
    return Date.now() - new Date(lastConnectSuccessAt).getTime() > SshEnvironmentService.STALE_SUCCESS_WINDOW_MS;
  }
}
