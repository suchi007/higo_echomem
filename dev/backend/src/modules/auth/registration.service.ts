import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { RegisterDto } from './dto/register.dto';
import { User } from './entities/user.entity';
import { UserSshProvisioningService } from '../ssh/services/user-ssh-provisioning.service';
import { InviteCode, InviteCodeStatus } from './entities/invite-code.entity';

@Injectable()
export class RegistrationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly userSshProvisioningService: UserSshProvisioningService,
  ) {}

  async register(registerDto: RegisterDto): Promise<User> {
    const normalizedInviteCode = registerDto.inviteCode.trim().toUpperCase();

    const user = await this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const invite = await manager.findOne(InviteCode, {
        where: { code: normalizedInviteCode },
      });

      if (!invite) {
        throw new BadRequestException('邀请码不存在');
      }

      if (invite.status === InviteCodeStatus.USED) {
        throw new BadRequestException('邀请码已被使用');
      }

      if (invite.status === InviteCodeStatus.EXPIRED || invite.expiresAt.getTime() <= now.getTime()) {
        if (invite.status !== InviteCodeStatus.EXPIRED) {
          invite.status = InviteCodeStatus.EXPIRED;
          await manager.save(InviteCode, invite);
        }
        throw new BadRequestException('邀请码已失效');
      }

      const existingUser = await manager.findOne(User, {
        where: [{ username: registerDto.username }, { email: registerDto.email }],
      });

      if (existingUser) {
        throw new ConflictException('用户名或邮箱已存在');
      }

      const hashedPassword = await bcrypt.hash(registerDto.password, 10);
      const newUser = manager.create(User, {
        username: registerDto.username,
        email: registerDto.email,
        password: hashedPassword,
        inviterUserId: invite.createdByUserId,
        usedInviteCode: invite.code,
      });
      const savedUser = await manager.save(User, newUser);

      invite.status = InviteCodeStatus.USED;
      invite.usedByUserId = savedUser.id;
      invite.usedAt = now;
      await manager.save(InviteCode, invite);

      return savedUser;
    });

    this.userSshProvisioningService.scheduleProvisionForUser(user);
    return user;
  }
}
