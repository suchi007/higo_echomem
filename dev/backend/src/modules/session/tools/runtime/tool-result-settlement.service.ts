import { Injectable } from '@nestjs/common';
import { MessageService } from '../../message.service';
import { ToolStreamHubService } from './tool-stream-hub.service';
import { ToolResponseFormatterService } from './tool-response-formatter.service';
import { ToolResult } from '..';

export interface ToolResultSettlementInput {
  sessionId: string;
  contextPath: string;
  seq: number;
  subSeq: number;
  toolName: string;
  toolCallId: string;
  result: ToolResult;
  lastChunkIndex: number;
  shouldEmitGenericSnapshot: boolean;
}

@Injectable()
export class ToolResultSettlementService {
  constructor(
    private readonly messageService: MessageService,
    private readonly toolStreamHubService: ToolStreamHubService,
    private readonly toolResponseFormatterService: ToolResponseFormatterService,
  ) {}

  async settle(
    input: ToolResultSettlementInput,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): Promise<{ serialized: string; newState: 'completed' | 'error' }> {
    const {
      sessionId,
      contextPath,
      seq,
      subSeq,
      toolName,
      toolCallId,
      result,
      lastChunkIndex,
      shouldEmitGenericSnapshot,
    } = input;

    const newState: 'completed' | 'error' = result.success ? 'completed' : 'error';
    const finalOutput = await this.toolStreamHubService.getFinalOutput(
      sessionId,
      contextPath,
      seq,
      subSeq,
    );

    const finalRsp = this.toolResponseFormatterService.buildFinalToolResponse(
      toolName,
      result,
      finalOutput,
    );
    const serialized = JSON.stringify({
      success: result.success,
      data: finalRsp,
      error: result.error,
      executionTime: result.executionTime,
    });
    const toolErrorMessage = result.success
      ? undefined
      : (result.error || 'Tool execution failed');

    sendUpdate(subSeq, {
      completed: true,
      toolrsp: JSON.stringify(finalRsp),
      tool_execution_state: newState,
      error: toolErrorMessage,
    });

    this.toolStreamHubService.completeStream(
      sessionId,
      contextPath,
      seq,
      subSeq,
      result.success,
      result.success ? undefined : result.error,
    );

    if (shouldEmitGenericSnapshot) {
      this.toolStreamHubService.publishViewSnapshot(
        sessionId,
        contextPath,
        seq,
        subSeq,
        {
          version: 1,
          mime: 'application/json',
          content: this.buildToolResultViewSnapshotContent(toolName, finalRsp, result.success),
          meta: {
            stage: 'tool_result',
            tool_call_id: toolCallId,
            success: result.success,
          },
        },
      );
    }

    const latestViewSnapshot = this.toolStreamHubService.getLatestViewSnapshot(
      sessionId,
      contextPath,
      seq,
      subSeq,
    );

    await this.messageService.updateSectionContent(sessionId, seq, contextPath, subSeq, {
      toolrsp: JSON.stringify(finalRsp),
      toolExecutionState: newState,
      error: toolErrorMessage,
      viewState: latestViewSnapshot ? JSON.stringify(latestViewSnapshot.snapshot) : undefined,
      viewStateEventId: latestViewSnapshot?.eventIndex,
      completed: true,
      lastChunkIndex,
    });

    return { serialized, newState };
  }

  private buildToolResultViewSnapshotContent(
    toolName: string,
    finalRsp: Record<string, unknown>,
    success: boolean,
  ): string {
    const sanitizedResult = toolName === 'ssh_execute'
      ? (() => {
          const {
            command: _command,
            executed_command: _executedCommand,
            executedCommand: _executedCommandCamel,
            commandLine: _commandLine,
            ...rest
          } = finalRsp;
          return rest;
        })()
      : finalRsp;

    return JSON.stringify(
      {
        tool: toolName,
        stage: 'tool_result',
        success,
        result: sanitizedResult,
      },
      null,
      2,
    );
  }
}
