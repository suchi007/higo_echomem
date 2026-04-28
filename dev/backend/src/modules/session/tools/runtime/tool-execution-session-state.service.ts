import { Injectable } from '@nestjs/common';

export interface ToolControllerBinding {
  sendDynamicInput: (data: any) => void | Promise<void>;
  abort: () => void;
}

export interface ToolExecutionSessionController {
  callId: string;
  subSeq: number;
  sendDynamicInput: (data: any) => void | Promise<void>;
  abort: () => void;
}

export interface ToolExecutionSessionBuffer {
  executedTools: Set<string>;
  pendingTools: Map<string, { subSeq: number; toolCallId: string }>;
  currentSectionType: 'reasoning' | 'content' | 'tool' | null;
  currentSubSeq: number | null;
}

@Injectable()
export class ToolExecutionSessionStateService {
  beginExecution(
    params: {
      stopped: boolean;
      toolCallId: string;
      buffer: ToolExecutionSessionBuffer;
    },
  ): { proceed: true; toolSubSeq: number } | { proceed: false; reason: 'already-executed' | 'stopped' | 'missing-section' } {
    const { stopped, toolCallId, buffer } = params;

    if (buffer.executedTools.has(toolCallId)) {
      return { proceed: false, reason: 'already-executed' };
    }
    if (stopped) {
      return { proceed: false, reason: 'stopped' };
    }

    buffer.executedTools.add(toolCallId);

    const pendingTool = buffer.pendingTools.get(toolCallId);
    const toolSubSeq = pendingTool?.subSeq;
    if (toolSubSeq === null || toolSubSeq === undefined) {
      return { proceed: false, reason: 'missing-section' };
    }

    buffer.pendingTools.delete(toolCallId);
    return { proceed: true, toolSubSeq };
  }

  bindController(
    params: {
      toolCallId: string;
      toolSubSeq: number;
      controller?: ToolControllerBinding;
    },
  ): ToolExecutionSessionController | undefined {
    const { toolCallId, toolSubSeq, controller } = params;
    if (!controller) {
      return undefined;
    }

    return {
      callId: toolCallId,
      subSeq: toolSubSeq,
      sendDynamicInput: controller.sendDynamicInput.bind(controller),
      abort: controller.abort.bind(controller),
    };
  }

  finalizeExecution(
    params: {
      buffer: ToolExecutionSessionBuffer;
      toolCallId: string;
      currentToolController?: ToolExecutionSessionController;
    },
  ): { currentToolController?: ToolExecutionSessionController } {
    const { buffer, toolCallId, currentToolController } = params;

    buffer.currentSectionType = null;
    buffer.currentSubSeq = null;

    if (currentToolController?.callId === toolCallId) {
      return { currentToolController: undefined };
    }

    return { currentToolController };
  }
}
