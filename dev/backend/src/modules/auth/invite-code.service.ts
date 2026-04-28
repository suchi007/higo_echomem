import {
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, MoreThanOrEqual, Repository } from 'typeorm';
import {
  InviteCode,
  InviteCodeStatus,
} from './entities/invite-code.entity';
import { User } from './entities/user.entity';

const INVITE_VALID_HOURS = 7 * 24;
const DAILY_GENERATION_LIMIT = 3;
const DAILY_WINDOW_HOURS = 24;
const INVITE_SLOT_COUNT = 3;
const INVITE_CODE_LENGTH = 10;
const INVITE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

@Injectable()
export class InviteCodeService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(InviteCode)
    private readonly inviteCodeRepository: Repository<InviteCode>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async generateInviteCode(userId: string) {
    const now = new Date();
    await this.removeExpiredActiveCodes(userId, now);

    const quota = await this.getQuotaState(userId, now);
    if (quota.remaining <= 0) {
      const nextRefillText = quota.nextRefillAt
        ? quota.nextRefillAt.toLocaleString()
        : '稍后';
      throw new HttpException(
        `今日邀请码额度已用完，请在 ${nextRefillText} 后重试`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const expiresAt = new Date(now.getTime() + INVITE_VALID_HOURS * 60 * 60 * 1000);
    const code = await this.allocateUniqueCode();
    const entity = this.inviteCodeRepository.create({
      code,
      createdByUserId: userId,
      expiresAt,
      status: InviteCodeStatus.ACTIVE,
      usedAt: null,
      usedByUserId: null,
    });
    const saved = await this.inviteCodeRepository.save(entity);

    const refreshedQuota = await this.getQuotaState(userId, new Date());

    return {
      inviteCode: this.toInviteCodeView(saved),
      quota: {
        dailyLimit: DAILY_GENERATION_LIMIT,
        remaining: refreshedQuota.remaining,
        nextRefillAt: refreshedQuota.nextRefillAt?.toISOString(),
      },
    };
  }

  async getMyInviteOverview(userId: string) {
    const now = new Date();
    await this.removeExpiredActiveCodes(userId, now);

    await this.ensureInvitePool(userId, now);

    const [activeCodes, recentHistory, quotaState, usedCooldownEntries] = await Promise.all([
      this.inviteCodeRepository.find({
        where: {
          createdByUserId: userId,
          status: InviteCodeStatus.ACTIVE,
        },
        order: { createdAt: 'DESC' },
      }),
      this.inviteCodeRepository.find({
        where: {
          createdByUserId: userId,
          status: InviteCodeStatus.USED,
        },
        order: { usedAt: 'DESC' },
        take: 20,
      }),
      this.getQuotaState(userId, now),
      this.getUsedCooldownEntries(userId, now),
    ]);

    const filteredActiveCodes = activeCodes
      .filter((code) => code.expiresAt.getTime() > now.getTime())
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());

    const slots = this.buildInviteSlots(filteredActiveCodes, usedCooldownEntries, now);

    const usedByIds = Array.from(
      new Set(
        recentHistory
          .map((code) => code.usedByUserId)
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const usedByUsers = usedByIds.length
      ? await this.userRepository.find({
          where: usedByIds.map((id) => ({ id })),
          select: ['id', 'username'],
        })
      : [];
    const usernameById = new Map(
      usedByUsers.map((user) => [user.id, user.username]),
    );

    return {
      quota: {
        dailyLimit: DAILY_GENERATION_LIMIT,
        remaining: quotaState.remaining,
        nextRefillAt: quotaState.nextRefillAt?.toISOString(),
      },
      activeCodes: filteredActiveCodes.map((code) => this.toInviteCodeView(code)),
      slots,
      recentHistory: recentHistory.map((code) =>
        this.toInviteCodeView(code, usernameById.get(code.usedByUserId ?? '')),
      ),
    };
  }

  private async ensureInvitePool(userId: string, now: Date): Promise<void> {
    const [activeCodes, cooldownEntries] = await Promise.all([
      this.inviteCodeRepository.find({
        where: {
          createdByUserId: userId,
          status: InviteCodeStatus.ACTIVE,
        },
        order: { createdAt: 'ASC' },
      }),
      this.getUsedCooldownEntries(userId, now),
    ]);

    const validActiveCodes = activeCodes.filter(
      (code) => code.expiresAt.getTime() > now.getTime(),
    );
    const blockedSlots = Math.min(INVITE_SLOT_COUNT, cooldownEntries.length);
    const targetActiveCount = Math.max(0, INVITE_SLOT_COUNT - blockedSlots);
    const missingSlots = Math.max(0, targetActiveCount - validActiveCodes.length);

    for (let i = 0; i < missingSlots; i += 1) {
      await this.createInviteCode(userId, new Date());
    }
  }

  private async removeExpiredActiveCodes(userId: string, now: Date): Promise<void> {
    await this.inviteCodeRepository
      .createQueryBuilder()
      .delete()
      .from(InviteCode)
      .where('created_by_user_id = :userId', { userId })
      .andWhere('status = :status', { status: InviteCodeStatus.ACTIVE })
      .andWhere('expires_at <= :now', { now })
      .execute();
  }

  private async getQuotaState(userId: string, now: Date): Promise<{
    remaining: number;
    nextRefillAt: Date | null;
  }> {
    const [activeCodes, cooldownEntries] = await Promise.all([
      this.inviteCodeRepository.find({
        where: {
          createdByUserId: userId,
          status: InviteCodeStatus.ACTIVE,
        },
      }),
      this.getUsedCooldownEntries(userId, now),
    ]);

    const activeCount = activeCodes.filter(
      (code) => code.expiresAt.getTime() > now.getTime(),
    ).length;
    const blockedSlots = Math.min(INVITE_SLOT_COUNT, cooldownEntries.length);
    const remaining = Math.max(0, INVITE_SLOT_COUNT - activeCount - blockedSlots);

    const nextRefillAt =
      remaining > 0 || cooldownEntries.length === 0
        ? null
        : new Date(
            cooldownEntries
              .map((code) => (code.usedAt as Date).getTime() + DAILY_WINDOW_HOURS * 60 * 60 * 1000)
              .sort((left, right) => left - right)[0],
          );

    return { remaining, nextRefillAt };
  }

  private async getUsedCooldownEntries(
    userId: string,
    now: Date,
  ): Promise<InviteCode[]> {
    const windowStart = new Date(now.getTime() - DAILY_WINDOW_HOURS * 60 * 60 * 1000);

    return this.inviteCodeRepository.find({
      where: {
        createdByUserId: userId,
        status: InviteCodeStatus.USED,
        usedAt: MoreThanOrEqual(windowStart),
      },
      order: { usedAt: 'ASC' },
    });
  }

  private buildInviteSlots(
    activeCodes: InviteCode[],
    usedCooldownEntries: InviteCode[],
    now: Date,
  ) {
    const slots: Array<
      | { kind: 'invite'; slotIndex: number; invite: ReturnType<InviteCodeService['toInviteCodeView']> }
      | { kind: 'placeholder'; slotIndex: number; availableAt?: string; reason: 'quota_pending' | 'empty' }
    > = [];

    activeCodes.slice(0, INVITE_SLOT_COUNT).forEach((code, index) => {
      slots.push({
        kind: 'invite',
        slotIndex: index,
        invite: this.toInviteCodeView(code),
      });
    });

    const refillSchedule = usedCooldownEntries
      .slice()
      .sort((left, right) => (left.usedAt as Date).getTime() - (right.usedAt as Date).getTime())
      .map((code) => new Date((code.usedAt as Date).getTime() + DAILY_WINDOW_HOURS * 60 * 60 * 1000))
      .filter((date) => date.getTime() > now.getTime());

    while (slots.length < INVITE_SLOT_COUNT) {
      const placeholderIndex = slots.length;
      const availableAt = refillSchedule[placeholderIndex - activeCodes.length];
      slots.push({
        kind: 'placeholder',
        slotIndex: placeholderIndex,
        availableAt: availableAt?.toISOString(),
        reason: availableAt ? 'quota_pending' : 'empty',
      });
    }

    return slots;
  }

  private async createInviteCode(userId: string, now: Date): Promise<InviteCode> {
    const expiresAt = new Date(now.getTime() + INVITE_VALID_HOURS * 60 * 60 * 1000);
    const code = await this.allocateUniqueCode();
    const entity = this.inviteCodeRepository.create({
      code,
      createdByUserId: userId,
      expiresAt,
      status: InviteCodeStatus.ACTIVE,
      usedAt: null,
      usedByUserId: null,
    });
    return this.inviteCodeRepository.save(entity);
  }

  private async allocateUniqueCode(): Promise<string> {
    return this.dataSource.transaction(async (manager) => {
      for (let i = 0; i < 8; i += 1) {
        const code = this.generateCodeCandidate();
        const existing = await manager.findOne(InviteCode, {
          where: { code },
          select: ['id'],
        });
        if (!existing) {
          return code;
        }
      }

      throw new HttpException(
        '邀请码生成过于频繁，请稍后重试',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    });
  }

  private generateCodeCandidate(): string {
    let result = '';
    for (let i = 0; i < INVITE_CODE_LENGTH; i += 1) {
      const index = Math.floor(Math.random() * INVITE_CODE_CHARS.length);
      result += INVITE_CODE_CHARS[index];
    }
    return result;
  }

  private toInviteCodeView(code: InviteCode, usedByUsername?: string) {
    return {
      id: code.id,
      code: code.code,
      status: code.status,
      createdByUserId: code.createdByUserId,
      usedByUserId: code.usedByUserId,
      usedByUsername,
      createdAt: code.createdAt.toISOString(),
      updatedAt: code.updatedAt.toISOString(),
      expiresAt: code.expiresAt.toISOString(),
      usedAt: code.usedAt?.toISOString(),
    };
  }
}
