import {
  Controller,
  Post,
  Param,
  Body,
  Query,
  Headers,
  Logger,
  Sse,
  MessageEvent,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Observable, from, map } from 'rxjs';
import { MessageService, SendMessageResult } from './message.service';
import { AiHandlerService } from './ai-handler.service';
import { SessionQueueService } from './session-queue.service';
import { SessionService } from './session.service';
import { SendMessageDto } from './dto/send-message.dto';
import { StopStreamingDto } from './dto/stop-streaming.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../auth/entities/user.entity';
import { SessionOwnershipGuard } from './guards/session-ownership.guard';

@ApiTags('会话消息')
@ApiBearerAuth()
@Controller('sessions')
@UseGuards(SessionOwnershipGuard)
export class MessageController {
  private readonly logger = new Logger(MessageController.name);

  constructor(
    private messageService: MessageService,
    private aiHandlerService: AiHandlerService,
    private sessionQueueService: SessionQueueService,
    private sessionService: SessionService,
  ) {}

  private parseContextPath(rawContextPath: string): string {
    try {
      const decoded = decodeURIComponent(rawContextPath);
      return decoded.startsWith('/') ? decoded : `/${decoded}`;
    } catch {
      throw new BadRequestException('Invalid contextPath');
    }
  }

  /**
   * 获取/发送消息
   * 每条 message 记录代表一个对话轮次
   */
  @Post(':sessionId/context-paths/:contextPath/messages')
  @ApiOperation({ summary: '获取/发送消息' })
  async sendMessage(
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Body() sendMessageDto: SendMessageDto,
    @CurrentUser() user: User,
  ): Promise<{ code: number; data: SendMessageResult }> {
    const contextPath = this.parseContextPath(contextPathRaw);
    const {
      content,
      images,
      afterSeq,
      beforeSeq,
      limit = 20,
      clientContext,
      currentConnectedObjectId,
    } = sendMessageDto;

    // 参数互斥校验：afterSeq 与 beforeSeq 不能同时提供
    if (afterSeq !== undefined && beforeSeq !== undefined) {
      throw new BadRequestException('afterSeq 和 beforeSeq 不能同时提供');
    }

    // 参数校验：仅获取历史消息时，afterSeq 和 beforeSeq 必须至少提供一个
    if (!content && afterSeq === undefined && beforeSeq === undefined) {
      throw new BadRequestException('获取历史消息时，afterSeq 和 beforeSeq 必须至少提供一个');
    }

    // 参数互斥校验：发送消息时不能使用 beforeSeq
    if (content !== undefined && beforeSeq !== undefined) {
      throw new BadRequestException('发送消息时不能使用 beforeSeq 参数');
    }

    // 获取最新序号（session 全局 + context 局部）
    const latestSeq = await this.messageService.getLatestSeq(sessionId);
    const latestContextSeq = await this.messageService.getLatestSeqByContext(sessionId, contextPath);

    if (!content) {
      // 仅获取历史消息
      const result = await this.messageService.getMessages(
        sessionId,
        afterSeq,
        contextPath,
        beforeSeq,
        limit,
      );
      const latestFocus = await this.messageService.getLatestFocusSnapshot(sessionId, contextPath);

      // 获取会话标题
      const session = await this.sessionService.findOne(user.id, sessionId);

      return {
        code: 0,
        data: {
          success: true,
          latestSeq: result.latestSeq,
          latestContextSeq: result.latestContextSeq,
          latestFocus,
          title: session?.title || '新会话',
          messages: result.messages,
          hasMore: result.hasMore,
        },
      };
    }

    // 发送消息：校验 afterSeq 必须提供
    if (afterSeq === undefined) {
      return {
        code: 1,
        data: {
          success: false,
          latestSeq,
          latestContextSeq,
          error: 'INVALID_PARAM',
          message: '发送消息时必须提供 afterSeq 参数',
        },
      };
    }

    // 发送消息：校验 afterSeq 不能使用特殊值 'before_head'
    if (afterSeq === 'before_head') {
      return {
        code: 1,
        data: {
          success: false,
          latestSeq,
          latestContextSeq,
          error: 'INVALID_PARAM',
          message: '发送消息时 afterSeq 不能使用特殊值 before_head',
        },
      };
    }

    // 发送消息：校验 afterSeq 必须等于当前 context 的最新 seq（context 级乐观锁）
    if (afterSeq !== latestContextSeq) {
      return {
        code: 1,
        data: {
          success: false,
          latestSeq,
          latestContextSeq,
          error: 'CONTEXT_SEQ_OUTDATED',
          message: '当前上下文消息序号落后，请先获取该上下文最新历史消息',
        },
      };
    }

    // 发送消息
    // 检查上下文是否忙碌
    if (this.sessionQueueService.isLocked(sessionId, contextPath)) {
      return {
        code: 1,
        data: {
          success: false,
          latestSeq,
          latestContextSeq,
          error: 'CONTEXT_BUSY',
          message: '上下文忙碌，请稍后重试',
        },
      };
    }

    try {
      // 获取上下文锁
      const acquired = await this.sessionQueueService.tryAcquireLock(sessionId, contextPath);

      if (!acquired) {
        return {
          code: 1,
          data: {
            success: false,
            latestSeq,
            latestContextSeq,
            error: 'CONTEXT_BUSY',
            message: '上下文忙碌，请稍后重试',
          },
        };
      }

      // 创建消息记录（对话轮次）
      const message = await this.messageService.createMessage(
        sessionId,
        content,
        contextPath,
        images,
      );

      // echo_commit CLI: trigger EchoMem full memory extraction
      if (content?.trim() === '/echo_commit') {
        const echoMemBase = (process.env.GLOBAL_MEMORY_ENGINE_ENDPOINT || 'http://localhost:18080/higo/v1/session-engine')
          .replace('/higo/v1/session-engine', '');
        const accountId = `higo_${user.id}`;

        let resultText = '';
        try {
          const res = await fetch(`${echoMemBase}/sessions/${sessionId}/echo-commit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-account-id': accountId,
              'x-user-id': user.id,
            },
            body: JSON.stringify({}),
          });
          const data = await res.json() as any;
          if (data.status === 'ok') {
            const inc = data.incremental;
            const back = data.backfill;
            const total = data.total;
            resultText = [
              '**EchoMem 记忆提取完成**',
              '',
              `| 阶段 | 新增原子 | 更新原子 | 失效原子 | 新增关系 |`,
              `|------|---------|---------|---------|---------|`,
              `| 增量提取 | ${inc.atoms_added} | ${inc.atoms_updated} | ${inc.atoms_invalidated} | ${inc.relations_added} |`,
              `| 回溯补全 | ${back.atoms_added} | ${back.atoms_updated} | ${back.atoms_invalidated} | ${back.relations_added} |`,
              `| **总计** | **${total.atoms_added}** | **${total.atoms_updated}** | **${total.atoms_invalidated}** | **${total.relations_added}** |`,
            ].join('\n');
          } else {
            resultText = `记忆提取异常：${JSON.stringify(data)}`;
          }
        } catch (err: any) {
          resultText = `记忆提取失败：${err.message || String(err)}`;
        }

        // 创建独立的 assistant 消息作为结果载体
        const assistantMessage = await this.messageService.createMessage(
          sessionId,
          '',
          contextPath,
        );

        // 在 assistant 消息上创建结果 section
        await this.messageService.createSection(sessionId, assistantMessage.seq, contextPath, {
          type: 'content',
          content: resultText,
          completed: true,
          lastChunkIndex: 0,
        });

        // 标记 assistant 消息已完成
        await this.messageService.updateMessageStopReason(sessionId, assistantMessage.seq, contextPath, 'stop');

        // 释放锁
        this.sessionQueueService.releaseLock(sessionId, contextPath);

        // 立即返回消息（从用户消息开始查，同时包含用户消息 + assistant 消息）
        const result = await this.messageService.getMessages(
          sessionId,
          afterSeq,
          contextPath,
          undefined,
          limit,
        );
        const latestFocus = await this.messageService.getLatestFocusSnapshot(sessionId, contextPath);
        const session = await this.sessionService.findOne(user.id, sessionId);

        return {
          code: 0,
          data: {
            success: true,
            latestSeq: result.latestSeq,
            latestContextSeq: result.latestContextSeq,
            latestFocus,
            title: session?.title || '新会话',
            messages: result.messages,
            hasMore: result.hasMore,
          },
        };
      }

      // 启动 AI Handler
      this.aiHandlerService.startHandler(
        sessionId,
        message.seq,
        contextPath,
        content,
        images,
        clientContext,
        currentConnectedObjectId,
      ).then(() => {
        // Handler 完成，释放锁
        this.sessionQueueService.releaseLock(sessionId, contextPath);
      }).catch(error => {
        this.logger.error(`Handler error: ${error.message}`, error.stack);
        this.sessionQueueService.releaseLock(sessionId, contextPath);
      });

      // 立即返回消息（发送后获取新消息）
      // 使用 afterSeq + 1 作为查询起点，配合 >= 可以包含新创建的消息
      const result = await this.messageService.getMessages(
        sessionId,
        afterSeq + 1,
        contextPath,
        undefined,
        limit,
      );
      const latestFocus = await this.messageService.getLatestFocusSnapshot(sessionId, contextPath);

      // 获取会话标题
      const session = await this.sessionService.findOne(user.id, sessionId);

      return {
        code: 0,
        data: {
          success: true,
          latestSeq: result.latestSeq,
          latestContextSeq: result.latestContextSeq,
          latestFocus,
          title: session?.title || '新会话',
          messages: result.messages,
          hasMore: result.hasMore,
        },
      };
    } catch (error) {
      this.logger.error(`Send message error: ${error.message}`, error.stack);
      this.sessionQueueService.releaseLock(sessionId, contextPath);
      throw error;
    }
  }

  /**
   * 获取流式补充内容（SSE）
   */
  @Sse(':sessionId/context-paths/:contextPath/streaming')
  @ApiOperation({ summary: '获取流式补充内容' })
  async getStreaming(
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Query('seq') seqRaw: string,
    @Headers('last-event-id') lastEventIdRaw: string | undefined,
    @CurrentUser() user: User,
  ): Promise<Observable<MessageEvent>> {
    if (!contextPathRaw || !seqRaw) {
      throw new BadRequestException('Missing required query parameters');
    }

    const contextPath = this.parseContextPath(contextPathRaw);

    if (lastEventIdRaw === undefined) {
      throw new BadRequestException('MISSING_LAST_EVENT_ID');
    }

    const seq = Number(seqRaw);
    const lastEventId = Number(lastEventIdRaw);

    if (!Number.isInteger(seq)) {
      throw new BadRequestException('Invalid query parameters');
    }

    if (!Number.isInteger(lastEventId) || lastEventId < -1) {
      throw new BadRequestException('INVALID_LAST_EVENT_ID');
    }

    const fromChunkIndex = lastEventId + 1;

    // 检查消息状态（seq-1 作为 afterSeq 来查询包含目标消息）
    const { messages } = await this.messageService.getMessages(sessionId, seq, contextPath, undefined, 100);
    const targetMessage = messages.find(m => m.seq === seq);

    if (!targetMessage) {
      throw new BadRequestException('Message not found');
    }

    // 检查 Handler 是否存在（消息已完成时 handler 可能已被清理）
    const handlerExists = this.aiHandlerService.hasHandler(sessionId, contextPath, seq);
    
    if (!handlerExists) {
      if (targetMessage.status !== 'completed') {
        // 消息未完成但 handler 不存在，说明处理中断。
        // 必须同时发送 done，避免前端因 EOF_BEFORE_DONE 触发重试循环。
        return from([
          {
            type: 'error',
            data: { message: '处理已中断，请刷新页面重试' },
          },
          {
            type: 'done',
            data: { stopReason: 'error' },
          },
        ]).pipe(map((event) => event as MessageEvent));
      }

      // 消息已完成且 handler 已清理，返回终止事件，避免客户端继续重试。
      return from([
        {
          type: 'done',
          data: { stopReason: targetMessage.stopReason || 'stop' },
        },
      ]).pipe(map((event) => event as MessageEvent));
    }

    // 返回 SSE 流
    const streamingGenerator = this.aiHandlerService.getStreamingContent(sessionId, contextPath, seq, fromChunkIndex);
    
    return new Observable<MessageEvent>(subscriber => {
      const heartbeatTimer = setInterval(() => {
        if (subscriber.closed) {
          return;
        }

        subscriber.next({
          type: 'heartbeat',
          data: { ts: Date.now() },
        } as MessageEvent);
      }, 20000);

      const cleanup = () => {
        clearInterval(heartbeatTimer);
      };

      this.logger.log(`[SSE] Starting stream for ${sessionId}:${contextPath}, seq=${seq}, fromChunkIndex=${fromChunkIndex}, lastEventId=${lastEventId}`);
      
      const processStream = async () => {
        try {
          let hasTitleSent = false;
          let chunkCount = 0;
          
          for await (const chunk of streamingGenerator) {
            chunkCount++;
            this.logger.log(`[SSE] Received chunk #${chunkCount}: eventType=${chunk.eventType}, data=${JSON.stringify(chunk.data)}`);
            
            // 使用 switch-case 处理所有事件类型
            switch (chunk.eventType) {
              case 'create':
              case 'append':
              case 'update':
                subscriber.next({
                  type: chunk.eventType,
                  id: String(chunk.chunkIndex),
                  data: chunk.data,
                } as MessageEvent);
                break;

              case 'title':
                subscriber.next({
                  type: 'title',
                  id: String(chunk.chunkIndex),
                  data: chunk.data,
                } as MessageEvent);
                hasTitleSent = true;  // 标记已发送
                break;

              case 'error':
                subscriber.next({
                  type: 'error',
                  id: String(chunk.chunkIndex),
                  data: chunk.data,
                } as MessageEvent);
                break;

              case 'done':
                this.logger.log(`[SSE] Received done chunk, contextPath=${contextPath}, seq=${seq}`);

                // 后备逻辑：如果还没收到过 title，从服务获取并发送
                if (contextPath === '/' && seq === 1 && !hasTitleSent) {
                  const title = await this.aiHandlerService.getGeneratedTitle(sessionId);
                  this.logger.log(`[SSE] Sending title event (from done): ${title}`);
                  if (title) {
                    subscriber.next({
                      type: 'title',
                      id: String(chunk.chunkIndex),
                      data: { title },
                    } as MessageEvent);
                    hasTitleSent = true;
                  }
                }

                // 发送 done 事件（携带 stopReason）
                this.logger.log(`[SSE] Sending done event with stopReason=${chunk.data.stopReason}`);
                subscriber.next({
                  type: 'done',
                  id: String(chunk.chunkIndex),
                  data: chunk.data,
                } as MessageEvent);
                cleanup();
                subscriber.complete();
                return;

              default:
                this.logger.warn(`[SSE] Unknown event type: ${chunk.eventType}`);
                break;
            }
            
          }
          
          // 流结束但没有收到 done chunk，发送 done 事件
          this.logger.log(`[SSE] Stream ended without done chunk, sending done event`);
          subscriber.next({
            type: 'done',
            id: String(Math.max(fromChunkIndex, 0)),
            data: { stopReason: 'error' },
          } as MessageEvent);
          cleanup();
          subscriber.complete();
        } catch (error) {
          this.logger.error(`[SSE] Stream error: ${error.message}`);
          cleanup();
          subscriber.error(error);
        }
      };
      
      processStream();

      return cleanup;
    });
  }

  /**
   * 停止流式输出
   */
  @Post(':sessionId/context-paths/:contextPath/stop-streaming')
  @ApiOperation({ summary: '停止流式输出' })
  async stopStreaming(
    @Param('sessionId') sessionId: string,
    @Param('contextPath') contextPathRaw: string,
    @Body() stopStreamingDto: StopStreamingDto,
    @CurrentUser() user: User,
  ): Promise<{ code: number; data: { success: boolean; message?: string } }> {
    const { seq } = stopStreamingDto;
    const contextPath = this.parseContextPath(contextPathRaw);

    // 检查 handler 是否存在
    if (!this.aiHandlerService.hasHandler(sessionId, contextPath, seq)) {
      return {
        code: 0,
        data: {
          success: false,
          message: 'Handler not found or already completed',
        },
      };
    }

    // 停止 handler
    const success = await this.aiHandlerService.stopHandler(sessionId, contextPath, seq);

    if (success) {
      await this.messageService.markActiveToolSectionsStoppedAsError(
        sessionId,
        seq,
        contextPath,
        'Tool execution stopped by user',
      );

      // 释放上下文锁
      this.sessionQueueService.releaseLock(sessionId, contextPath);
    }

    return {
      code: 0,
      data: {
        success,
        message: success ? '流式输出已停止' : '停止失败',
      },
    };
  }
}
