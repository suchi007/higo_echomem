import { Injectable } from '@nestjs/common';
import { ToolCall, ToolResult } from '..';

interface ToolExecutionBuffer {
  toolResponses: Map<string, string>;
  executedTools: Set<string>;
}

interface ToolExecutionHandler {
  stopped: boolean;
  buffer: ToolExecutionBuffer;
}

interface ToolExecutionLogger {
  log(message: string): void;
  warn(message: string): void;
}

@Injectable()
export class ToolExecutionCoordinatorService {
  async executeTools(
    handler: ToolExecutionHandler,
    toolCalls: ToolCall[],
    deps: {
      logger: ToolExecutionLogger;
      ensureToolSection: (tool: ToolCall, callId: string) => Promise<{ subSeq: number; created: boolean }>;
      onToolSectionCreated: (tool: ToolCall, subSeq: number) => void;
      executeTool: (tool: ToolCall, callId: string) => Promise<void>;
      resolveToolResult: (
        callId: string,
        toolResponses: Map<string, string>,
      ) => { found: true; result: ToolResult } | { found: false; result: ToolResult };
    },
  ): Promise<Array<{ callId: string; result: ToolResult }>> {
    const results: Array<{ callId: string; result: ToolResult }> = [];

    deps.logger.log(`[executeTools] Called with ${toolCalls.length} tool calls`);
    deps.logger.log(`[executeTools] buffer.toolResponses size: ${handler.buffer.toolResponses.size}`);
    deps.logger.log(`[executeTools] buffer.executedTools size: ${handler.buffer.executedTools.size}`);

    for (const tc of toolCalls) {
      if (handler.stopped) {
        deps.logger.log('[executeTools] Handler stopped by user, breaking tool execution loop');
        break;
      }

      const callId = tc.id;
      if (!callId || callId.trim().length === 0) {
        deps.logger.warn(`[executeTools] Tool ${tc.function.name} missing tool_call_id, skipping`);
        continue;
      }

      deps.logger.log(`[executeTools] Processing tool ${tc.function.name} (toolCallId=${callId})`);

      if (!handler.buffer.executedTools.has(callId)) {
        deps.logger.log(`[executeTools] Tool ${tc.function.name} (${callId}) not executed yet, executing now`);

        const ensuredSection = await deps.ensureToolSection(tc, callId);
        if (ensuredSection.created) {
          deps.onToolSectionCreated(tc, ensuredSection.subSeq);
          deps.logger.log(
            `[executeTools] Created tool section subSeq=${ensuredSection.subSeq} for ${tc.function.name}`,
          );
        }

        await deps.executeTool(tc, callId);
      }

      const resolved = deps.resolveToolResult(callId, handler.buffer.toolResponses);
      if (resolved.found) {
        results.push({ callId, result: resolved.result });
        deps.logger.log(`[executeTools] Found result for toolCallId=${callId}`);
      } else {
        deps.logger.warn(`[executeTools] No result found for toolCallId=${callId}, adding error response`);
        results.push({ callId, result: resolved.result });
      }
    }

    deps.logger.log(`[executeTools] Returning ${results.length} tool results (expected ${toolCalls.length})`);
    return results;
  }
}
