import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult } from '../tool.types';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';

/**
 * 当前SSH环境状态接口 - 无环境
 */
interface SshCurrentNoEnvResult {
  status: 'no_environment';
  message: string;
}

/**
 * 当前SSH环境状态接口 - 有环境但未连接
 */
interface SshCurrentDisconnectedResult {
  status: 'disconnected';
  connected: false;
  ssh_environment_id: string;
  message: string;
}

/**
 * 当前SSH环境状态接口 - 已连接
 */
interface SshCurrentConnectedResult {
  status: 'connected';
  connected: true;
  ssh_environment_id: string;
  current_path?: string;
  message: string;
}

/**
 * 当前SSH环境状态接口联合类型
 */
type SshCurrentResult = SshCurrentNoEnvResult | SshCurrentDisconnectedResult | SshCurrentConnectedResult;

/**
 * SSH工具上下文数据接口
 */
interface SshToolContext {
  currentSshEnvId?: string;
  currentPath?: string;
}

/**
 * 工具定义：查看当前SSH环境
 */
export const sshCurrentDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_current',
    description: '查看当前会话的SSH环境状态，包括是否已连接、当前活跃的环境ID、当前工作目录等信息',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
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
 * 工具执行器：查看当前SSH环境
 * ★ 新的执行器模式：返回 { result, controller }
 */
export const sshCurrentExecutor: ToolExecutor = (
  _args: Record<string, unknown>,
  context: ToolContext,
): ToolExecutorResult => {
  const data = (context.data as SshToolContext) || {};
  const envId = data.currentSshEnvId;

  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<SshCurrentResult> => {
    // 如果没有活跃的环境
    if (!envId) {
      return {
        status: 'no_environment',
        message: 'No SSH environment is currently active',
      };
    }

    // 检查连接状态
    let isConnected = false;
    if (connectionPoolRef) {
      try {
        const health = await connectionPoolRef.healthCheck(envId);
        isConnected = health === 'healthy';
      } catch {
        isConnected = false;
      }
    }

    // 有环境但未连接
    if (!isConnected) {
      return {
        status: 'disconnected',
        connected: false,
        ssh_environment_id: envId,
        message: 'SSH environment is set but not connected',
      };
    }

    // 已连接
    return {
      status: 'connected',
      connected: true,
      ssh_environment_id: envId,
      current_path: data.currentPath,
      message: 'SSH environment is connected and ready',
    };
  })();

  // ★ 返回执行结果和控制器（非交互式工具）
  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('ssh_current does not support interactive input');
      },
      abort: (): void => {
        // 此工具执行很快，abort 基本用不到
      },
    },
  };
};
