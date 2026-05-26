import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Session } from './entities/session.entity';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { SshEnvironment } from '../ssh/entities/ssh-environment.entity';

@Injectable()
export class SessionService {
  private readonly MAX_SESSIONS = 20;
  private readonly MAX_FAVORITES = 100;

  constructor(
    @InjectRepository(Session)
    private sessionRepository: Repository<Session>,
    @InjectRepository(SshEnvironment)
    private sshEnvironmentRepository: Repository<SshEnvironment>,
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

    const resolvedSshEnvironmentId =
      createDto.sshEnvironmentId ?? (await this.resolveDefaultSshEnvironmentId(userId));

    await this.assertSshEnvironmentOwnership(userId, resolvedSshEnvironmentId);

    const session = this.sessionRepository.create({
      title: createDto.title || '新会话',
      sshEnvironmentId: resolvedSshEnvironmentId,
      workDirectory: createDto.workDirectory,
      userId,
    });

    return this.sessionRepository.save(session);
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

  private async resolveDefaultSshEnvironmentId(userId: string): Promise<string | undefined> {
    const env = await this.sshEnvironmentRepository.findOne({
      where: { ownerUserId: userId, isDefault: true },
      select: ['id'],
    });

    return env?.id;
  }
}
