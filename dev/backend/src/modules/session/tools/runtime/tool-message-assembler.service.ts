import { Injectable } from '@nestjs/common';
import { ToolCall, ToolResult } from '..';

type ReasoningContentFeedbackMode = 'NONE' | 'EMPTY' | 'RAW';

@Injectable()
export class ToolMessageAssemblerService {
  private getReasoningContentFeedbackMode(): ReasoningContentFeedbackMode {
    const raw = String(process.env.AI_MODEL_REASONING_CONTENT_FEEDBACK || 'NONE').toUpperCase();
    if (raw === 'EMPTY' || raw === 'RAW') {
      return raw;
    }
    return 'NONE';
  }

  resolveToolResult(
    callId: string,
    toolResponses: Map<string, string>,
  ): { found: true; result: ToolResult } | { found: false; result: ToolResult } {
    const serialized = toolResponses.get(callId);
    if (serialized) {
      return {
        found: true,
        result: JSON.parse(serialized) as ToolResult,
      };
    }

    return {
      found: false,
      result: {
        success: false,
        error: 'Tool execution result not found',
        executionTime: 0,
      },
    };
  }

  appendToolResultsToMessages(
    messages: any[],
    toolCalls: ToolCall[],
    toolResults: Array<{ callId: string; result: ToolResult }>,
    assistantReasoningContent?: string,
  ): any[] {
    const newMessages = [...messages];
    const feedbackMode = this.getReasoningContentFeedbackMode();

    const assistantToolCallMessage: any = {
      role: 'assistant',
      content: null,
      tool_calls: toolCalls,
    };

    if (feedbackMode === 'EMPTY') {
      assistantToolCallMessage.reasoning_content = ' ';
    } else if (feedbackMode === 'RAW' && typeof assistantReasoningContent === 'string') {
      assistantToolCallMessage.reasoning_content = assistantReasoningContent;
    }

    newMessages.push(assistantToolCallMessage);

    for (const tc of toolCalls) {
      const callId = tc.id;
      const toolResult = toolResults.find((r) => r.callId === callId);

      if (toolResult) {
        newMessages.push({
          role: 'tool',
          tool_call_id: callId,
          content: JSON.stringify(toolResult.result.data ?? { error: toolResult.result.error }),
        });
        continue;
      }

      newMessages.push({
        role: 'tool',
        tool_call_id: callId,
        content: JSON.stringify({ error: 'Tool execution result not found' }),
      });
    }

    return newMessages;
  }
}
