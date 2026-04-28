import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { AccessMapping } from '../entities/access-mapping.entity';
import { SshEnvironment } from '../entities/ssh-environment.entity';
import { CreateAccessMappingDto } from '../dtos/create-access-mapping.dto';
import { AccessMappingStatus } from '../enums/access-mapping-status.enum';
import { SshConnectionPoolService } from './ssh-connection-pool.service';

const MAPPING_DOMAIN_SUFFIX = (process.env.BASE_DOMAIN || 'higooffice.ai')
  .trim()
  .toLowerCase()
  .replace(/^\.+/, '');

@Injectable()
export class AccessMappingService {
  constructor(
    @InjectRepository(AccessMapping)
    private readonly accessMappingRepository: Repository<AccessMapping>,
    @InjectRepository(SshEnvironment)
    private readonly sshEnvRepository: Repository<SshEnvironment>,
    private readonly sshConnectionPool: SshConnectionPoolService,
  ) {}

  async findAllBySshEnv(userId: string, sshEnvId: string): Promise<AccessMapping[]> {
    await this.assertOwnedEnv(userId, sshEnvId);

    return this.accessMappingRepository.find({
      where: { sshEnvironmentId: sshEnvId },
      order: { createdAt: 'DESC' },
    });
  }

  async findAllBySshEnvWithHealth(userId: string, sshEnvId: string): Promise<AccessMapping[]> {
    const mappings = await this.findAllBySshEnv(userId, sshEnvId);

    const checked = await Promise.all(
      mappings.map(async (mapping) => {
        const healthy = await this.probeMappingAvailability(userId, mapping.sshEnvironmentId, mapping.targetPort);
        const nextStatus = healthy ? AccessMappingStatus.ACTIVE : AccessMappingStatus.ERROR;
        return this.persistStatus(mapping, nextStatus);
      }),
    );

    return checked;
  }

  async queryMappingsForTool(userId: string, sshEnvId: string, refresh = true): Promise<AccessMapping[]> {
    if (refresh) {
      return this.findAllBySshEnvWithHealth(userId, sshEnvId);
    }
    return this.findAllBySshEnv(userId, sshEnvId);
  }

  async getOwnedEnvironment(userId: string, sshEnvId: string): Promise<SshEnvironment> {
    return this.assertOwnedEnv(userId, sshEnvId);
  }

  async findOwnedEnvironmentByName(userId: string, name: string): Promise<SshEnvironment | null> {
    const normalizedName = name.trim();
    if (!normalizedName) {
      return null;
    }

    return this.sshEnvRepository.findOne({
      where: {
        ownerUserId: userId,
        name: normalizedName,
      },
    });
  }

  async create(userId: string, sshEnvId: string, dto: CreateAccessMappingDto): Promise<AccessMapping> {
    const env = await this.assertOwnedEnv(userId, sshEnvId);
    const envHash = this.getEnvHash(sshEnvId);

    const normalizedLabel = this.normalizeLabel(dto.label) || `p${dto.targetPort}`;
    const domain = `${normalizedLabel}-${envHash}.${MAPPING_DOMAIN_SUFFIX}`;

    const existingByLabel = await this.accessMappingRepository.findOne({
      where: { sshEnvironmentId: sshEnvId, label: normalizedLabel },
    });

    if (existingByLabel) {
      if (existingByLabel.targetPort === dto.targetPort && existingByLabel.status === AccessMappingStatus.ACTIVE) {
        return existingByLabel;
      }
      throw new BadRequestException(`Mapping label already exists for this environment: ${normalizedLabel}`);
    }

    const existingByDomain = await this.accessMappingRepository.findOne({ where: { domain } });
    if (existingByDomain) {
      throw new BadRequestException(`Mapping domain already exists: ${domain}`);
    }

    const mapping = this.accessMappingRepository.create({
      name: normalizedLabel,
      subdomain: domain,
      label: normalizedLabel,
      envHash,
      domain,
      ownerUserId: env.ownerUserId,
      targetPort: dto.targetPort,
      sshEnvironmentId: sshEnvId,
      status: AccessMappingStatus.ACTIVE,
      isShared: false,
    });

    return this.accessMappingRepository.save(mapping);
  }

  async remove(userId: string, sshEnvId: string, mappingId: string): Promise<void> {
    await this.assertOwnedEnv(userId, sshEnvId);

    const mapping = await this.accessMappingRepository.findOne({
      where: { id: mappingId, sshEnvironmentId: sshEnvId },
    });
    if (!mapping) {
      throw new NotFoundException(`Access mapping not found: ${mappingId}`);
    }

    await this.accessMappingRepository.remove(mapping);
  }

  async healthCheckMapping(userId: string, sshEnvId: string, mappingId: string): Promise<AccessMapping> {
    await this.assertOwnedEnv(userId, sshEnvId);

    const mapping = await this.accessMappingRepository.findOne({
      where: { id: mappingId, sshEnvironmentId: sshEnvId },
    });
    if (!mapping) {
      throw new NotFoundException(`Access mapping not found: ${mappingId}`);
    }

    const healthy = await this.probeMappingAvailability(userId, sshEnvId, mapping.targetPort);
    const nextStatus = healthy ? AccessMappingStatus.ACTIVE : AccessMappingStatus.ERROR;
    return this.persistStatus(mapping, nextStatus);
  }

  async findActiveByLabelAndEnvHash(label: string, envHash: string): Promise<AccessMapping | null> {
    return this.accessMappingRepository.findOne({
      where: {
        label,
        envHash,
        status: AccessMappingStatus.ACTIVE,
      },
    });
  }

  async findByLabelAndEnvHash(label: string, envHash: string): Promise<AccessMapping | null> {
    return this.accessMappingRepository.findOne({
      where: {
        label,
        envHash,
      },
    });
  }

  async findByDomain(domain: string): Promise<AccessMapping | null> {
    return this.accessMappingRepository.findOne({
      where: {
        domain,
      },
    });
  }

  async canUserAccessMapping(userId: string, mapping: AccessMapping): Promise<boolean> {
    if (mapping.ownerUserId) {
      return mapping.ownerUserId === userId;
    }

    const env = await this.sshEnvRepository.findOne({ where: { id: mapping.sshEnvironmentId } });
    return env?.ownerUserId === userId;
  }

  async markMappingStatus(mappingId: string, status: AccessMappingStatus): Promise<void> {
    await this.accessMappingRepository.update(mappingId, { status });
  }

  private async assertOwnedEnv(userId: string, sshEnvId: string): Promise<SshEnvironment> {
    const env = await this.sshEnvRepository.findOne({ where: { id: sshEnvId, ownerUserId: userId } });
    if (!env) {
      throw new NotFoundException(`SSH environment not found: ${sshEnvId}`);
    }
    return env;
  }

  private normalizeLabel(label?: string): string | undefined {
    if (!label) {
      return undefined;
    }
    const normalized = label.trim().toLowerCase();
    return normalized || undefined;
  }

  private getEnvHash(sshEnvId: string): string {
    const salt = process.env.MAPPING_ENV_HASH_SALT || 'higo-mapping';
    return createHash('sha256')
      .update(`${sshEnvId}:${salt}`)
      .digest('hex')
      .slice(0, 10);
  }

  private async persistStatus(mapping: AccessMapping, status: AccessMappingStatus): Promise<AccessMapping> {
    if (mapping.status === status) {
      return mapping;
    }
    mapping.status = status;
    return this.accessMappingRepository.save(mapping);
  }

  private async probeMappingAvailability(userId: string, sshEnvId: string, targetPort: number): Promise<boolean> {
    try {
      const connection = await this.sshConnectionPool.getConnection(sshEnvId, userId);
      const client = connection.getClient();

      return await new Promise<boolean>((resolve) => {
        let settled = false;
        let hasResponseLine = false;
        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }, 3000);

        const finalize = (ok: boolean) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timeout);
          resolve(ok);
        };

        client.forwardOut('127.0.0.1', 0, '127.0.0.1', targetPort, (err, stream) => {
          if (err || !stream) {
            finalize(false);
            return;
          }

          let buffer = '';

          stream.on('data', (chunk: Buffer) => {
            if (settled || hasResponseLine) {
              return;
            }
            buffer += chunk.toString('utf8');
            const lineEnd = buffer.indexOf('\r\n');
            if (lineEnd === -1) {
              return;
            }

            hasResponseLine = true;
            const firstLine = buffer.slice(0, lineEnd);
            const match = firstLine.match(/^HTTP\/1\.[01]\s+(\d{3})/);
            if (!match) {
              finalize(false);
              return;
            }

            const code = Number(match[1]);
            // Any valid HTTP response means service is reachable.
            finalize(code >= 100 && code <= 599);
          });

          stream.on('error', () => finalize(false));
          stream.on('close', () => {
            if (!hasResponseLine) {
              finalize(false);
            }
          });

          stream.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\nConnection: close\r\n\r\n`);
        });
      });
    } catch {
      return false;
    }
  }
}
