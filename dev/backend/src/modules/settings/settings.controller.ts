import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../auth/entities/user.entity';
import { UpdateUserGlobalPromptDto } from './dto/update-user-global-prompt.dto';
import { SettingsService } from './settings.service';

@ApiTags('设置管理')
@ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get('user-global-prompt')
  @ApiOperation({ summary: '获取用户全局提示词设置' })
  async getUserGlobalPrompt(@CurrentUser() user: User) {
    return this.settingsService.getUserGlobalPrompt(user.id);
  }

  @Put('user-global-prompt')
  @ApiOperation({ summary: '更新用户全局提示词设置' })
  async updateUserGlobalPrompt(
    @CurrentUser() user: User,
    @Body() dto: UpdateUserGlobalPromptDto,
  ) {
    return this.settingsService.updateUserGlobalPrompt(user.id, dto.content);
  }

  @Delete('user-global-prompt')
  @ApiOperation({ summary: '清空用户全局提示词设置' })
  async clearUserGlobalPrompt(@CurrentUser() user: User) {
    return this.settingsService.clearUserGlobalPrompt(user.id);
  }
}