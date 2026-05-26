import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult, ToolViewSnapshotPayload } from '../tool.types';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';
import { SSHConnection } from '../../../ssh/services/ssh-connection';
import { SshCapabilityExecutionAuthService } from '../../../ssh/services/ssh-capability-execution-auth.service';
import { SshCapabilityMappingService } from '../../../ssh/services/ssh-capability-mapping.service';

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
  error?: string;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
  ssh_environment_id: string;
}

/**
 * SSH工具上下文数据接口
 */
interface SshToolContext {
  userId?: string;
  currentSshEnvId?: string;
}

/**
 * 工具定义：远程命令执行
 */
export const sshExecuteDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_execute',
    description: '在当前SSH环境中执行命令。如果设置了工作目录，命令会在该目录下执行。支持设置超时时间（默认300秒）。支持交互式命令（如node交互式脚本等）。执行时会注入 HIGO_CAP_AUTH_KEY 和 HIGO_CAP_PROPERTIES_FILE；远端脚本可从 capabilities.properties 中读取 base_url、help_url、timeout_ms、allowed_methods 等能力配置，并结合 auth key 调用平台能力。',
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
let capabilityExecutionAuthRef: SshCapabilityExecutionAuthService | null = null;
let capabilityMappingRef: SshCapabilityMappingService | null = null;

/**
 * 设置连接池服务引用
 */
export function setSshConnectionPool(pool: SshConnectionPoolService): void {
  connectionPoolRef = pool;
}

export function setSshCapabilityExecutionAuthService(service: SshCapabilityExecutionAuthService | null): void {
  capabilityExecutionAuthRef = service;
}

export function setSshCapabilityMappingService(service: SshCapabilityMappingService | null): void {
  capabilityMappingRef = service;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function powershellQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

type CommandStyle = 'posix' | 'cmd' | 'powershell';
type EnvBinding = {
  value: string;
  rawExpression?: boolean;
};

const commandStyleCache = new Map<string, CommandStyle>();

function detectCommandStyle(command: string): CommandStyle {
  // Prefer explicit PowerShell markers when present.
  if (/\$env:[A-Za-z_][A-Za-z0-9_]*/.test(command) || /\b(?:Get-ChildItem|Get-Item|Write-Host|Set-Item|Test-Path)\b/i.test(command)) {
    return 'powershell';
  }

  // Classic cmd.exe patterns: %VAR% expansion or command connectors heavily used in cmd scripts.
  if (/%[A-Za-z_][A-Za-z0-9_]*%/.test(command) || /\b(?:cmd(?:\.exe)?|set|dir)\b/i.test(command)) {
    return 'cmd';
  }

  return 'posix';
}

async function probeRemoteCommandStyle(connection: SSHConnection): Promise<CommandStyle> {
  try {
    const posixProbe = await connection.exec('uname -s', 5000);
    if (posixProbe.code === 0 && /linux|darwin|bsd|unix|aix|sunos/i.test(posixProbe.stdout)) {
      return 'posix';
    }
  } catch {
    // ignore and continue probing
  }

  try {
    const cmdProbe = await connection.exec('cmd /c ver', 5000);
    if (/windows/i.test(`${cmdProbe.stdout}\n${cmdProbe.stderr}`)) {
      return 'cmd';
    }
  } catch {
    // ignore and continue probing
  }

  try {
    const psProbe = await connection.exec('powershell -NoProfile -Command "$PSVersionTable.PSEdition"', 5000);
    if (psProbe.code === 0 && /(desktop|core)/i.test(psProbe.stdout)) {
      return 'powershell';
    }
  } catch {
    // ignore and fall back
  }

  return 'posix';
}

async function resolveCommandStyle(
  connection: SSHConnection,
  envId: string,
  hint: CommandStyle,
): Promise<CommandStyle> {
  if (hint !== 'posix') {
    return hint;
  }

  const cached = commandStyleCache.get(envId);
  if (cached) {
    return cached;
  }

  const probed = await probeRemoteCommandStyle(connection);
  commandStyleCache.set(envId, probed);
  return probed;
}

function buildEnvPrefix(envVars: Record<string, string | EnvBinding>, style: CommandStyle): string {
  const entries = Object.entries(envVars)
    .map(([key, raw]) => {
      if (typeof raw === 'string') {
        return [key, { value: raw, rawExpression: false }] as const;
      }

      return [key, { value: raw.value, rawExpression: raw.rawExpression === true }] as const;
    })
    .filter(([, binding]) => typeof binding.value === 'string' && binding.value.length > 0);
  if (entries.length === 0) {
    return '';
  }

  if (style === 'cmd') {
    return `${entries.map(([key, binding]) => `set ${key}=${binding.value}`).join(' && ')} && `;
  }

  if (style === 'powershell') {
    return `${entries
      .map(([key, binding]) => (binding.rawExpression ? `$env:${key}=${binding.value}` : `$env:${key}=${powershellQuote(binding.value)}`))
      .join('; ')}; `;
  }

  // POSIX shells: exported vars remain visible across compound commands like "cd ... && python ...".
  return `export ${entries.map(([key, binding]) => `${key}=${shellQuote(binding.value)}`).join(' ')}; `;
}

function buildCapabilityPropertiesFileBinding(style: CommandStyle): string | EnvBinding {
  if (style === 'cmd') {
    return {
      // cmd expands %USERPROFILE% at assignment time.
      value: '%USERPROFILE%\\.higo\\sys\\capabilities.properties',
      rawExpression: true,
    };
  }

  if (style === 'powershell') {
    return {
      // PowerShell expression keeps Windows home path portable across users.
      value: `(Join-Path $env:USERPROFILE '.higo\\sys\\capabilities.properties')`,
      rawExpression: true,
    };
  }

  return '~/.higo/sys/capabilities.properties';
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
  const commandStyleHint = detectCommandStyle(trimmedCommand);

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

  const startTime = Date.now();

  const buildFailureError = (exitCode: number, stderr: string, stdout: string, durationMs: number): string => {
    const stderrText = stderr.trim();
    if (stderrText.length > 0) {
      return `SSH_TOOL_003: Command exited with code ${exitCode} after ${durationMs}ms. stderr: ${stderrText.slice(0, 1000)}`;
    }

    const stdoutText = stdout.trim();
    if (stdoutText.length > 0) {
      return `SSH_TOOL_003: Command exited with code ${exitCode} after ${durationMs}ms. stdout: ${stdoutText.slice(0, 1000)}`;
    }

    return `SSH_TOOL_003: Command exited with code ${exitCode} after ${durationMs}ms with no stderr output`;
  };
  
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
      const commandStyle = await resolveCommandStyle(connectionRef, envId, commandStyleHint);
      let commandToRun = trimmedCommand;
      if (capabilityExecutionAuthRef) {
        try {
          const capabilityContext = await capabilityExecutionAuthRef.issueExecutionAuthContext({
            sessionId: context.sessionId,
            sshEnvironmentId: envId,
            contextPath: context.contextPath,
            userId,
          });
          if (capabilityMappingRef) {
            await capabilityMappingRef.updateCapabilityPropertiesFile(
              context.sessionId,
              envId,
              {
                timeoutMs: effectiveTimeout * 1000,
                allowedMethods: capabilityContext.allowedMethods,
              },
              userId,
            );
          }
          commandToRun = `${buildEnvPrefix({
            HIGO_CAP_AUTH_KEY: capabilityContext.authKey,
            HIGO_CAP_PROPERTIES_FILE: buildCapabilityPropertiesFileBinding(commandStyle),
          }, commandStyle)}${commandToRun}`;
        } catch {
          // capability 注入失败时不阻断 ssh_execute 主路径
        }
      }

      // ★ 使用 execInteractive 支持流式输出和交互式输入
      const interactiveSession = await connectionRef.execInteractive(
        commandToRun,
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
      await connectionPoolRef.touchEnvironmentActivity(envId);

      const duration = Date.now() - startTime;
      const success = result.code === 0;

      return {
        success,
        ...(success ? {} : { error: buildFailureError(result.code, result.stderr, result.stdout, duration) }),
        stdout: result.stdout,
        stderr: result.stderr,
        exit_code: result.code,
        duration_ms: duration,
        ssh_environment_id: envId,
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
