import { BadRequestException, Injectable } from '@nestjs/common';
import { ToolDefinition } from '../tool.types';

export interface ToolInputResolution {
  payload: unknown;
  resize?: {
    cols: number;
    rows: number;
  };
}

@Injectable()
export class ToolPolicyService {
  private readonly noGenericSnapshotTools = new Set(['ssh_execute', 'sub_agent']);
  private readonly memoryToolsDisabledInCustomEngine = new Set([
    'memory_summarize_to_section',
    'memory_query_section',
  ]);
  private readonly memoryEngineOnlyTools = new Set(['memory_query_via_engine']);

  private readonly inputResolvers: Record<string, (input: unknown) => ToolInputResolution> = {
    ssh_execute: (input: unknown) => {
      if (typeof input === 'string') {
        return { payload: input };
      }

      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new BadRequestException('TOOL_INPUT_INVALID_PRIMITIVE');
      }

      const primitive = input as { op?: unknown; cols?: unknown; rows?: unknown };
      if (primitive.op !== 'resize') {
        throw new BadRequestException('TOOL_INPUT_INVALID_PRIMITIVE');
      }

      const cols = Number(primitive.cols);
      const rows = Number(primitive.rows);
      if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) {
        throw new BadRequestException('TOOL_INPUT_INVALID_RESIZE');
      }

      return {
        payload: { op: 'resize', cols, rows },
        resize: { cols, rows },
      };
    },
    ssh_upload_request: (input: unknown) => {
      let parsedInput: unknown;
      try {
        parsedInput = typeof input === 'string' ? JSON.parse(input) : input;
      } catch {
        throw new BadRequestException('TOOL_INPUT_INVALID_PRIMITIVE');
      }

      if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) {
        throw new BadRequestException('TOOL_INPUT_INVALID_PRIMITIVE');
      }

      return { payload: parsedInput };
    },
  };

  shouldEmitGenericToolViewSnapshot(toolName: string): boolean {
    return !this.noGenericSnapshotTools.has(toolName);
  }

  resolveToolInput(toolName: string, input: unknown): ToolInputResolution {
    const resolver = this.inputResolvers[toolName];
    if (!resolver) {
      throw new BadRequestException('TOOL_INPUT_UNSUPPORTED');
    }
    return resolver(input);
  }

  buildContextPathConstraintLine(normalizedContextPath: string): string | undefined {
    if (normalizedContextPath === '/') {
      return undefined;
    }

    return '如果需要调用 sub_agent，目标 context_path 必须是当前路径的子路径（可多层），不能使用同级或上级路径。';
  }

  buildContextBudgetActionHint(usageRatio: number): string {
    if (usageRatio >= 0.85) {
      return '当前预算接近上限；请优先考虑触发 memory_summarize_to_section 以压缩历史。';
    }

    return '若后续推理使预算上升，请及时使用 memory_summarize_to_section / memory_query_section 控制上下文长度。';
  }

  resolveToolsForSession(
    tools: ToolDefinition[],
    options: { customMemoryEngineEnabled: boolean },
  ): ToolDefinition[] {
    if (options.customMemoryEngineEnabled) {
      return tools.filter((tool) => !this.memoryToolsDisabledInCustomEngine.has(tool.function.name));
    }

    return tools.filter((tool) => !this.memoryEngineOnlyTools.has(tool.function.name));
  }
}
