import { Injectable, Logger } from '@nestjs/common';
import { MessageService } from '../../message.service';
import { ToolCall } from '../../tools';

interface TurnToolBuffer {
  chunkIndex: number;
  finishReason?: string;
  executedTools: Set<string>;
  toolCalls: Map<string, { id: string; name: string; arguments: string }>;
  pendingTools: Map<string, { subSeq: number; toolCallId: string }>;
}

interface TurnToolHandlerContext {
  sessionId: string;
  seq: number;
  contextPath: string;
  buffer: TurnToolBuffer;
}

@Injectable()
export class SessionTurnToolCallService {
  constructor(private readonly messageService: MessageService) {}

  private mergeToolName(previousName: string, incomingName: string): string {
    if (!incomingName) {
      return previousName;
    }
    if (!previousName) {
      return incomingName;
    }

    // Handle both provider styles:
    // 1) snapshot style: incoming contains full name each time
    // 2) delta style: incoming is incremental suffix chunks
    if (incomingName.startsWith(previousName)) {
      return incomingName;
    }
    if (previousName.startsWith(incomingName)) {
      return previousName;
    }

    return `${previousName}${incomingName}`;
  }

  accumulateCurrentToolCalls(deltaToolCalls: any[] | undefined, currentToolCalls: Map<string, ToolCall>): void {
    if (!deltaToolCalls) {
      return;
    }

    for (const tc of deltaToolCalls) {
      const tempKey = `index_${tc.index}`;
      if (!currentToolCalls.has(tempKey)) {
        currentToolCalls.set(tempKey, {
          id: tc.id || '',
          type: 'function',
          // Keep name empty initially; always fill through sanitized merge logic below.
          function: { name: '', arguments: '' },
        });
      }

      const existing = currentToolCalls.get(tempKey)!;
      const rawIncomingName = typeof tc.function?.name === 'string' ? tc.function.name : '';
      let incomingNameChunk = rawIncomingName;
      let contaminatedArgsPrefix = '';

      // Some providers may leak the leading JSON arg chunk into function.name.
      // Split at the first "{" and route the remainder back into arguments.
      const braceIndex = rawIncomingName.indexOf('{');
      if (braceIndex >= 0) {
        incomingNameChunk = rawIncomingName.slice(0, braceIndex);
        contaminatedArgsPrefix = rawIncomingName.slice(braceIndex);
      }

      if (incomingNameChunk) {
        existing.function.name = this.mergeToolName(existing.function.name, incomingNameChunk);
      }

      const incomingArgsChunk = typeof tc.function?.arguments === 'string' ? tc.function.arguments : '';
      const mergedArgsChunk = `${contaminatedArgsPrefix}${incomingArgsChunk}`;
      if (mergedArgsChunk) {
        existing.function.arguments += mergedArgsChunk;
      }

      if (tc.id) {
        existing.id = tc.id;
      }
    }
  }

  async resolveToolCallsAfterStream(
    handler: TurnToolHandlerContext,
    currentToolCalls: Map<string, ToolCall>,
    logger: Logger,
    sendCreateEvent: (subSeq: number, data: any) => void,
    sendUpdateEvent: (subSeq: number, data: any) => void,
  ): Promise<{ hasAnyToolCalls: boolean; toolCallsToExecute: ToolCall[] }> {
    const { buffer, sessionId, seq, contextPath } = handler;
    const toolCallsToExecute: ToolCall[] = [];
    let hasAnyToolCalls = false;

    for (const [, tc] of currentToolCalls) {
      const hasId = tc.id && tc.id.trim().length > 0;
      const hasName = tc.function.name && tc.function.name.trim().length > 0;
      const argsStr = tc.function.arguments;
      const argsReady = this.isValidJson(argsStr);
      const hasCompleteArgs = argsStr.trim().endsWith('}') && argsReady;

      if (hasId && hasName && hasCompleteArgs) {
        hasAnyToolCalls = true;

        if (!buffer.executedTools.has(tc.id)) {
          toolCallsToExecute.push(tc);
          buffer.toolCalls.set(tc.id, {
            id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          });
          logger.log(`[AI Stream] Tool call completed: ${tc.function.name} with args ${argsStr.substring(0, 50)}...`);
        } else {
          logger.debug(`[AI Stream] Tool ${tc.function.name} (id=${tc.id}) already executed in stream, will not re-execute`);
        }
        continue;
      }

      if (hasName && !hasCompleteArgs) {
        const errorMsg = `Tool call ${tc.function.name} args incomplete: ${argsStr}`;
        logger.debug(`[AI Stream] ${errorMsg}`);
        buffer.finishReason = 'length';

        const lookupKey = hasId ? tc.id : `temp_${tc.function.name}`;
        const pendingTool = buffer.pendingTools.get(lookupKey);

        if (!pendingTool) {
          const section = await this.messageService.createSection(sessionId, seq, contextPath, {
            type: 'tool',
            toolname: tc.function.name,
            toolCallId: hasId ? tc.id : undefined,
            toolargs: argsStr,
            argsReady,
            toolExecutionState: 'error',
            error: errorMsg,
            completed: true,
            lastChunkIndex: buffer.chunkIndex,
          });

          logger.log(`[AI Stream] Created error tool section subSeq=${section.subSeq} for incomplete tool call`);
          sendCreateEvent(section.subSeq, {
            toolname: tc.function.name,
            toolargs: argsStr,
            argsReady,
            tool_execution_state: 'error',
            error: errorMsg,
            completed: true,
          });
        } else {
          await this.messageService.updateSectionContent(sessionId, seq, contextPath, pendingTool.subSeq, {
            toolargs: argsStr,
            argsReady,
            toolExecutionState: 'error',
            error: errorMsg,
            completed: true,
            lastChunkIndex: buffer.chunkIndex,
          });

          logger.log(`[AI Stream] Updated tool section subSeq=${pendingTool.subSeq} with error state for incomplete args`);
          sendUpdateEvent(pendingTool.subSeq, {
            toolargs: argsStr,
            argsReady,
            tool_execution_state: 'error',
            error: errorMsg,
            completed: true,
          });
        }
      }
    }

    return { hasAnyToolCalls, toolCallsToExecute };
  }

  finalizeToolCallTurnResult(
    hasAnyToolCalls: boolean,
    currentToolCalls: Map<string, ToolCall>,
    toolCallsToExecute: ToolCall[],
    logger: Logger,
  ): { shouldReturnToolCalls: boolean; toolCalls: ToolCall[] } {
    if (!hasAnyToolCalls) {
      return { shouldReturnToolCalls: false, toolCalls: [] };
    }

    logger.log(`[AI Stream] ====== END processSingleTurn with tool_calls ======`);
    logger.log(`  - Total tool calls in AI response: ${currentToolCalls.size}`);
    logger.log(`  - Tool calls to execute: ${toolCallsToExecute.length}`);
    logger.log(`  - Already executed in stream: ${currentToolCalls.size - toolCallsToExecute.length}`);

    const completeToolCalls = toolCallsToExecute.filter((tc) => {
      const argsStr = tc.function.arguments;
      const hasId = tc.id && tc.id.trim().length > 0;
      return hasId && argsStr.trim().endsWith('}') && this.isValidJson(argsStr);
    });

    const skippedCount = toolCallsToExecute.length - completeToolCalls.length;
    if (skippedCount > 0) {
      logger.warn(`[AI Stream] Skipped ${skippedCount} tool calls without valid tool_call_id`);
    }

    if (completeToolCalls.length === 0) {
      logger.log(`[AI Stream] All tool calls already executed or no valid tool calls, returning tool_calls with empty array`);
      return { shouldReturnToolCalls: true, toolCalls: [] };
    }

    return { shouldReturnToolCalls: true, toolCalls: completeToolCalls };
  }

  private isValidJson(str: string): boolean {
    try {
      JSON.parse(str);
      return true;
    } catch {
      return false;
    }
  }
}
