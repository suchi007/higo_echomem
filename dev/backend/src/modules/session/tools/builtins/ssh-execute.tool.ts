import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult, ToolViewSnapshotPayload } from '../tool.types';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';
import { SSHConnection } from '../../../ssh/services/ssh-connection';

/**
 * SSH执行参数接口
 */
interface SshExecuteArgs {
  command: string;
  timeout?: number;
  stdout_lines?: {
    head?: number;
    tail?: number;
  };
  stderr_lines?: {
    head?: number;
    tail?: number;
  };
}

interface ResizePrimitive {
  op: 'resize';
  cols: number;
  rows: number;
}

const MAX_LINE_WINDOW = 1000;

/**
 * SSH执行结果接口
 */
interface SshExecuteResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
  ssh_environment_id: string;
  working_directory?: string;
  stdout_lines?: {
    head: number;
    tail: number;
  };
  stderr_lines?: {
    head: number;
    tail: number;
  };
}

/**
 * SSH工具上下文数据接口
 */
interface SshToolContext {
  userId?: string;
  currentSshEnvId?: string;
  currentPath?: string;
}

/**
 * 工具定义：远程命令执行
 */
export const sshExecuteDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_execute',
    description: '在当前SSH环境中执行命令。如果设置了工作目录，命令会在该目录下执行。支持设置超时时间（默认300秒）。支持交互式命令（如node交互式脚本等）',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: '要执行的命令',
        },
        timeout: {
          type: 'number',
          description: '命令超时时间（秒），默认300秒，最大600秒',
        },
        stdout_lines: {
          type: 'object',
          description: 'stdout 行窗口配置：head 表示头部保留行数，tail 表示尾部保留行数。默认 {head:40, tail:80}，每项范围 0-1000',
          properties: {
            head: {
              type: 'number',
              description: 'stdout 头部保留行数',
            },
            tail: {
              type: 'number',
              description: 'stdout 尾部保留行数',
            },
          },
        },
        stderr_lines: {
          type: 'object',
          description: 'stderr 行窗口配置：head 表示头部保留行数，tail 表示尾部保留行数。默认 {head:40, tail:80}，每项范围 0-1000',
          properties: {
            head: {
              type: 'number',
              description: 'stderr 头部保留行数',
            },
            tail: {
              type: 'number',
              description: 'stderr 尾部保留行数',
            },
          },
        },
      },
      required: ['command'],
    },
    group: 'ssh_state',
  },
};

// 模块级连接池服务引用（由index.ts初始化时注入）
let connectionPoolRef: SshConnectionPoolService | null = null;

/**
 * 设置连接池服务引用
 */
export function setSshConnectionPool(pool: SshConnectionPoolService): void {
  connectionPoolRef = pool;
}

/**
 * 工具执行器：远程命令执行（支持流式输出和交互式输入）
 * 
 * ★ 新的执行器模式：返回 { result, controller }
 * - result: Promise 包装的执行结果
 * - controller: 包含 sendDynamicInput 和 abort 方法，用于控制执行中的工具
 */
export const sshExecuteExecutor: ToolExecutor = (
  args: Record<string, unknown>,
  context: ToolContext,
  onOutputStream?: (outputChunk: string) => void,
  onViewSnapshot?: (snapshot: ToolViewSnapshotPayload) => void,
  signal?: AbortSignal,
): ToolExecutorResult => {
  const {
    command,
    timeout = 300,
    stdout_lines,
    stderr_lines,
  } = args as unknown as SshExecuteArgs;
  const data = (context.data as SshToolContext) || {};
  const userId = data.userId;

  // 检查是否有活跃的SSH环境
  const envId = data.currentSshEnvId;
  if (!envId) {
    throw new Error('SSH_TOOL_001: No active SSH environment. Please call ssh_switch first.');
  }

  if (!connectionPoolRef) {
    throw new Error('SSH connection pool not available');
  }

  if (!userId) {
    throw new Error('SSH_TOOL_006: Missing user identity in tool context');
  }

  // 验证命令
  if (!command || typeof command !== 'string' || command.trim() === '') {
    throw new Error('SSH_TOOL_005: Parameter "command" cannot be empty');
  }

  const trimmedCommand = command.trim();

  // 限制超时时间
  const effectiveTimeout = Math.min(Math.max(timeout, 1), 600);
  const normalizeLineCount = (value: unknown, fallback: number, fieldName: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fallback;
    }
    const normalized = Math.trunc(value);
    if (normalized < 0) {
      throw new Error(`SSH_TOOL_008: Parameter "${fieldName}" must be >= 0`);
    }
    if (normalized > MAX_LINE_WINDOW) {
      throw new Error(`SSH_TOOL_009: Parameter "${fieldName}" exceeds max ${MAX_LINE_WINDOW}`);
    }
    return normalized;
  };

  const effectiveStdoutLines = {
    head: normalizeLineCount(stdout_lines?.head, 40, 'stdout_lines.head'),
    tail: normalizeLineCount(stdout_lines?.tail, 80, 'stdout_lines.tail'),
  };

  const effectiveStderrLines = {
    head: normalizeLineCount(stderr_lines?.head, 40, 'stderr_lines.head'),
    tail: normalizeLineCount(stderr_lines?.tail, 80, 'stderr_lines.tail'),
  };

  // 构建带工作目录前缀的命令
  const workingDir = data.currentPath;
  let fullCommand: string;

  if (workingDir && workingDir !== '~') {
    // 需要切换目录
    if (workingDir.includes(' ')) {
      fullCommand = `cd "${workingDir}" && ${trimmedCommand}`;
    } else {
      fullCommand = `cd ${workingDir} && ${trimmedCommand}`;
    }
  } else {
    fullCommand = trimmedCommand;
  }

  const startTime = Date.now();
  
  // ★ 用于保存交互式会话的引用，供 controller 使用
  let sessionRef: {
    write: (input: string) => void;
    resize: (cols: number, rows: number) => void;
    close: () => void;
  } | null = null;
  let connectionRef: SSHConnection | null = null;
  let pendingResize: ResizePrimitive | null = null;
  const pendingInputs: string[] = [];
  let executionSettled = false;

  const applyResize = (primitive: ResizePrimitive): void => {
    if (!sessionRef) {
      pendingResize = primitive;
      return;
    }

    const cols = Math.max(40, Math.min(300, Math.trunc(primitive.cols)));
    const rows = Math.max(10, Math.min(120, Math.trunc(primitive.rows)));
    sessionRef.resize(cols, rows);
  };

  const applyInput = (input: string): void => {
    if (!sessionRef) {
      pendingInputs.push(input);
      return;
    }

    sessionRef.write(input);
  };

  const flushPendingInteractiveEvents = (): void => {
    if (!sessionRef) {
      return;
    }

    if (pendingResize) {
      const resize = pendingResize;
      pendingResize = null;
      applyResize(resize);
    }

    if (pendingInputs.length > 0) {
      const queuedInputs = pendingInputs.splice(0, pendingInputs.length);
      for (const input of queuedInputs) {
        applyInput(input);
      }
    }
  };

  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<SshExecuteResult> => {
    try {
      // 获取连接
      connectionRef = await connectionPoolRef.getConnection(envId, userId);

      // ★ 使用 execInteractive 支持流式输出和交互式输入
      const interactiveSession = await connectionRef.execInteractive(
        fullCommand,
        (outputChunk) => {
          // 推送增量输出
          onOutputStream?.(outputChunk);
        },
        effectiveTimeout * 1000,
        signal, // 传递取消信号
      );

      // ★ 保存 session 引用，使 controller 可以发送输入
      sessionRef = interactiveSession;
      flushPendingInteractiveEvents();

      // 等待命令执行完成
      const result = await interactiveSession.waitForCompletion();

      const duration = Date.now() - startTime;

      return {
        success: result.code === 0,
        stdout: result.stdout,
        stderr: result.stderr,
        exit_code: result.code,
        duration_ms: duration,
        ssh_environment_id: envId,
        working_directory: workingDir,
        stdout_lines: effectiveStdoutLines,
        stderr_lines: effectiveStderrLines,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const normalizedMessage = errorMessage.toLowerCase();

      // 如果是取消错误
      if (normalizedMessage.includes('abort')) {
        throw new Error(`SSH_TOOL_007: Command execution aborted by user`);
      }

      // 如果是超时错误
      if (normalizedMessage.includes('timeout')) {
        throw new Error(`SSH_TOOL_004: Command execution timeout after ${effectiveTimeout}s`);
      }

      // 其他错误
      throw error;
    } finally {
      executionSettled = true;
      // 释放连接
      try {
        await connectionPoolRef.releaseConnection(envId);
      } catch {
        // 忽略释放错误
      }
    }
  })();

  // ★ 返回执行结果和控制器
  return {
    result: resultPromise,
    controller: {
      /**
       * 发送动态输入到远程命令的 stdin
       * @param data - 输入字符串（如用户输入的内容）
       */
      sendDynamicInput: (data: any): void => {
        if (executionSettled) {
          return;
        }

        if (data && typeof data === 'object' && (data as ResizePrimitive).op === 'resize') {
          applyResize(data as ResizePrimitive);
          return;
        }

        const input = typeof data === 'string' ? data : String(data);
        applyInput(input);
      },
      
      /**
       * 中止命令执行
       */
      abort: (): void => {
        if (sessionRef) {
          sessionRef.close();
        }
      },
    },
  };
};
