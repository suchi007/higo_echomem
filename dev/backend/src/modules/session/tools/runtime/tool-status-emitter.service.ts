import { Injectable, Logger } from '@nestjs/common';
import { ToolStreamHubService } from './tool-stream-hub.service';
import { ToolExecutionStatus } from '..';
import { MessageService } from '../../message.service';

@Injectable()
export class ToolStatusEmitterService {
  private readonly logger = new Logger(ToolStatusEmitterService.name);

  constructor(
    private readonly toolStreamHubService: ToolStreamHubService,
    private readonly messageService: MessageService,
  ) {}

  emit(
    params: {
      sessionId: string;
      contextPath: string;
      seq: number;
      toolSubSeq: number;
      status: ToolExecutionStatus;
    },
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): void {
    const { sessionId, contextPath, seq, toolSubSeq, status } = params;

    if (status.status === 'completed') {
      return;
    }

    const stateMap: Record<string, 'wait' | 'running' | 'error' | 'completed'> = {
      pending: 'wait',
      running: 'running',
      completed: 'completed',
      error: 'error',
    };
    const newState = stateMap[status.status] || 'wait';

    this.toolStreamHubService.ensureStream({
      sessionId,
      contextPath,
      seq,
      subSeq: toolSubSeq,
      toolName: status.name,
    });
    this.toolStreamHubService.emitStateByKey(sessionId, contextPath, seq, toolSubSeq, newState);

    sendUpdate(toolSubSeq, {
      tool_execution_state: newState,
    });

    // Persist non-final states to avoid history reload falling back to `wait`.
    void this.messageService
      .updateSectionContent(sessionId, seq, contextPath, toolSubSeq, {
        toolExecutionState: newState,
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `[emit] Failed to persist tool state ${newState} for ${sessionId}:${contextPath}:${seq}:${toolSubSeq} -> ${message}`,
        );
      });
  }
}
