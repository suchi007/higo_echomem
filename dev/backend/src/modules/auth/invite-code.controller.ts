import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from './entities/user.entity';
import { InviteCodeService } from './invite-code.service';

@ApiTags('邀请码')
@ApiBearerAuth()
@Controller('invite-codes')
export class InviteCodeController {
  constructor(private readonly inviteCodeService: InviteCodeService) {}

  @Post('generate')
  @ApiOperation({ summary: '生成邀请码' })
  async generate(@CurrentUser() user: User) {
    return this.inviteCodeService.generateInviteCode(user.id);
  }

  @Get('my')
  @ApiOperation({ summary: '获取我的邀请码概览' })
  async getMyInviteOverview(@CurrentUser() user: User) {
    return this.inviteCodeService.getMyInviteOverview(user.id);
  }
}
