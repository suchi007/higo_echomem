import { Injectable, Logger } from '@nestjs/common';
import { MessageService } from './message.service';

interface StreamFinalizerBuffer {
  chunkIndex: number;
  finishReason?: string;
  content: string;
  reasoning: string;
}

interface StreamFinalizerHandler {
  sessionId: string;
  seq: number;
  contextPath: string;
  buffer: StreamFinalizerBuffer;
  subscribers: Set<(chunk: any) => void>;
  chunkHistory: any[];
  titlePromise?: Promise<void>;
  completed: boolean;
}

@Injectable()
export class SessionStreamFinalizerService {
  private readonly logger = new Logger(SessionStreamFinalizerService.name);
  private readonly maxChunkHistorySize = 3000;

  constructor(private readonly messageService: MessageService) {}

  async finalizeSuccess(
    handler: StreamFinalizerHandler,
    writeSection: () => Promise<void>,
  ): Promise<void> {
    await writeSection();

    const finalStopReason = handler.buffer.finishReason === 'length' ? 'length' : 'stop';
    await this.messageService.updateMessageStopReason(
      handler.sessionId,
      handler.seq,
      handler.contextPath,
      finalStopReason,
    );
  }

  async finalizeAbort(
    handler: StreamFinalizerHandler,
    writeSection: () => Promise<void>,
  ): Promise<void> {
    this.logger.log(`Handler ${handler.sessionId}:${handler.contextPath}:${handler.seq} aborted as requested by user`);
    await writeSection();
    await this.messageService.updateMessageStopReason(
      handler.sessionId,
      handler.seq,
      handler.contextPath,
      'stop',
    );
  }

  async finalizeError(
    handler: StreamFinalizerHandler,
    error: Error,
    writeSection: () => Promise<void>,
  ): Promise<void> {
    this.logger.error(`[AI Stream] Error processing stream: ${error.message}`, error.stack);

    if (handler.buffer.content || handler.buffer.reasoning) {
      this.logger.log(
        `[AI Stream] Saving accumulated content before error: content=${handler.buffer.content.length} chars, reasoning=${handler.buffer.reasoning.length} chars`,
      );
      await writeSection();
    }

    let errorMessage = error.message;
    if (error.message?.includes('DataInspectionFailed') || error.message?.includes('inappropriate content')) {
      errorMessage = '消息内容可能包含敏感信息，请修改后重试';
    }

    handler.buffer.finishReason = 'error';

    await this.messageService.updateMessageStopReason(
      handler.sessionId,
      handler.seq,
      handler.contextPath,
      'error',
      errorMessage,
    );

    const errorChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'error',
      data: { error: errorMessage },
    };
    handler.subscribers.forEach((cb) => cb(errorChunk));
    handler.chunkHistory.push(errorChunk);
    if (handler.chunkHistory.length > this.maxChunkHistorySize) {
      handler.chunkHistory.splice(0, handler.chunkHistory.length - this.maxChunkHistorySize);
    }
  }

  async finalizeDone(
    handler: StreamFinalizerHandler,
    scheduleCleanup: () => void,
  ): Promise<void> {
    if (handler.titlePromise) {
      await handler.titlePromise.catch(() => {});
    }

    const doneChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'done',
      data: {
        stopReason: handler.buffer.finishReason || 'stop',
      },
    };
    handler.subscribers.forEach((cb) => cb(doneChunk));
    handler.chunkHistory.push(doneChunk);
    if (handler.chunkHistory.length > this.maxChunkHistorySize) {
      handler.chunkHistory.splice(0, handler.chunkHistory.length - this.maxChunkHistorySize);
    }

    handler.completed = true;
    setTimeout(scheduleCleanup, 5000);
  }
}
