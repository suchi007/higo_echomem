/**
 * 工具参数 Schema (JSON Schema 子集)
 */
export interface ToolParameterSchema {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  maxLength?: number;
  enum?: any[];
  items?: ToolParameterSchema;
  properties?: Record<string, ToolParameterSchema>;
  required?: string[];
}

/**
 * 工具定义（符合 OpenAI function calling 格式）
 */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, ToolParameterSchema>;
      required?: string[];
    };
    group: string;  // 必填！工具所属组，同组工具共享上下文
  };
}

/**
 * 工具调用（来自 AI 的响应）
 */
export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

/**
 * 工具执行上下文
 */
export interface ToolContext {
  sessionId: string;
  contextPath: string;
  seq: number;
  toolCallId?: string;
  toolName?: string;
  currentConnectedObjectId?: string;
  data: object;  // 内存态工具数据（执行期间读写）
}

/**
 * 工具执行结果
 */
export interface ToolResult {
  success: boolean;
  data?: any;
  error?: string;
  executionTime: number; // ms
}

/**
 * 工具侧上报的视图快照
 */
export type ToolViewSnapshotPayload =
  {
      feature: 'content_snapshot';
      mime: 'text/plain' | 'text/x-ansi' | 'application/json';
      content: string;
      meta?: Record<string, unknown>;
    }
  | {
      feature: 'tool_invocation';
      callId: string;
      toolName: string;
      args: unknown;
      meta?: Record<string, unknown>;
    };

/**
 * 工具执行控制器
 * 提供对正在执行的工具的控制能力（如发送输入、中止执行）
 */
export interface ToolExecutionController {
  /**
   * 发送动态输入到工具
   * @param data - 输入数据（格式由工具实现定义）
   */
  sendDynamicInput(data: any): void | Promise<void>;
  
  /**
   * 中止工具执行
   */
  abort(): void;
}

/**
 * 工具执行结果
 * 包含执行结果 Promise 和执行控制器
 */
export interface ToolExecutorResult {
  /**
   * 工具执行完成的 Promise
   */
  result: Promise<any>;
  
  /**
   * 工具执行控制器
   * 用于在工具执行期间发送输入或中止执行
   */
  controller: ToolExecutionController;
}

/**
 * 工具执行器函数类型
 * 
 * @param args - 工具参数
 * @param context - 工具执行上下文
 * @param onOutputStream - 流式输出回调，用于实时推送输出（增量输出）
 * @param onViewSnapshot - 视图快照回调，用于工具主动上报可渲染快照
 * @param signal - 取消信号，用于中止工具执行
 * @returns ToolExecutorResult - 包含执行结果和执行控制器
 */
export type ToolExecutor = (
  args: any,
  context: ToolContext,
  onOutputStream?: (outputChunk: string) => void,
  onViewSnapshot?: (snapshot: ToolViewSnapshotPayload) => void,
  signal?: AbortSignal,
) => ToolExecutorResult;

/**
 * 注册的工具条目
 */
export interface RegisteredTool {
  definition: ToolDefinition;
  executor: ToolExecutor;
}

/**
 * 工具执行状态（用于 SSE 推送）
 */
export interface ToolExecutionStatus {
  callId: string;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  args?: any;
  result?: any;
  error?: string;
  executionTime?: number;
}
