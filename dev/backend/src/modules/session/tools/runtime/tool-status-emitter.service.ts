import { Injectable } from '@nestjs/common';
import { ToolStreamHubService } from './tool-stream-hub.service';
import { ToolExecutionStatus } from '..';

@Injectable()
export class ToolStatusEmitterService {
  constructor(
    private readonly toolStreamHubService: ToolStreamHubService,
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
  }
}
