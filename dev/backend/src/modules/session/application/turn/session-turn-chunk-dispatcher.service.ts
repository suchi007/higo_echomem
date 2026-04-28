import { Injectable, Logger } from '@nestjs/common';
import { ToolCall } from '../../tools';

@Injectable()
export class SessionTurnChunkDispatcherService {
  async dispatchChunk(
    delta: any,
    deltaAny: any,
    hasReasoning: boolean,
    hasToolCalls: boolean,
    hasContent: boolean,
    handler: any,
    currentToolCalls: Map<string, ToolCall>,
    handleReasoning: (handler: any, reasoningContent: string) => Promise<void>,
    handleToolCall: (handler: any, tc: any, currentToolCalls: Map<string, ToolCall>) => Promise<void>,
    handleContent: (handler: any, content: string) => Promise<void>,
    logger: Logger,
  ): Promise<void> {
    if (hasReasoning) {
      try {
        await handleReasoning(handler, deltaAny.reasoning_content);
      } catch (error) {
        logger.error(`[AI Stream] Error handling reasoning: ${this.toErrorMessage(error)}`);
      }
    }

    if (hasToolCalls) {
      const sortedToolCalls = [...delta.tool_calls].sort((a, b) => a.index - b.index);
      for (const tc of sortedToolCalls) {
        try {
          await handleToolCall(handler, tc, currentToolCalls);
        } catch (error) {
          logger.error(`[AI Stream] Error handling toolcall: ${this.toErrorMessage(error)}`);
        }
      }
    }

    if (hasContent) {
      try {
        await handleContent(handler, delta.content);
      } catch (error) {
        logger.error(`[AI Stream] Error handling content: ${this.toErrorMessage(error)}`);
      }
    }
  }

  private toErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
