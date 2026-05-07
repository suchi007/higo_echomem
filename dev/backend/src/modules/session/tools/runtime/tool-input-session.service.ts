import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MessageService } from '../../message.service';

export interface ActiveToolController {
  callId: string;
  subSeq: number;
  sendDynamicInput: (data: any) => void | Promise<void>;
  abort: () => void;
}

export interface ToolInputHandlerLike {
  activeToolControllers?: Map<number, ActiveToolController>;
  currentToolController?: ActiveToolController;
}

@Injectable()
export class ToolInputSessionService {
  constructor(private readonly messageService: MessageService) {}

  async resolveActiveInputTarget(params: {
    handler: ToolInputHandlerLike;
    sessionId: string;
    contextPath: string;
    seq: number;
    subSeq: number;
  }): Promise<{ controller: ActiveToolController; toolName: string }> {
    const { handler, sessionId, contextPath, seq, subSeq } = params;

    const controller = handler.activeToolControllers?.get(subSeq) || handler.currentToolController;
    if (!controller) {
      throw new ConflictException('TOOL_INPUT_UNSUPPORTED');
    }

    if (controller.subSeq !== subSeq) {
      throw new ConflictException('TOOL_INPUT_UNSUPPORTED');
    }

    const sections = await this.messageService.getSections(sessionId, seq, contextPath);
    const toolSection = sections.find((section) => section.subSeq === subSeq);
    if (!toolSection || toolSection.type !== 'tool') {
      throw new NotFoundException('TOOL_INPUT_HANDLER_NOT_FOUND');
    }

    return {
      controller,
      toolName: toolSection.toolname || '',
    };
  }
}
