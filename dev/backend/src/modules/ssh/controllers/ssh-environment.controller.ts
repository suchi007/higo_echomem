import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  Headers,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiConsumes,
} from '@nestjs/swagger';
import { SshEnvironmentService } from '../services/ssh-environment.service';
import { CreateSshEnvironmentDto } from '../dtos/create-ssh-environment.dto';
import { UpdateSshEnvironmentDto } from '../dtos/update-ssh-environment.dto';
import { SshEnvironmentResponseDto } from '../dtos/ssh-environment-response.dto';
import { HealthCheckResponseDto } from '../dtos/health-check-response.dto';
import { Request, Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { User } from '../../auth/entities/user.entity';

@ApiTags('SSH环境管理')
@Controller('ssh-environments')
export class SshEnvironmentController {
  constructor(private readonly sshEnvService: SshEnvironmentService) {}

  @Get()
  @ApiOperation({ summary: '获取SSH环境列表' })
  @ApiResponse({
    status: 200,
    description: '成功返回SSH环境列表',
    type: [SshEnvironmentResponseDto],
  })
  async findAll(@CurrentUser() user: User): Promise<SshEnvironmentResponseDto[]> {
    return this.sshEnvService.findAll(user.id);
  }

  @Get('default')
  @ApiOperation({ summary: '获取默认SSH环境' })
  @ApiResponse({
    status: 200,
    description: '成功返回默认SSH环境（若不存在返回 null）',
    type: SshEnvironmentResponseDto,
  })
  async findDefault(@CurrentUser() user: User): Promise<SshEnvironmentResponseDto | null> {
    return this.sshEnvService.findDefault(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: '获取SSH环境详情' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回SSH环境详情',
    type: SshEnvironmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async findOne(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<SshEnvironmentResponseDto> {
    return this.sshEnvService.findOne(user.id, id);
  }

  @Post()
  @ApiOperation({ summary: '创建SSH环境' })
  @ApiResponse({
    status: 201,
    description: '成功创建SSH环境',
    type: SshEnvironmentResponseDto,
  })
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateSshEnvironmentDto,
  ): Promise<SshEnvironmentResponseDto> {
    return this.sshEnvService.create(user.id, dto);
  }

  @Post(':id/default')
  @ApiOperation({ summary: '设置默认SSH环境' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功设置默认SSH环境',
    type: SshEnvironmentResponseDto,
  })
  async setDefault(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<SshEnvironmentResponseDto> {
    return this.sshEnvService.setDefault(user.id, id);
  }

  @Put(':id')
  @ApiOperation({ summary: '更新SSH环境' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse({ status: 204, description: '成功更新SSH环境' })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async update(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateSshEnvironmentDto,
  ): Promise<void> {
    await this.sshEnvService.update(user.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除SSH环境' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse({ status: 204, description: '成功删除SSH环境' })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async remove(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<void> {
    await this.sshEnvService.remove(user.id, id);
  }

  @Post(':id/connect')
  @ApiOperation({ summary: '手动连接SSH环境' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功建立SSH连接',
  })
  @ApiResponse({ status: 401, description: 'SSH认证失败' })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  @ApiResponse({ status: 409, description: '连接已存在' })
  async connect(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<{ id: string; status: string; message: string }> {
    return this.sshEnvService.connect(user.id, id);
  }

  @Get(':id/health')
  @ApiOperation({ summary: '检查SSH环境健康状态' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回健康状态',
    type: HealthCheckResponseDto,
  })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async healthCheck(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<HealthCheckResponseDto> {
    const result = await this.sshEnvService.healthCheck(user.id, id);
    return {
      id,
      status: result.status,
      message: result.message,
    };
  }

  @Post(':id/restart')
  @ApiOperation({ summary: '强制重连SSH通道' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功触发SSH通道强制重连',
  })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async restart(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<{ id: string; status: string; message: string }> {
    return this.sshEnvService.restart(user.id, id);
  }

  @Get(':id/sessions')
  @ApiOperation({ summary: '获取SSH环境关联的会话' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({
    status: 200,
    description: '成功返回关联会话列表',
  })
  @ApiResponse({ status: 404, description: 'SSH环境不存在' })
  async getSessions(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<any[]> {
    return this.sshEnvService.getSessions(user.id, id);
  }

  @Post(':id/upload')
  @ApiOperation({ summary: '上传文件到SSH环境' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 200, description: '上传处理完成（可能部分失败）' })
  async uploadFiles(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<{
    envId: string;
    path: string;
    summary: {
      total: number;
      succeeded: number;
      failed: number;
      uploadedAt: string;
    };
    files: Array<{
      name: string;
      path: string;
      size: number;
      contentType: string;
      status: 'success' | 'failed';
      error?: string;
    }>;
  }> {
    return this.sshEnvService.uploadFiles(user.id, id, req);
  }

  @Get(':id/files/*')
  @ApiOperation({ summary: '预览SSH环境文件（认证）' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({ status: 200, description: '读取成功' })
  @ApiResponse({ status: 206, description: '部分内容读取成功' })
  @ApiResponse({ status: 404, description: 'SSH环境或文件不存在' })
  async previewFile(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Headers('range') rangeHeader: string | undefined,
    @Headers('accept') acceptHeader: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const rawPath = req.params[0];
    const wantsSse =
      typeof acceptHeader === 'string' &&
      acceptHeader.toLowerCase().includes('text/event-stream');

    if (wantsSse) {
      res.status(HttpStatus.OK);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      const controller = new AbortController();
      req.on('close', () => controller.abort());

      try {
        await this.sshEnvService.streamFilePreview(
          user.id,
          id,
          rawPath,
          (chunk) => {
            res.write(`event: chunk\ndata: ${JSON.stringify({ chunk })}\n\n`);
          },
          controller.signal,
        );
        res.write('event: done\ndata: {}\n\n');
      } catch (error) {
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: error.message })}\n\n`,
        );
      } finally {
        res.end();
      }

      return;
    }

    const result = await this.sshEnvService.readFilePreview(
      user.id,
      id,
      rawPath,
      rangeHeader,
    );

    res.status(result.statusCode);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    if (result.contentRange) {
      res.setHeader('Content-Range', result.contentRange);
    }
    if (result.contentDisposition) {
      res.setHeader('Content-Disposition', result.contentDisposition);
    }
    res.send(result.body);
  }

  @Get(':id/download/*')
  @ApiOperation({ summary: '下载 SSH 环境文件（流式）' })
  @ApiParam({ name: 'id', description: 'SSH环境ID' })
  @ApiResponse({ status: 200, description: '下载成功' })
  @ApiResponse({ status: 206, description: '分段下载成功' })
  @ApiResponse({ status: 404, description: 'SSH环境或文件不存在' })
  async downloadFile(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Headers('range') rangeHeader: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const rawPath = req.params[0];
    await this.sshEnvService.streamFileDownload(
      user.id,
      id,
      rawPath,
      res,
      rangeHeader,
    );
  }
}
