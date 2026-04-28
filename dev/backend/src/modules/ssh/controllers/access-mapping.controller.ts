import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { AccessMappingService } from '../services/access-mapping.service';
import { CreateAccessMappingDto } from '../dtos/create-access-mapping.dto';
import { AccessMapping } from '../entities/access-mapping.entity';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { User } from '../../auth/entities/user.entity';

@ApiTags('SSH环境访问映射')
@Controller('ssh-environments/:envId/access-mappings')
export class AccessMappingController {
  constructor(private readonly accessMappingService: AccessMappingService) {}

  @Get()
  @ApiOperation({ summary: '获取SSH环境访问映射列表' })
  @ApiParam({ name: 'envId', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回访问映射列表',
    type: [AccessMapping],
  })
  async findAll(
    @CurrentUser() user: User,
    @Param('envId') envId: string,
  ): Promise<AccessMapping[]> {
    return this.accessMappingService.findAllBySshEnv(user.id, envId);
  }

  @Post('health-check')
  @ApiOperation({ summary: '探测SSH环境下访问映射健康状态并回写状态' })
  @ApiParam({ name: 'envId', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回刷新后的访问映射列表',
    type: [AccessMapping],
  })
  async healthCheckAll(
    @CurrentUser() user: User,
    @Param('envId') envId: string,
  ): Promise<AccessMapping[]> {
    return this.accessMappingService.findAllBySshEnvWithHealth(user.id, envId);
  }

  @Post()
  @ApiOperation({ summary: '创建SSH环境访问映射' })
  @ApiParam({ name: 'envId', description: 'SSH环境ID' })
  @ApiResponse({
    status: 201,
    description: '成功创建访问映射',
    type: AccessMapping,
  })
  async create(
    @CurrentUser() user: User,
    @Param('envId') envId: string,
    @Body() dto: CreateAccessMappingDto,
  ): Promise<AccessMapping> {
    return this.accessMappingService.create(user.id, envId, dto);
  }

  @Delete(':mappingId')
  @ApiOperation({ summary: '删除SSH环境访问映射' })
  @ApiParam({ name: 'envId', description: 'SSH环境ID' })
  @ApiParam({ name: 'mappingId', description: '访问映射ID' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse({ status: 204, description: '成功删除访问映射' })
  async remove(
    @CurrentUser() user: User,
    @Param('envId') envId: string,
    @Param('mappingId') mappingId: string,
  ): Promise<void> {
    await this.accessMappingService.remove(user.id, envId, mappingId);
  }

  @Post(':mappingId/health-check')
  @ApiOperation({ summary: '探测单个访问映射健康状态并回写状态' })
  @ApiParam({ name: 'envId', description: 'SSH环境ID' })
  @ApiParam({ name: 'mappingId', description: '访问映射ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回刷新后的访问映射',
    type: AccessMapping,
  })
  async healthCheckOne(
    @CurrentUser() user: User,
    @Param('envId') envId: string,
    @Param('mappingId') mappingId: string,
  ): Promise<AccessMapping> {
    return this.accessMappingService.healthCheckMapping(user.id, envId, mappingId);
  }
}
