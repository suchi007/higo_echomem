import { Injectable, Logger } from '@nestjs/common';
import { ToolCall } from '../../tools';
import { SessionTurnChunkDispatcherService } from './session-turn-chunk-dispatcher.service';
import { SessionTurnToolCallService } from './session-turn-tool-call.service';

interface StreamRunnerBuffer {
  chunkIndex: number;
  currentSectionType: 'reasoning' | 'content' | 'tool' | null;
  pendingTools: Map<string, { subSeq: number; toolCallId: string }>;
}

interface StreamRunnerHandler {
  stopped: boolean;
  buffer: StreamRunnerBuffer;
}

@Injectable()
export class SessionTurnStreamRunnerService {
  constructor(
    private readonly sessionTurnToolCallService: SessionTurnToolCallService,
    private readonly sessionTurnChunkDispatcherService: SessionTurnChunkDispatcherService,
  ) {}

  async run(options: {
    stream: any;
    handler: StreamRunnerHandler;
    currentToolCalls: Map<string, ToolCall>;
    logger: Logger;
    handleReasoning: (handler: any, reasoningContent: string) => Promise<void>;
    handleToolCall: (handler: any, tc: any, currentToolCalls: Map<string, ToolCall>) => Promise<void>;
    handleContent: (handler: any, content: string) => Promise<void>;
  }): Promise<string | undefined> {
    const {
      stream,
      handler,
      currentToolCalls,
      logger,
      handleReasoning,
      handleToolCall,
      handleContent,
    } = options;

    let finishReason: string | undefined;

    try {
      for await (const chunk of stream) {
        if (handler.stopped) {
          logger.log('[AI Stream] Handler stopped by user, breaking stream');
          break;
        }

        const delta = chunk.choices?.[0]?.delta;
        const chunkFinishReason = chunk.choices?.[0]?.finish_reason;

        if (chunkFinishReason) {
          finishReason = chunkFinishReason;
          logger.log(`[AI Stream] Received finish_reason: ${finishReason}`);
        }

        logger.debug(`[AI Stream] Raw chunk #${handler.buffer.chunkIndex + 1}: ${JSON.stringify(chunk)}`);

        if (!delta) {
          logger.debug('[AI Stream] Chunk has no delta, skipping');
          continue;
        }

        const deltaAny = delta as any;
        const hasReasoning = !!deltaAny.reasoning_content;
        const hasToolCalls = !!delta.tool_calls && delta.tool_calls.length > 0;
        const hasContent = !!delta.content;

        logger.log(`[AI Stream] Chunk #${handler.buffer.chunkIndex + 1}:`);
        logger.log(`  hasReasoning=${hasReasoning}, hasToolCalls=${hasToolCalls}, hasContent=${hasContent}`);
        logger.log(`  currentSectionType=${handler.buffer.currentSectionType}, pendingTools.size=${handler.buffer.pendingTools.size}`);

        this.sessionTurnToolCallService.accumulateCurrentToolCalls(delta.tool_calls, currentToolCalls);

        handler.buffer.chunkIndex++;

        await this.sessionTurnChunkDispatcherService.dispatchChunk(
          delta,
          deltaAny,
          hasReasoning,
          hasToolCalls,
          hasContent,
          handler,
          currentToolCalls,
          handleReasoning,
          handleToolCall,
          handleContent,
          logger,
        );
      }
    } catch (streamError) {
      const normalizedStreamError = streamError instanceof Error ? streamError : new Error(String(streamError));
      logger.error(`[AI Stream] Stream error: ${normalizedStreamError.message}`);

      if (handler.stopped) {
        logger.log('[AI Stream] Stream aborted by user stop');
      } else {
        throw normalizedStreamError;
      }
    }

    return finishReason;
  }
}
