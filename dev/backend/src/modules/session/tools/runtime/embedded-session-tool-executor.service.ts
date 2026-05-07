import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmbeddedSessionToolCallResult } from '../../entities/embedded-session-tool-call-result.entity';
import type { ToolExecutor } from '../tool.types';

@Injectable()
export class EmbeddedSessionToolExecutorService {
  private readonly timeoutMs = 120_000;
  private readonly pollIntervalMs = 300;

  constructor(
    @InjectRepository(EmbeddedSessionToolCallResult)
    private readonly embeddedResultRepository: Repository<EmbeddedSessionToolCallResult>,
  ) {}

  createExecutor(toolName: string): ToolExecutor {
    return (args, context, _onOutputStream, _onViewSnapshot, signal) => {
      const result = this.waitForResult({
        sessionId: context.sessionId,
        toolName,
        callId: context.toolCallId,
        signal,
      }).then((report) => {
        if (report.ok) {
          return report.resultPayload;
        }

        throw new Error(report.errorMessage || `${toolName} 执行失败`);
      });

      return {
        result,
        controller: {
          sendDynamicInput: () => {
            // 嵌入工具当前不支持执行中的动态输入，保持接口兼容。
          },
          abort: () => {
            // 由 signal 控制中止，保持接口兼容。
          },
        },
      };
    };
  }

  private async waitForResult(params: {
    sessionId: string;
    toolName: string;
    callId?: string;
    signal?: AbortSignal;
  }): Promise<EmbeddedSessionToolCallResult> {
    const { sessionId, toolName, callId, signal } = params;

    if (!callId) {
      throw new Error(`嵌入工具 ${toolName} 缺少 callId`);
    }

    const startAt = Date.now();

    while (Date.now() - startAt < this.timeoutMs) {
      if (signal?.aborted) {
        throw new Error(`嵌入工具 ${toolName} 已中止`);
      }

      const found = await this.embeddedResultRepository.findOne({
        where: { sessionId, callId },
      });

      if (found) {
        return found;
      }

      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }

    throw new Error(`嵌入工具 ${toolName} 等待结果超时`);
  }
}
