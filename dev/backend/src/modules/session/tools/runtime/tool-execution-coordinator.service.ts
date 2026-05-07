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
  private readonly defaultExecutionKeyPrefix = 'tool';
  private readonly parallelMode = (process.env.TOOL_PARALLEL_MODE || 'conflict-aware').toLowerCase();

  private normalizeExecutionKeys(keys: string[] | undefined, fallbackToolName: string): string[] {
    const normalized = (keys || [])
      .map((key) => key.trim())
      .filter((key) => key.length > 0);

    if (normalized.length > 0) {
      return Array.from(new Set(normalized));
    }

    return [`${this.defaultExecutionKeyPrefix}:${fallbackToolName}`];
  }

  private buildBatches<T extends { executionKeys: string[] }>(items: T[]): T[][] {
    const batches: Array<{ items: T[]; keySet: Set<string> }> = [];

    for (const item of items) {
      let assigned = false;
      for (const batch of batches) {
        const hasConflict = item.executionKeys.some((key) => batch.keySet.has(key));
        if (hasConflict) {
          continue;
        }

        batch.items.push(item);
        item.executionKeys.forEach((key) => batch.keySet.add(key));
        assigned = true;
        break;
      }

      if (!assigned) {
        batches.push({
          items: [item],
          keySet: new Set(item.executionKeys),
        });
      }
    }

    return batches.map((batch) => batch.items);
  }

  async executeTools(
    handler: ToolExecutionHandler,
    toolCalls: ToolCall[],
    deps: {
      logger: ToolExecutionLogger;
      ensureToolSection: (tool: ToolCall, callId: string) => Promise<{ subSeq: number; created: boolean }>;
      onToolSectionCreated: (tool: ToolCall, subSeq: number) => void;
      executeTool: (tool: ToolCall, callId: string) => Promise<void>;
      getExecutionKeys?: (tool: ToolCall, callId: string) => string[];
      resolveToolResult: (
        callId: string,
        toolResponses: Map<string, string>,
      ) => { found: true; result: ToolResult } | { found: false; result: ToolResult };
    },
  ): Promise<Array<{ callId: string; result: ToolResult }>> {
    const results: Array<{ callId: string; result: ToolResult }> = [];
    const prepared: Array<{ tool: ToolCall; callId: string; needsExecute: boolean }> = [];

    deps.logger.log(`[executeTools] Called with ${toolCalls.length} tool calls`);
    deps.logger.log(`[executeTools] buffer.toolResponses size: ${handler.buffer.toolResponses.size}`);
    deps.logger.log(`[executeTools] buffer.executedTools size: ${handler.buffer.executedTools.size}`);

    for (const tc of toolCalls) {
      if (handler.stopped) {
        deps.logger.log('[executeTools] Handler stopped by user, breaking tool preparation loop');
        break;
      }

      const callId = tc.id;
      if (!callId || callId.trim().length === 0) {
        deps.logger.warn(`[executeTools] Tool ${tc.function.name} missing tool_call_id, skipping`);
        continue;
      }

      deps.logger.log(`[executeTools] Processing tool ${tc.function.name} (toolCallId=${callId})`);

      let needsExecute = false;
      if (!handler.buffer.executedTools.has(callId)) {
        deps.logger.log(`[executeTools] Tool ${tc.function.name} (${callId}) not executed yet, executing now`);

        const ensuredSection = await deps.ensureToolSection(tc, callId);
        if (ensuredSection.created) {
          deps.onToolSectionCreated(tc, ensuredSection.subSeq);
          deps.logger.log(
            `[executeTools] Created tool section subSeq=${ensuredSection.subSeq} for ${tc.function.name}`,
          );
        }
        needsExecute = true;
      }

      prepared.push({ tool: tc, callId, needsExecute });
    }

    const executable = prepared
      .filter((item) => item.needsExecute)
      .map((item) => ({
        ...item,
        executionKeys: this.normalizeExecutionKeys(
          deps.getExecutionKeys?.(item.tool, item.callId),
          item.tool.function.name,
        ),
      }));

    if (this.parallelMode === 'legacy') {
      deps.logger.log('[executeTools] Running in legacy mode (serial execution)');
      for (const item of executable) {
        await deps.executeTool(item.tool, item.callId);
      }

      for (const item of prepared) {
        const { callId } = item;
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

    const batches = this.buildBatches(executable);
    deps.logger.log(
      `[executeTools] Built ${batches.length} execution batches for ${executable.length} tool calls`,
    );

    for (let index = 0; index < batches.length; index += 1) {
      const batch = batches[index];
      deps.logger.log(
        `[executeTools] Running batch ${index + 1}/${batches.length} (${batch.length} tools): ${batch
          .map((x) => `${x.tool.function.name}[${x.executionKeys.join('|')}]`)
          .join(', ')}`,
      );

      const settled = await Promise.allSettled(
        batch.map(async (item) => {
          await deps.executeTool(item.tool, item.callId);
        }),
      );

      settled.forEach((result, settledIndex) => {
        if (result.status === 'rejected') {
          const failed = batch[settledIndex];
          deps.logger.warn(
            `[executeTools] Tool execution promise rejected: ${failed.tool.function.name} (${failed.callId}) -> ${String(result.reason)}`,
          );
        }
      });
    }

    for (const item of prepared) {
      const { callId } = item;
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
