import { Injectable } from '@nestjs/common';

interface ToolCallLike {
  id?: string;
  function: {
    name: string;
    arguments: string;
  };
}

@Injectable()
export class SessionToolCallArgsService {
  analyzeToolCallArgs(toolCall: ToolCallLike, tc: any, lastSentToolargs: string): {
    fullArgs: string;
    previousArgsReady: boolean;
    incrementalArgs: string;
    currentArgsReady: boolean;
    toolCallId: string | undefined;
    tempKey: string;
  } {
    const tempKey = `index_${tc.index}`;
    const fullArgs = toolCall.function.arguments;
    const previousArgsReady = this.isValidJson(lastSentToolargs);
    const incrementalArgs = fullArgs.startsWith(lastSentToolargs)
      ? fullArgs.slice(lastSentToolargs.length)
      : (tc.function?.arguments || '');
    const currentArgsReady = this.isValidJson(fullArgs);
    const toolCallId = toolCall.id && toolCall.id.trim().length > 0
      ? toolCall.id
      : undefined;

    return {
      fullArgs,
      previousArgsReady,
      incrementalArgs,
      currentArgsReady,
      toolCallId,
      tempKey,
    };
  }

  shouldSkipAlreadyExecuted(
    executedTools: Set<string>,
    tempKey: string,
    toolCallId?: string,
  ): boolean {
    return Boolean((toolCallId && executedTools.has(toolCallId)) || executedTools.has(tempKey));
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
