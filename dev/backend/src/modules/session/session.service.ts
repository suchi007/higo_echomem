import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Session } from './entities/session.entity';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpsertEmbeddedSessionDto } from './dto/upsert-embedded-session.dto';
import { RegisterEmbeddedSessionToolDto } from './dto/register-embedded-session-tool.dto';
import { ReportEmbeddedToolResultDto } from './dto/report-embedded-tool-result.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { SshEnvironment } from '../ssh/entities/ssh-environment.entity';
import { EmbeddedSessionTool } from './entities/embedded-session-tool.entity';
import { EmbeddedSessionToolCallResult } from './entities/embedded-session-tool-call-result.entity';

@Injectable()
export class SessionService {
  private readonly MAX_SESSIONS = 20;
  private readonly MAX_FAVORITES = 100;

  constructor(
    @InjectRepository(Session)
    private sessionRepository: Repository<Session>,
    @InjectRepository(SshEnvironment)
    private sshEnvironmentRepository: Repository<SshEnvironment>,
    @InjectRepository(EmbeddedSessionTool)
    private embeddedSessionToolRepository: Repository<EmbeddedSessionTool>,
    @InjectRepository(EmbeddedSessionToolCallResult)
    private embeddedSessionToolCallResultRepository: Repository<EmbeddedSessionToolCallResult>,
  ) {}

  async findAll(
    userId: string,
    query: PaginationDto,
  ): Promise<{ total: number; sessions: Session[] }> {
    const { favorite, limit = 20, offset = 0 } = query;

    const queryBuilder = this.sessionRepository
      .createQueryBuilder('session')
      .where('session.userId = :userId', { userId })
      .orderBy('session.updatedAt', 'DESC');

    if (favorite !== undefined) {
      queryBuilder.andWhere('session.isFavorite = :favorite', { favorite });
    }

    const [sessions, total] = await queryBuilder
      .skip(offset)
      .take(limit)
      .getManyAndCount();

    return { total, sessions };
  }

  async findOne(userId: string, sessionId: string): Promise<Session> {
    const session = await this.sessionRepository.findOne({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('会话不存在');
    }

    return session;
  }

  async create(userId: string, createDto: CreateSessionDto): Promise<Session> {
    // 检查会话数量限制
    const count = await this.sessionRepository.count({ where: { userId } });

    if (count >= this.MAX_SESSIONS) {
      throw new BadRequestException(
        `会话数量已达上限（${this.MAX_SESSIONS}个），请删除部分会话后再创建`,
      );
    }

    await this.assertSshEnvironmentOwnership(userId, createDto.sshEnvironmentId);

    const session = this.sessionRepository.create({
      title: createDto.title || '新会话',
      sshEnvironmentId: createDto.sshEnvironmentId,
      workDirectory: createDto.workDirectory,
      sessionType: 'normal',
      readonlyInMain: false,
      embedMetadata: null,
      userId,
    });

    return this.sessionRepository.save(session);
  }

  async upsertEmbedded(userId: string, upsertDto: UpsertEmbeddedSessionDto): Promise<{
    session: Session;
    mode: 'existing' | 'created';
  }> {
    const existing = await this.sessionRepository.findOne({
      where: {
        userId,
        sessionType: 'embedded',
        embedSource: upsertDto.embedSource,
        externalSessionKey: upsertDto.externalSessionKey,
      },
    });

    if (existing) {
      let changed = false;

      if (upsertDto.title && upsertDto.title !== existing.title) {
        existing.title = upsertDto.title;
        changed = true;
      }

      if (upsertDto.metadata !== undefined) {
        existing.embedMetadata = upsertDto.metadata;
        changed = true;
      }

      if (changed) {
        await this.sessionRepository.save(existing);
      }

      return { session: existing, mode: 'existing' };
    }

    const count = await this.sessionRepository.count({ where: { userId } });
    if (count >= this.MAX_SESSIONS) {
      throw new BadRequestException(
        `会话数量已达上限（${this.MAX_SESSIONS}个），请删除部分会话后再创建`,
      );
    }

    const session = this.sessionRepository.create({
      title: upsertDto.title || '嵌入式会话',
      sessionType: 'embedded',
      embedSource: upsertDto.embedSource,
      externalSessionKey: upsertDto.externalSessionKey,
      readonlyInMain: true,
      embedMetadata: upsertDto.metadata ?? null,
      userId,
    });

    return {
      session: await this.sessionRepository.save(session),
      mode: 'created',
    };
  }

  async registerEmbeddedTool(
    userId: string,
    sessionId: string,
    dto: RegisterEmbeddedSessionToolDto,
  ): Promise<EmbeddedSessionTool> {
    const session = await this.findOne(userId, sessionId);
    if (session.sessionType !== 'embedded') {
      throw new BadRequestException('仅嵌入式会话支持注册会话工具');
    }

    const existing = await this.embeddedSessionToolRepository.findOne({
      where: { sessionId, toolName: dto.name },
    });

    if (existing) {
      existing.description = dto.description;
      existing.inputSchema = dto.inputSchema ?? null;
      return this.embeddedSessionToolRepository.save(existing);
    }

    const created = this.embeddedSessionToolRepository.create({
      sessionId,
      toolName: dto.name,
      description: dto.description,
      inputSchema: dto.inputSchema ?? null,
    });
    return this.embeddedSessionToolRepository.save(created);
  }

  async unregisterEmbeddedTool(userId: string, sessionId: string, toolName: string): Promise<void> {
    const session = await this.findOne(userId, sessionId);
    if (session.sessionType !== 'embedded') {
      throw new BadRequestException('仅嵌入式会话支持移除会话工具');
    }

    await this.embeddedSessionToolRepository.delete({ sessionId, toolName });
  }

  async reportEmbeddedToolResult(
    userId: string,
    sessionId: string,
    dto: ReportEmbeddedToolResultDto,
  ): Promise<EmbeddedSessionToolCallResult> {
    const session = await this.findOne(userId, sessionId);
    if (session.sessionType !== 'embedded') {
      throw new BadRequestException('仅嵌入式会话支持工具结果回传');
    }

    const errorMessage = dto.errorMessage ?? dto.error?.message ?? null;
    const existing = await this.embeddedSessionToolCallResultRepository.findOne({
      where: { sessionId, callId: dto.callId },
    });

    if (existing) {
      existing.ok = dto.ok;
      existing.resultPayload = dto.result;
      existing.errorMessage = errorMessage;
      return this.embeddedSessionToolCallResultRepository.save(existing);
    }

    const created = this.embeddedSessionToolCallResultRepository.create({
      sessionId,
      callId: dto.callId,
      ok: dto.ok,
      resultPayload: dto.result,
      errorMessage,
    });
    return this.embeddedSessionToolCallResultRepository.save(created);
  }

  async update(
    userId: string,
    sessionId: string,
    updateDto: UpdateSessionDto,
  ): Promise<void> {
    const session = await this.findOne(userId, sessionId);

    if (updateDto.sshEnvironmentId !== undefined) {
      await this.assertSshEnvironmentOwnership(userId, updateDto.sshEnvironmentId);
    }

    // 检查收藏数量限制
    if (updateDto.isFavorite && !session.isFavorite) {
      const favoriteCount = await this.sessionRepository.count({
        where: { userId, isFavorite: true },
      });

      if (favoriteCount >= this.MAX_FAVORITES) {
        throw new BadRequestException(
          `收藏数量已达上限（${this.MAX_FAVORITES}个）`,
        );
      }
    }

    await this.sessionRepository.update(sessionId, updateDto);
  }

  async delete(userId: string, sessionId: string): Promise<void> {
    const session = await this.findOne(userId, sessionId);
    await this.sessionRepository.remove(session);
  }

  async toggleFavorite(
    userId: string,
    sessionId: string,
    isFavorite: boolean,
  ): Promise<Session> {
    await this.update(userId, sessionId, { isFavorite });
    return this.findOne(userId, sessionId);
  }

  private async assertSshEnvironmentOwnership(
    userId: string,
    sshEnvironmentId?: string | null,
  ): Promise<void> {
    if (!sshEnvironmentId) {
      return;
    }

    const env = await this.sshEnvironmentRepository.findOne({
      where: { id: sshEnvironmentId, ownerUserId: userId },
      select: ['id'],
    });

    if (!env) {
      throw new NotFoundException('SSH环境不存在');
    }
  }
}
