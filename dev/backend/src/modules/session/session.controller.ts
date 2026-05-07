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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { Request, Response } from 'express';
import { SessionService } from './session.service';
import { AiHandlerService } from './ai-handler.service';
import { MessageService, SessionContextPathItem } from './message.service';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpsertEmbeddedSessionDto } from './dto/upsert-embedded-session.dto';
import { RegisterEmbeddedSessionToolDto } from './dto/register-embedded-session-tool.dto';
import { ReportEmbeddedToolResultDto } from './dto/report-embedded-tool-result.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../auth/entities/user.entity';
import { SessionOwnershipGuard } from './guards/session-ownership.guard';
import { EmbeddedToolInvocationHubService } from './tools';

@ApiTags('会话管理')
@ApiBearerAuth()
@Controller('sessions')
export class SessionController {
  constructor(
    private readonly sessionService: SessionService,
    private readonly aiHandlerService: AiHandlerService,
    private readonly messageService: MessageService,
    private readonly embeddedToolInvocationHubService: EmbeddedToolInvocationHubService,
  ) {}

  private parseContextPath(rawContextPath: string): string {
    try {
      const decoded = decodeURIComponent(rawContextPath);
      return decoded.startsWith('/') ? decoded : `/${decoded}`;
    } catch {
      throw new BadRequestException('Invalid contextPath');
    }
  }

  private parseBooleanQuery(raw: string | undefined, field: string, defaultValue: boolean): boolean {
    if (raw === undefined || raw === null || raw === '') {
      return defaultValue;
    }

    if (raw === '1' || raw.toLowerCase() === 'true') {
      return true;
    }

    if (raw === '0' || raw.toLowerCase() === 'false') {
      return false;
    }

    throw new BadRequestException(`Invalid ${field}`);
  }

  private async buildSessionContextPathSnapshot(sessionId: string): Promise<{
    items: Array<SessionContextPathItem & { hasRunningHandler: boolean }>;
    defaultContextPath: string;
  }> {
    const items = await this.messageService.getSessionContextPathItems(sessionId);
    return {
      items: items.map((item) => ({
        ...item,
        hasRunningHandler: this.aiHandlerService.isContextProcessing(sessionId, item.contextPath),
      })),
      defaultContextPath: '/',
    };
  }

  private contextPathItemSignature(item: SessionContextPathItem & { hasRunningHandler: boolean }): string {
    return [
      item.parentContextPath ?? '',
      item.latestSeq ?? '',
      item.latestMessageCreatedAt ?? '',
      item.latestStopReason ?? '',
      item.latestError ?? '',
      item.hasRunningHandler ? '1' : '0',
    ].join('|');
  }

  private emitContextPathDiffEvents(
    res: Response,
    nextEventIndex: () => number,
    previousMap: Map<string, SessionContextPathItem & { hasRunningHandler: boolean }>,
    latestMap: Map<string, SessionContextPathItem & { hasRunningHandler: boolean }>,
    eventNames: { upsert: string; remove: string },
  ): void {
    for (const [contextPath, item] of latestMap.entries()) {
      const old = previousMap.get(contextPath);
      if (!old || this.contextPathItemSignature(old) !== this.contextPathItemSignature(item)) {
        this.writeSseEvent(res, nextEventIndex(), eventNames.upsert, { item });
      }
    }

    for (const [contextPath] of previousMap.entries()) {
      if (!latestMap.has(contextPath)) {
        this.writeSseEvent(res, nextEventIndex(), eventNames.remove, { contextPath });
      }
    }
  }

  private writeSseEvent(
    res: Response,
    eventIndex: number,
    eventType: string,
    payload: Record<string, unknown>,
  ) {
    res.write(`id: ${eventIndex}\n`);
    res.write(`event: ${eventType}\n`);
    res.write(`data: ${JSON.stringify({ event_index: eventIndex, ...payload })}\n\n`);
  }

  private serializeSession(session: {
    id: string;
    title: string;
    createdAt: Date;
    updatedAt: Date;
    isFavorite: boolean;
    sshEnvironmentId?: string | null;
    workDirectory?: string | null;
    sessionType?: 'normal' | 'embedded';
    embedSource?: string | null;
    externalSessionKey?: string | null;
    readonlyInMain?: boolean;
  }) {
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      isFavorite: session.isFavorite,
      sshEnvironmentId: session.sshEnvironmentId,
      workDirectory: session.workDirectory,
      sessionType: session.sessionType ?? 'normal',
      embedSource: session.embedSource ?? undefined,
      externalSessionKey: session.externalSessionKey ?? undefined,
      readonlyInMain: session.readonlyInMain ?? false,
    };
  }

  @Get()
  @ApiOperation({ summary: '获取会话列表' })
  async findAll(
    @CurrentUser() user: User,
    @Query() query: PaginationDto,
  ): Promise<{ total: number; sessions: any[] }> {
    const result = await this.sessionService.findAll(user.id, query);
    return {
      total: result.total,
      sessions: result.sessions.map((session) => this.serializeSession(session)),
    };
  }

  @Post('embed/upsert')
  @ApiOperation({ summary: '按外部业务键 upsert 嵌入式会话' })
  async upsertEmbedded(
    @CurrentUser() user: User,
    @Body() upsertDto: UpsertEmbeddedSessionDto,
  ) {
    const result = await this.sessionService.upsertEmbedded(user.id, upsertDto);
    return {
      ...this.serializeSession(result.session),
      mode: result.mode,
    };
  }

  @Get(':sessionId')
  @ApiOperation({ summary: '获取单个会话详情' })
  @UseGuards(SessionOwnershipGuard)
  async findOne(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
  ) {
    const session = await this.sessionService.findOne(user.id, sessionId);
    return this.serializeSession(session);
  }

  @Post(':sessionId/embed-tools')
  @ApiOperation({ summary: '注册嵌入式会话工具（session 级）' })
  @UseGuards(SessionOwnershipGuard)
  async registerEmbeddedTool(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body() dto: RegisterEmbeddedSessionToolDto,
  ) {
    const tool = await this.sessionService.registerEmbeddedTool(user.id, sessionId, dto);
    return {
      id: tool.id,
      sessionId: tool.sessionId,
      name: tool.toolName,
      description: tool.description,
      inputSchema: tool.inputSchema,
      createdAt: tool.createdAt.toISOString(),
      updatedAt: tool.updatedAt.toISOString(),
    };
  }

  @Delete(':sessionId/embed-tools/:toolName')
  @ApiOperation({ summary: '移除嵌入式会话工具（session 级）' })
  @UseGuards(SessionOwnershipGuard)
  async unregisterEmbeddedTool(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Param('toolName') toolName: string,
  ) {
    await this.sessionService.unregisterEmbeddedTool(user.id, sessionId, decodeURIComponent(toolName));
    return;
  }

  @Post(':sessionId/embed-tools/call-result')
  @ApiOperation({ summary: '回传嵌入式会话工具调用结果' })
  @UseGuards(SessionOwnershipGuard)
  async reportEmbeddedToolResult(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Body() dto: ReportEmbeddedToolResultDto,
  ) {
    const result = await this.sessionService.reportEmbeddedToolResult(user.id, sessionId, dto);
    return {
      id: result.id,
      sessionId: result.sessionId,
      callId: result.callId,
      ok: result.ok,
      result: result.resultPayload,
      errorMessage: result.errorMessage,
      createdAt: result.createdAt.toISOString(),
      updatedAt: result.updatedAt.toISOString(),
    };
  }

  @Post()
  @ApiOperation({ summary: '创建会话' })
  async create(
    @CurrentUser() user: User,
    @Body() createDto: CreateSessionDto,
  ) {
    const session = await this.sessionService.create(user.id, createDto);
    return this.serializeSession(session);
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

  @Get(':sessionId/context-paths')
  @ApiOperation({ summary: '获取会话上下文路径列表（watch=1 时返回 SSE 变化流）' })
  @UseGuards(SessionOwnershipGuard)
  async getContextPaths(
    @Param('sessionId') sessionId: string,
    @Query('watch') watchRaw: string | undefined,
    @Query('include_snapshot') includeSnapshotRaw: string | undefined,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const watch = this.parseBooleanQuery(watchRaw, 'watch', false);

    if (!watch) {
      res.json(await this.buildSessionContextPathSnapshot(sessionId));
      return;
    }

    const includeSnapshot = this.parseBooleanQuery(includeSnapshotRaw, 'include_snapshot', true);
    const parsedLastEventId = lastEventIdRaw === undefined ? -1 : Number(lastEventIdRaw);

    if (!Number.isInteger(parsedLastEventId) || parsedLastEventId < -1) {
      throw new BadRequestException('Invalid last-event-id header');
    }

    let eventIndex = parsedLastEventId;
    const nextEventIndex = () => {
      eventIndex += 1;
      return eventIndex;
    };

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let previousSnapshot = await this.buildSessionContextPathSnapshot(sessionId);
    let previousMap = new Map(previousSnapshot.items.map((item) => [item.contextPath, item]));

    if (includeSnapshot || parsedLastEventId >= 0) {
      this.writeSseEvent(res, nextEventIndex(), 'snapshot', previousSnapshot);
    }

    const pollTimer = setInterval(async () => {
      try {
        const latestSnapshot = await this.buildSessionContextPathSnapshot(sessionId);
        const latestMap = new Map(latestSnapshot.items.map((item) => [item.contextPath, item]));

        this.emitContextPathDiffEvents(res, nextEventIndex, previousMap, latestMap, {
          upsert: 'upsert',
          remove: 'remove',
        });

        previousSnapshot = latestSnapshot;
        previousMap = latestMap;
      } catch (error) {
        this.writeSseEvent(res, nextEventIndex(), 'error', {
          code: 'CONTEXT_PATH_WATCH_FAILED',
          message: error instanceof Error ? error.message : 'context path watch failed',
        });
        cleanup();
      }
    }, 1200);

    const heartbeatTimer = setInterval(() => {
      this.writeSseEvent(res, nextEventIndex(), 'heartbeat', { ts: Date.now() });
    }, 20000);

    const cleanup = () => {
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
  }

  @Get(':sessionId/session-events')
  @ApiOperation({ summary: '订阅 session 级统一事件流（context-path + embedded tool invoke）' })
  @UseGuards(SessionOwnershipGuard)
  async watchSessionEvents(
    @Param('sessionId') sessionId: string,
    @Query('include_snapshot') includeSnapshotRaw: string | undefined,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const includeSnapshot = this.parseBooleanQuery(includeSnapshotRaw, 'include_snapshot', true);
    const parsedLastEventId = lastEventIdRaw === undefined ? -1 : Number(lastEventIdRaw);
    if (!Number.isInteger(parsedLastEventId) || parsedLastEventId < -1) {
      throw new BadRequestException('Invalid last-event-id header');
    }

    let eventIndex = parsedLastEventId;
    const nextEventIndex = () => {
      eventIndex += 1;
      return eventIndex;
    };

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let previousSnapshot = await this.buildSessionContextPathSnapshot(sessionId);
    let previousMap = new Map(previousSnapshot.items.map((item) => [item.contextPath, item]));

    if (includeSnapshot || parsedLastEventId >= 0) {
      this.writeSseEvent(res, nextEventIndex(), 'context_snapshot', previousSnapshot);
    }

    // Frontend container owns its own invoke state; do not replay retained invoke events on refresh.
    const unsubscribeInvoke = this.embeddedToolInvocationHubService.subscribe(
      sessionId,
      this.embeddedToolInvocationHubService.getNextEventIndex(sessionId),
      (event) => {
        if (!res.writableEnded) {
          this.writeSseEvent(res, nextEventIndex(), 'invoke', event.payload as unknown as Record<string, unknown>);
        }
      },
    );

    const pollTimer = setInterval(async () => {
      try {
        const latestSnapshot = await this.buildSessionContextPathSnapshot(sessionId);
        const latestMap = new Map(latestSnapshot.items.map((item) => [item.contextPath, item]));

        this.emitContextPathDiffEvents(res, nextEventIndex, previousMap, latestMap, {
          upsert: 'context_upsert',
          remove: 'context_remove',
        });

        previousSnapshot = latestSnapshot;
        previousMap = latestMap;
      } catch (error) {
        this.writeSseEvent(res, nextEventIndex(), 'error', {
          code: 'SESSION_EVENTS_CONTEXT_WATCH_FAILED',
          message: error instanceof Error ? error.message : 'session events context watch failed',
        });
      }
    }, 1200);

    const heartbeatTimer = setInterval(() => {
      this.writeSseEvent(res, nextEventIndex(), 'heartbeat', { ts: Date.now() });
    }, 20000);

    const cleanup = () => {
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      unsubscribeInvoke();
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
  }

  @Post(':sessionId/context-paths/:contextPath/interactive/input')
  @ApiOperation({ summary: '发送交互式工具输入' })
  @UseGuards(SessionOwnershipGuard)
  async sendInteractiveInput(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Body() body: {
      seq: number;
      subSeq: number;
      input: unknown;
    },
  ) {
    const contextPath = this.parseContextPath(contextPathRaw);
    await this.aiHandlerService.handleToolInput(
      sessionId,
      contextPath,
      body.seq,
      body.subSeq,
      body.input,
    );
    return { success: true };
  }

  @Sse(':sessionId/context-paths/:contextPath/tool-streaming')
  @ApiOperation({ summary: '获取工具独立交互流（SSE）' })
  @UseGuards(SessionOwnershipGuard)
  async getToolStreaming(
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Query('seq') seqRaw: string,
    @Query('sub_seq') subSeqRaw: string,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
    @CurrentUser() user: User,
  ): Promise<Observable<MessageEvent>> {
    if (!contextPathRaw || !seqRaw || !subSeqRaw) {
      throw new BadRequestException('Missing required query parameters');
    }

    const contextPath = this.parseContextPath(contextPathRaw);

    if (lastEventIdRaw === undefined) {
      throw new BadRequestException('MISSING_LAST_EVENT_ID');
    }

    const seq = Number(seqRaw);
    const subSeq = Number(subSeqRaw);
    const lastEventId = Number(lastEventIdRaw);
    let nextEventIndex = lastEventId + 1;

    if (!Number.isInteger(seq) || !Number.isInteger(subSeq) || !Number.isInteger(lastEventId) || lastEventId < -1) {
      throw new BadRequestException('Invalid query parameters');
    }

    const generator = this.aiHandlerService.getToolStreamingContent(
      sessionId,
      contextPath,
      seq,
      subSeq,
      nextEventIndex,
    );

    return new Observable<MessageEvent>((subscriber) => {
      const processStream = async () => {
        try {
          for await (const event of generator) {
            nextEventIndex = event.eventIndex + 1;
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
          const errorMessage = error instanceof Error ? error.message : 'tool stream failed';

          // 对于 tool-streaming，错误场景也必须显式发送终止事件，
          // 否则前端会把 EOF 视为异常并触发重连风暴。
          subscriber.next({
            type: 'error',
            id: String(nextEventIndex),
            data: {
              event_index: nextEventIndex,
              error: errorMessage,
              sub_seq: subSeq,
            },
          } as MessageEvent);
          nextEventIndex += 1;

          subscriber.next({
            type: 'done',
            id: String(nextEventIndex),
            data: {
              event_index: nextEventIndex,
              state: 'error',
              stopReason: 'error',
              sub_seq: subSeq,
            },
          } as MessageEvent);

          subscriber.complete();
        }
      };

      processStream();
    });
  }

  @Post(':sessionId/context-paths/:contextPath/tool-input')
  @ApiOperation({ summary: '发送工具交互输入' })
  @UseGuards(SessionOwnershipGuard)
  async sendToolInput(
    @CurrentUser() user: User,
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Body()
    body: {
      seq: number;
      subSeq: number;
      input: unknown;
    },
  ) {
    const contextPath = this.parseContextPath(contextPathRaw);
    await this.aiHandlerService.handleToolInput(
      sessionId,
      contextPath,
      body.seq,
      body.subSeq,
      body.input,
    );
    return { accepted: true };
  }
}
