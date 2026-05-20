import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  MessageEvent,
  Param,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../auth/entities/user.entity';
import { ConnectedObjectService } from './connected-object.service';
import { ConnectedObjectInvocationHubService } from './connected-object-invocation-hub.service';
import { UpsertConnectedObjectDto } from './dto/upsert-connected-object.dto';
import { HeartbeatConnectedObjectDto } from './dto/heartbeat-connected-object.dto';
import { UnregisterConnectedObjectDto } from './dto/unregister-connected-object.dto';
import { RegisterConnectedObjectToolDto } from './dto/register-connected-object-tool.dto';
import { ConnectedObjectToolCallDto } from './dto/connected-object-tool-call.dto';
import { ReportConnectedObjectToolResultDto } from './dto/report-connected-object-tool-result.dto';
import { ConnectedObjectState } from './entities/connected-object.entity';

@ApiTags('连接对象')
@ApiBearerAuth()
@Controller('connected-objects')
export class ConnectedObjectController {
  constructor(
    private readonly connectedObjectService: ConnectedObjectService,
    private readonly connectedObjectInvocationHubService: ConnectedObjectInvocationHubService,
  ) {}

  @Sse('events')
  @ApiOperation({ summary: '订阅连接对象调用事件流（SSE）' })
  async watchConnectionEvents(
    @CurrentUser() user: User,
    @Query('connectionId') connectionId: string | undefined,
    @Query('objectId') objectId: string | undefined,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
  ): Promise<Observable<MessageEvent>> {
    const normalizedConnectionId = typeof connectionId === 'string' ? connectionId.trim() : '';
    const normalizedObjectId = typeof objectId === 'string' ? objectId.trim() : '';
    if (!normalizedConnectionId && !normalizedObjectId) {
      throw new BadRequestException('Missing connectionId or objectId');
    }

    const resolvedConnectionId = normalizedObjectId
      ? await this.connectedObjectService.resolveConnectionIdByObjectId(user.id, normalizedObjectId)
      : normalizedConnectionId;

    if (!resolvedConnectionId) {
      throw new BadRequestException('CONNECTED_OBJECT_CONNECTION_UNAVAILABLE');
    }

    if (normalizedConnectionId && normalizedConnectionId !== resolvedConnectionId) {
      throw new BadRequestException('connectionId does not match objectId binding');
    }

    let fromEventIndex = this.connectedObjectInvocationHubService.getNextEventIndex(resolvedConnectionId);
    if (lastEventIdRaw !== undefined) {
      const parsedLastEventId = Number(lastEventIdRaw);
      if (!Number.isInteger(parsedLastEventId) || parsedLastEventId < -1) {
        throw new BadRequestException('Invalid last-event-id header');
      }
      fromEventIndex = parsedLastEventId + 1;
    }

    return new Observable<MessageEvent>((subscriber) => {

      const unsubscribe = this.connectedObjectInvocationHubService.subscribe(
        resolvedConnectionId,
        fromEventIndex,
        (event) => {
          if (event.payload.user_id !== user.id) {
            return;
          }

          if (normalizedObjectId && event.payload.object_id !== normalizedObjectId) {
            return;
          }

          subscriber.next({
            type: 'invoke',
            id: String(event.eventIndex),
            data: {
              event_index: event.eventIndex,
              ...event.payload,
            },
          } as MessageEvent);
        },
      );

      return () => {
        unsubscribe();
      };
    });
  }

  @Post('upsert')
  @ApiOperation({ summary: '注册或更新连接对象' })
  async upsert(
    @CurrentUser() user: User,
    @Body() dto: UpsertConnectedObjectDto,
  ) {
    const result = await this.connectedObjectService.upsert(user.id, dto);
    return {
      ...this.connectedObjectService.serializeObject(result.object),
      mode: result.mode,
    };
  }

  @Post('heartbeat')
  @ApiOperation({ summary: '连接对象心跳' })
  async heartbeat(
    @CurrentUser() user: User,
    @Body() dto: HeartbeatConnectedObjectDto,
  ) {
    const object = await this.connectedObjectService.heartbeat(user.id, dto.objectRef, dto.ts);
    return this.connectedObjectService.serializeObject(object);
  }

  @Post('unregister')
  @ApiOperation({ summary: '反注册连接对象' })
  async unregister(
    @CurrentUser() user: User,
    @Body() dto: UnregisterConnectedObjectDto,
  ) {
    await this.connectedObjectService.unregister(user.id, dto.objectRef);
    return { ok: true };
  }

  @Get()
  @ApiOperation({ summary: '获取连接对象列表' })
  async list(
    @CurrentUser() user: User,
    @Query('state') state?: ConnectedObjectState,
  ) {
    const rows = await this.connectedObjectService.list(user.id, state);
    return {
      items: rows.map((item) => this.connectedObjectService.serializeObject(item)),
    };
  }

  @Get('discovery')
  @ApiOperation({ summary: '连接对象发现接口（供 connected_object_find）' })
  async discovery(
    @CurrentUser() user: User,
    @Query('query') query?: string,
    @Query('objectType') objectType?: string,
    @Query('states') statesRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const states = statesRaw
      ? statesRaw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean) as ConnectedObjectState[]
      : undefined;

    const limit = limitRaw ? Number(limitRaw) : undefined;

    const rows = await this.connectedObjectService.discovery(user.id, {
      query,
      objectType,
      states,
      limit,
    });

    return {
      items: rows.map((item) => this.connectedObjectService.serializeObject(item)),
    };
  }

  @Get(':objectId/tool-guide')
  @ApiOperation({ summary: '读取对象工具说明（供 connected_object_tool_guide）' })
  async toolGuide(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
    @Query('toolName') toolName?: string,
  ) {
    return this.connectedObjectService.getToolGuide(user.id, objectId, toolName);
  }

  @Post(':objectId/tool-call')
  @ApiOperation({ summary: '调用对象工具（供 connected_object_tool_call）' })
  async toolCall(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
    @Body() dto: ConnectedObjectToolCallDto,
  ) {
    return this.connectedObjectService.callTool(user.id, objectId, dto);
  }

  @Post(':objectId/tools')
  @ApiOperation({ summary: '注册连接对象工具（兼容 embed 注册语法）' })
  async registerTool(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
    @Body() dto: RegisterConnectedObjectToolDto,
  ) {
    const tool = await this.connectedObjectService.registerTool(user.id, objectId, dto);
    return {
      id: tool.id,
      objectId: tool.objectId,
      name: tool.toolName,
      description: tool.description,
      inputSchema: tool.inputSchema,
      enabled: tool.enabled,
      createdAt: tool.createdAt.toISOString(),
      updatedAt: tool.updatedAt.toISOString(),
    };
  }

  @Delete(':objectId/tools/:toolName')
  @ApiOperation({ summary: '移除连接对象工具' })
  async unregisterTool(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
    @Param('toolName') toolName: string,
  ) {
    await this.connectedObjectService.unregisterTool(user.id, objectId, decodeURIComponent(toolName));
    return { ok: true };
  }

  @Post(':objectId/tools/call-result')
  @ApiOperation({ summary: '回传连接对象工具调用结果' })
  async reportToolResult(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
    @Body() dto: ReportConnectedObjectToolResultDto,
  ) {
    const result = await this.connectedObjectService.reportToolResult(user.id, objectId, dto);
    return {
      id: result.id,
      objectId: result.objectId,
      callId: result.callId,
      ok: result.ok,
      result: result.resultPayload,
      errorMessage: result.errorMessage,
      createdAt: result.createdAt.toISOString(),
      updatedAt: result.updatedAt.toISOString(),
    };
  }

  @Get(':objectId/events')
  @ApiOperation({ summary: '获取连接对象事件（占位）' })
  async events(
    @CurrentUser() user: User,
    @Param('objectId') objectId: string,
  ) {
    return this.connectedObjectService.getObjectEvents(user.id, objectId);
  }
}
