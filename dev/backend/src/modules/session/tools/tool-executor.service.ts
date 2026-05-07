import { Injectable, Logger } from '@nestjs/common';
import { ToolRegistryService } from './tool-registry.service';
import {
  ToolCall,
  ToolContext,
  ToolResult,
  ToolExecutionStatus,
  ToolExecutionController,
  ToolViewSnapshotPayload,
} from './tool.types';

@Injectable()
export class ToolExecutorService {
  private readonly logger = new Logger(ToolExecutorService.name);

  constructor(private readonly registry: ToolRegistryService) {}

  /**
   * 批量执行工具调用（并行）
   */
  async executeBatch(
    toolCalls: ToolCall[],
    context: ToolContext,
    onStatusUpdate?: (status: ToolExecutionStatus, groupName: string, data?: object | null) => void,
  ): Promise<Array<{ callId: string; result: Promise<ToolResult>; groupName: string; controller?: ToolExecutionController }>> {
    const promises = toolCalls.map(tc =>
      this.executeSingle(tc, context, onStatusUpdate)
    );

    return Promise.all(promises);
  }

  /**
   * 串行执行工具调用（适用于有依赖关系的场景）
   */
  async executeSequential(
    toolCalls: ToolCall[],
    context: ToolContext,
    onStatusUpdate?: (status: ToolExecutionStatus, groupName: string, data?: object | null) => void,
  ): Promise<Array<{ callId: string; result: Promise<ToolResult>; groupName: string; controller?: ToolExecutionController }>> {
    const results: Array<{ callId: string; result: Promise<ToolResult>; groupName: string; controller?: ToolExecutionController }> = [];

    for (const tc of toolCalls) {
      const result = await this.executeSingle(tc, context, onStatusUpdate);
      results.push(result);
    }

    return results;
  }

  /**
  * 执行单个工具（实时流式输出）
   * ★ 返回的 result 是一个 Promise，调用方需要先保存 controller，再 await result
   */
  async executeSingle(
    toolCall: ToolCall,
    context: ToolContext,
    onStatusUpdate?: (status: ToolExecutionStatus, groupName: string, data?: object | null) => void,
    onOutputStream?: (outputChunk: string) => void,
    onViewSnapshot?: (snapshot: ToolViewSnapshotPayload) => void,
    onBufferFull?: (bufferData: {
      content: string;
      startIndex: number;
      endIndex: number;
    }) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<{ callId: string; result: Promise<ToolResult>; groupName: string; controller?: ToolExecutionController }> {
    const { id, function: fn } = toolCall;
    const name = fn.name;

    // 获取工具定义
    const toolDef = this.registry.getDefinition(name, context.sessionId);
    if (!toolDef) {
      const error: ToolResult = {
        success: false,
        error: `Tool "${name}" not found`,
        executionTime: 0,
      };
      return { callId: id, result: Promise.resolve(error), groupName: 'unknown' };
    }

    const groupName = toolDef.function.group;

    // 推送 pending 状态
    const args = this.safeParseArgs(fn.arguments);
    this.notifyStatus(onStatusUpdate, {
      callId: id,
      name,
      status: 'pending',
      args,
    }, groupName, null);

    // 查找执行器
    const executor = this.registry.getExecutor(name, context.sessionId);
    if (!executor) {
      const error: ToolResult = {
        success: false,
        error: `Tool "${name}" executor not found`,
        executionTime: 0,
      };
      this.notifyStatus(onStatusUpdate, {
        callId: id,
        name,
        status: 'error',
        error: error.error,
      }, groupName, null);
      return { callId: id, result: Promise.resolve(error), groupName };
    }

    // 执行
    this.notifyStatus(onStatusUpdate, {
      callId: id,
      name,
      status: 'running',
    }, groupName, null);

    // 记录执行前的 data 快照
    const dataSnapshot = JSON.stringify(context.data);

    const startTime = Date.now();

    // 包装工具的 onOutputStream 回调，保持实时输出。
    const wrappedOutputStream = async (outputChunk: string) => {
      // 仅推送到流式订阅方，不在执行器层做运行期持久化。
      onOutputStream?.(outputChunk);

      // 保留参数位用于向后兼容，当前不再触发缓冲区回调。
      if (onBufferFull) {
        void onBufferFull;
      }
    };

    // ★ 执行工具，获取执行结果和控制器
    // 注意：某些工具会在参数校验阶段同步抛错，这里必须拦截并转为工具错误结果，
    // 避免异常冒泡导致整条消息中断。
    let resultPromise: Promise<any>;
    let controller: ToolExecutionController | undefined;
    try {
      const executorResult = executor(args, context, wrappedOutputStream, onViewSnapshot, signal);
      resultPromise = executorResult.result;
      controller = executorResult.controller;
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const syncErrorMessage = error instanceof Error ? error.message : String(error);

      const syncErrorResult: ToolResult = {
        success: false,
        error: syncErrorMessage,
        executionTime,
      };

      const changedData = this.detectDataChange(dataSnapshot, context.data);
      this.notifyStatus(onStatusUpdate, {
        callId: id,
        name,
        status: 'error',
        error: syncErrorMessage,
      }, groupName, changedData);

      return { callId: id, result: Promise.resolve(syncErrorResult), groupName };
    }

    // ★ 立即包装 result Promise，不等待执行完成
    const wrappedResult = resultPromise.then((data: any) => {
      const executionTime = Date.now() - startTime;

      // 检测 data 是否发生变化
      const changedData = this.detectDataChange(dataSnapshot, context.data);

      const result: ToolResult = {
        success: true,
        data,
        executionTime,
      };

      this.notifyStatus(onStatusUpdate, {
        callId: id,
        name,
        status: 'completed',
        result: data,
        executionTime,
      }, groupName, changedData);

      return result;
    }).catch((error: Error) => {
      const executionTime = Date.now() - startTime;
      const result: ToolResult = {
        success: false,
        error: error.message || 'Unknown error',
        executionTime,
      };

      // 检测 data 是否发生变化（即使执行失败也要检测）
      const changedData = this.detectDataChange(dataSnapshot, context.data);

      this.notifyStatus(onStatusUpdate, {
        callId: id,
        name,
        status: 'error',
        error: result.error,
      }, groupName, changedData);

      return result;
    });

    // ★ 立即返回，不等待工具执行完成
    return { callId: id, result: wrappedResult, groupName, controller };
  }

  /**
   * 检测 context.data 是否发生变化
   * @returns 变化后的 data 对象，如果没有变化返回 null
   */
  private detectDataChange(snapshot: string, currentData: object): object | null {
    const currentSnapshot = JSON.stringify(currentData);
    if (snapshot !== currentSnapshot) {
      return currentData;
    }
    return null;
  }

  /**
   * 安全解析参数
   */
  private safeParseArgs(args: string): any {
    try {
      return JSON.parse(args);
    } catch {
      return args;
    }
  }

  /**
   * 状态通知
   */
  private notifyStatus(
    callback: ((status: ToolExecutionStatus, groupName: string, data?: object | null) => void) | undefined,
    status: ToolExecutionStatus,
    groupName: string,
    data: object | null,
  ): void {
    callback?.(status, groupName, data);
  }
}
