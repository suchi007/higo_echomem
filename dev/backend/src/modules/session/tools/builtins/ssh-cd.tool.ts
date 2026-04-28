import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult } from '../tool.types';

/**
 * SSH cd参数接口
 */
interface SshCdArgs {
  path: string;
}

/**
 * SSH cd结果接口
 */
interface SshCdResult {
  success: boolean;
  previous_path?: string;
  current_path: string;
  ssh_environment_id: string;
}

/**
 * SSH工具上下文数据接口
 */
interface SshToolContext {
  currentSshEnvId?: string;
  currentPath?: string;
}

/**
 * 工具定义：切换SSH工作目录
 */
export const sshCdDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_cd',
    description: '切换当前SSH环境的默认工作目录。设置后，后续的ssh_execute命令将在此目录下执行（相当于在命令前加"cd <目录> && "）',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '目标目录路径，支持绝对路径（以/开头）或相对路径',
        },
      },
      required: ['path'],
    },
    group: 'ssh_state',
  },
};

/**
 * 工具执行器：切换SSH工作目录
 * ★ 新的执行器模式：返回 { result, controller }
 */
export const sshCdExecutor: ToolExecutor = (
  args: Record<string, unknown>,
  context: ToolContext,
): ToolExecutorResult => {
  const { path } = args as unknown as SshCdArgs;
  const data = (context.data as SshToolContext) || {};

  // 检查是否有活跃的SSH环境
  const envId = data.currentSshEnvId;
  if (!envId) {
    throw new Error('SSH_TOOL_001: No active SSH environment. Please call ssh_switch first.');
  }

  // 验证路径格式
  if (!path || typeof path !== 'string' || path.trim() === '') {
    throw new Error('SSH_TOOL_005: Invalid path format');
  }

  const normalizedPath = path.trim();
  
  // 验证路径不包含非法字符
  const invalidChars = /[\x00-\x1f\x7f;|&$\`\"\'<>(){}\[\]]/;
  if (invalidChars.test(normalizedPath)) {
    throw new Error('SSH_TOOL_005: Path contains invalid characters');
  }

  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<SshCdResult> => {
    // 保存旧路径
    const previousPath = data.currentPath;

    // 计算新路径（支持相对路径拼接）
    let newPath: string;
    if (normalizedPath.startsWith('/')) {
      // 绝对路径
      newPath = normalizedPath;
    } else if (normalizedPath === '~' || normalizedPath.startsWith('~/')) {
      // home 目录
      newPath = normalizedPath;
    } else if (normalizedPath === '-') {
      // 返回上一个目录（如果存在）
      newPath = previousPath || '~';
    } else {
      // 相对路径 - 拼接当前路径
      const current = data.currentPath || '~';
      if (current === '~') {
        newPath = `~/${normalizedPath}`;
      } else {
        newPath = `${current}/${normalizedPath}`.replace(/\/+/g, '/');
      }
    }

    // 简化路径（处理 ../ 和 ./）
    newPath = simplifyPath(newPath);

    // 更新上下文数据
    const updatedData: SshToolContext = {
      ...data,
      currentPath: newPath,
    };
    Object.assign(context.data, updatedData);

    return {
      success: true,
      previous_path: previousPath,
      current_path: newPath,
      ssh_environment_id: envId,
    };
  })();

  // ★ 返回执行结果和控制器（非交互式工具）
  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('ssh_cd does not support interactive input');
      },
      abort: (): void => {
        // 此工具执行很快，abort 基本用不到
      },
    },
  };
};

/**
 * 简化路径，处理 . 和 ..
 */
function simplifyPath(path: string): string {
  if (path === '~' || path === '/') {
    return path;
  }

  // 保留开头的 ~
  const hasHome = path.startsWith('~/');
  const isRoot = path.startsWith('/');
  
  let parts = path.split('/').filter(p => p && p !== '.');
  const stack: string[] = [];

  for (const part of parts) {
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!isRoot && !hasHome) {
        stack.push(part);
      }
    } else {
      stack.push(part);
    }
  }

  let result = stack.join('/');
  if (isRoot) {
    result = '/' + result;
  } else if (hasHome) {
    result = '~/' + result.replace(/^~\//, '');
  }

  return result || '.';
}
