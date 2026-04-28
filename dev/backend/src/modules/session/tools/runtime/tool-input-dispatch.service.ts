import { Injectable, Logger } from '@nestjs/common';
import { ToolPolicyService } from './tool-policy.service';
import { ToolStreamHubService } from './tool-stream-hub.service';

export interface ToolInputController {
  callId: string;
  subSeq: number;
  sendDynamicInput: (data: any) => void | Promise<void>;
}

@Injectable()
export class ToolInputDispatchService {
  private readonly logger = new Logger(ToolInputDispatchService.name);

  constructor(
    private readonly toolPolicyService: ToolPolicyService,
    private readonly toolStreamHubService: ToolStreamHubService,
  ) {}

  async dispatch(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    subSeq: number;
    toolName: string;
    input: unknown;
    controller: ToolInputController;
  }): Promise<void> {
    const { sessionId, contextPath, seq, subSeq, toolName, input, controller } = params;

    const resolved = this.toolPolicyService.resolveToolInput(toolName, input);
    this.logger.log(
      `[dispatch] Sending input to tool ${toolName} (callId=${controller.callId}, subSeq=${subSeq})`,
    );

    await controller.sendDynamicInput(resolved.payload);

    if (!resolved.resize) {
      return;
    }

    this.toolStreamHubService.resizeStream(
      sessionId,
      contextPath,
      seq,
      subSeq,
      resolved.resize.cols,
      resolved.resize.rows,
    );

    this.toolStreamHubService.emitControlResize(
      sessionId,
      contextPath,
      seq,
      subSeq,
      resolved.resize.cols,
      resolved.resize.rows,
    );
  }
}
