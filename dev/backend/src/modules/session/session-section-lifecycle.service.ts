import { Injectable } from '@nestjs/common';
import { MessageService } from './message.service';

type SectionType = 'reasoning' | 'content' | 'tool';

export interface SectionLifecycleBuffer {
  reasoning: string;
  content: string;
  chunkIndex: number;
  currentSectionType: SectionType | null;
  currentSubSeq: number | null;
  pendingTools: Map<string, { subSeq: number; toolCallId: string }>;
  toolExecutionStates: Map<number, 'wait' | 'running' | 'error' | 'completed'>;
}

export interface SectionLifecycleHandler {
  sessionId: string;
  seq: number;
  contextPath: string;
  buffer: SectionLifecycleBuffer;
}

export interface SectionLifecycleLogger {
  log(message: string): void;
  warn(message: string): void;
}

type TextSectionType = 'reasoning' | 'content';

export interface TextSectionUpsertResult {
  action: 'skipped_pending_tools' | 'created' | 'appended';
  subSeq?: number;
}

export interface ToolSectionUpsertInput {
  tempKey: string;
  toolCallId?: string;
  toolName: string;
  fullArgs: string;
  currentArgsReady: boolean;
}

export interface ToolSectionUpsertResult {
  action: 'created' | 'updated';
  subSeq: number;
  pendingKey: string;
}

export interface EnsureToolSectionResult {
  subSeq: number;
  created: boolean;
}

@Injectable()
export class SessionSectionLifecycleService {
  constructor(private readonly messageService: MessageService) {}

  private async closeCurrentNonToolSection(
    handler: SectionLifecycleHandler,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): Promise<boolean> {
    if (handler.buffer.currentSectionType === 'tool') {
      return false;
    }
    return this.closeCurrentSection(handler, sendUpdate);
  }

  async closeCurrentSection(
    handler: SectionLifecycleHandler,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): Promise<boolean> {
    const { sessionId, seq, contextPath, buffer } = handler;

    if (!buffer.currentSectionType || buffer.currentSubSeq === null) {
      return false;
    }

    sendUpdate(buffer.currentSubSeq, { completed: true });
    await this.messageService.closeAllUncompletedSections(
      sessionId,
      seq,
      contextPath,
      buffer.chunkIndex,
    );

    buffer.currentSectionType = null;
    buffer.currentSubSeq = null;
    return true;
  }

  async upsertTextSection(
    handler: SectionLifecycleHandler,
    type: TextSectionType,
    chunkText: string,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
    logger: SectionLifecycleLogger,
    logScope: string,
  ): Promise<TextSectionUpsertResult> {
    const { sessionId, seq, contextPath, buffer } = handler;

    if (buffer.pendingTools.size > 0) {
      logger.log(`${logScope} Pending tools not empty (${buffer.pendingTools.size}), waiting...`);
      return { action: 'skipped_pending_tools' };
    }

    if (buffer.currentSectionType !== type) {
      await this.closeCurrentNonToolSection(handler, sendUpdate);

      const sectionPayload = {
        type,
        completed: false,
        lastChunkIndex: buffer.chunkIndex,
        ...(type === 'reasoning' ? { reasoning: chunkText } : { content: chunkText }),
      };

      const section = await this.messageService.createSection(
        sessionId,
        seq,
        contextPath,
        sectionPayload,
      );

      buffer.currentSectionType = type;
      buffer.currentSubSeq = section.subSeq;
      if (type === 'reasoning') {
        buffer.reasoning = chunkText;
      } else {
        buffer.content = chunkText;
      }

      return { action: 'created', subSeq: section.subSeq };
    }

    if (type === 'reasoning') {
      buffer.reasoning += chunkText;
    } else {
      buffer.content += chunkText;
    }

    if (buffer.currentSubSeq !== null) {
      await this.messageService.updateSectionContent(
        sessionId,
        seq,
        contextPath,
        buffer.currentSubSeq,
        {
          ...(type === 'reasoning'
            ? { reasoning: buffer.reasoning }
            : { content: buffer.content }),
          lastChunkIndex: buffer.chunkIndex,
        },
      );
    }

    return { action: 'appended', subSeq: buffer.currentSubSeq ?? undefined };
  }

  async upsertToolSection(
    handler: SectionLifecycleHandler,
    input: ToolSectionUpsertInput,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): Promise<ToolSectionUpsertResult> {
    const { sessionId, seq, contextPath, buffer } = handler;
    const { tempKey, toolCallId, toolName, fullArgs, currentArgsReady } = input;
    const hasToolCallId = !!toolCallId;

    const pendingById = toolCallId ? buffer.pendingTools.get(toolCallId) : undefined;
    const pendingByTemp = buffer.pendingTools.get(tempKey);
    const pendingTool = pendingById || pendingByTemp;

    if (!pendingTool) {
      await this.closeCurrentNonToolSection(handler, sendUpdate);

      const section = await this.messageService.createSection(sessionId, seq, contextPath, {
        type: 'tool',
        toolname: toolName,
        toolCallId,
        toolargs: fullArgs,
        argsReady: false,
        toolExecutionState: hasToolCallId ? 'wait' : undefined,
        completed: false,
        lastChunkIndex: buffer.chunkIndex,
      });

      buffer.currentSectionType = 'tool';
      buffer.currentSubSeq = section.subSeq;

      const pendingKey = toolCallId || tempKey;
      buffer.pendingTools.set(pendingKey, {
        subSeq: section.subSeq,
        toolCallId: pendingKey,
      });
      if (toolCallId) {
        buffer.toolExecutionStates.set(section.subSeq, 'wait');
      }

      return {
        action: 'created',
        subSeq: section.subSeq,
        pendingKey,
      };
    }

    buffer.currentSubSeq = pendingTool.subSeq;
    buffer.currentSectionType = 'tool';

    if (toolCallId && !pendingById && pendingByTemp) {
      buffer.pendingTools.delete(tempKey);
      buffer.pendingTools.set(toolCallId, {
        subSeq: pendingTool.subSeq,
        toolCallId,
      });
      buffer.toolExecutionStates.set(pendingTool.subSeq, 'wait');
    }

    await this.messageService.updateSectionContent(
      sessionId,
      seq,
      contextPath,
      pendingTool.subSeq,
      {
        toolargs: fullArgs,
        argsReady: currentArgsReady,
        toolCallId,
        toolExecutionState: toolCallId ? 'wait' : undefined,
        lastChunkIndex: buffer.chunkIndex,
      },
    );

    return {
      action: 'updated',
      subSeq: pendingTool.subSeq,
      pendingKey: toolCallId || tempKey,
    };
  }

  async ensureToolSectionForExecution(
    handler: SectionLifecycleHandler,
    toolCallId: string,
    toolName: string,
    toolArgs: string,
  ): Promise<EnsureToolSectionResult> {
    const { sessionId, seq, contextPath, buffer } = handler;
    const existingSubSeq = buffer.pendingTools.get(toolCallId)?.subSeq;
    if (existingSubSeq !== undefined) {
      return {
        subSeq: existingSubSeq,
        created: false,
      };
    }

    const section = await this.messageService.createSection(sessionId, seq, contextPath, {
      type: 'tool',
      toolname: toolName,
      toolCallId,
      toolargs: toolArgs,
      argsReady: true,
      toolExecutionState: 'wait',
      completed: false,
      lastChunkIndex: buffer.chunkIndex,
    });

    buffer.pendingTools.set(toolCallId, {
      subSeq: section.subSeq,
      toolCallId,
    });
    buffer.toolExecutionStates.set(section.subSeq, 'wait');

    return {
      subSeq: section.subSeq,
      created: true,
    };
  }

  async finalizeOnStreamEnd(
    handler: SectionLifecycleHandler,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
    logger: SectionLifecycleLogger,
  ): Promise<void> {
    const { sessionId, seq, contextPath, buffer } = handler;

    logger.log('[writeSection] ====== WRITE ======');
    logger.log(
      `[writeSection] currentSectionType=${buffer.currentSectionType}, pendingTools.size=${buffer.pendingTools.size}`,
    );

    await this.closeCurrentSection(handler, sendUpdate);

    // 处理未完成的 tool（异常情况）
    if (buffer.pendingTools.size > 0) {
      logger.warn(
        `[writeSection] ${buffer.pendingTools.size} pending tools not completed, forcing close`,
      );

      for (const [, pendingTool] of buffer.pendingTools) {
        await this.messageService.markSectionError(
          sessionId,
          seq,
          contextPath,
          pendingTool.subSeq,
          'Tool call interrupted - stream ended before completion',
          buffer.chunkIndex,
          true,
        );
        sendUpdate(pendingTool.subSeq, {
          tool_execution_state: 'error',
          error: 'Tool call interrupted - stream ended before completion',
          completed: true,
        });
        logger.log(
          `[writeSection] Marked tool section subSeq=${pendingTool.subSeq} as error`,
        );
      }
      buffer.pendingTools.clear();
    }

    logger.log('[writeSection] ====== DONE ======');
  }
}
