import {
  BadRequestException,
  Controller,
  Get,
  MessageEvent,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Headers,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { SessionService } from './session.service';
import { AiHandlerService } from './ai-handler.service';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../auth/entities/user.entity';
import { SessionOwnershipGuard } from './guards/session-ownership.guard';

@ApiTags('会话管理')
@ApiBearerAuth()
@Controller('sessions')
export class SessionController {
  constructor(
    private readonly sessionService: SessionService,
    private readonly aiHandlerService: AiHandlerService,
  ) {}

  @Get()
  @ApiOperation({ summary: '获取会话列表' })
  async findAll(
    @CurrentUser() user: User,
    @Query() query: PaginationDto,
  ): Promise<{ total: number; sessions: any[] }> {
    const result = await this.sessionService.findAll(user.id, query);
    return {
      total: result.total,
      sessions: result.sessions.map((session) => ({
        id: session.id,
        title: session.title,
        createdAt: session.createdAt.toISOString(),
        updatedAt: session.updatedAt.toISOString(),
        isFavorite: session.isFavorite,
        sshEnvironmentId: session.sshEnvironmentId,
        workDirectory: session.workDirectory,
      })),
    };
  }

  @Post()
  @ApiOperation({ summary: '创建会话' })
  async create(
    @CurrentUser() user: User,
    @Body() createDto: CreateSessionDto,
  ) {
    const session = await this.sessionService.create(user.id, createDto);
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      isFavorite: session.isFavorite,
      sshEnvironmentId: session.sshEnvironmentId,
      workDirectory: session.workDirectory,
    };
  }

  @Put(':sessionId')
  @ApiOperation({ summary: '更新会话' })
  @UseGuards(SessionOwnershipGuard)
  async update(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body() updateDto: UpdateSessionDto,
  ) {
    await this.sessionService.update(user.id, sessionId, updateDto);
    return;
  }

  @Delete(':sessionId')
  @ApiOperation({ summary: '删除会话' })
  @UseGuards(SessionOwnershipGuard)
  async delete(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
  ) {
    await this.sessionService.delete(user.id, sessionId);
    return;
  }

  @Put(':sessionId/favorite')
  @ApiOperation({ summary: '切换收藏状态' })
  @UseGuards(SessionOwnershipGuard)
  async toggleFavorite(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body('isFavorite') isFavorite: boolean,
  ) {
    const session = await this.sessionService.toggleFavorite(
      user.id,
      sessionId,
      isFavorite,
    );
    return {
      id: session.id,
      isFavorite: session.isFavorite,
    };
  }

  @Post(':sessionId/interactive/input')
  @ApiOperation({ summary: '发送交互式工具输入' })
  @UseGuards(SessionOwnershipGuard)
  async sendInteractiveInput(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body() body: {
      contextPath: string;
      seq: number;
      subSeq: number;
      input: unknown;
    },
  ) {
    await this.aiHandlerService.handleToolInput(
      sessionId,
      body.contextPath,
      body.seq,
      body.subSeq,
      body.input,
    );
    return { success: true };
  }

  @Sse(':sessionId/tool-streaming')
  @ApiOperation({ summary: '获取工具独立交互流（SSE）' })
  @UseGuards(SessionOwnershipGuard)
  async getToolStreaming(
    @Param('sessionId') sessionId: string,
    @Query('context_path') contextPath: string,
    @Query('seq') seqRaw: string,
    @Query('sub_seq') subSeqRaw: string,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
    @CurrentUser() user: User,
  ): Promise<Observable<MessageEvent>> {
    if (!contextPath || !seqRaw || !subSeqRaw) {
      throw new BadRequestException('Missing required query parameters');
    }

    if (lastEventIdRaw === undefined) {
      throw new BadRequestException('MISSING_LAST_EVENT_ID');
    }

    const seq = Number(seqRaw);
    const subSeq = Number(subSeqRaw);
    const lastEventId = Number(lastEventIdRaw);
    const eventIndex = lastEventId + 1;

    if (!Number.isInteger(seq) || !Number.isInteger(subSeq) || !Number.isInteger(lastEventId) || lastEventId < -1) {
      throw new BadRequestException('Invalid query parameters');
    }

    const generator = this.aiHandlerService.getToolStreamingContent(
      sessionId,
      contextPath,
      seq,
      subSeq,
      eventIndex,
    );

    return new Observable<MessageEvent>((subscriber) => {
      const processStream = async () => {
        try {
          for await (const event of generator) {
            subscriber.next({
              type: event.eventType,
              id: String(event.eventIndex),
              data: {
                event_index: event.eventIndex,
                ...event.payload,
              },
            } as MessageEvent);
          }
          subscriber.complete();
        } catch (error) {
          subscriber.error(error);
        }
      };

      processStream();
    });
  }

  @Post(':sessionId/tool-input')
  @ApiOperation({ summary: '发送工具交互输入' })
  @UseGuards(SessionOwnershipGuard)
  async sendToolInput(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body()
    body: {
      contextPath: string;
      seq: number;
      subSeq: number;
      input: unknown;
    },
  ) {
    await this.aiHandlerService.handleToolInput(
      sessionId,
      body.contextPath,
      body.seq,
      body.subSeq,
      body.input,
    );
    return { accepted: true };
  }
}
