import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult } from '../tool.types';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';

/**
 * SSH环境列表项接口
 */
interface SshEnvironmentItem {
  id: string;
  name: string;
  status: 'connected' | 'disconnected';
}

/**
 * SSH环境列表结果接口
 */
interface SshListResult {
  success: boolean;
  environments: SshEnvironmentItem[];
  count: number;
}

interface SshToolContext {
  userId?: string;
}

/**
 * 工具定义：列出所有SSH环境
 */
export const sshListDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_list',
    description: '列出所有可用的SSH环境，返回环境ID、名称和连接状态。使用此工具可以查看有哪些SSH环境可供切换',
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
 * 工具执行器：列出SSH环境
 * ★ 新的执行器模式：返回 { result, controller }
 */
export const sshListExecutor: ToolExecutor = (
  _args: Record<string, unknown>,
  context: ToolContext,
): ToolExecutorResult => {
  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<SshListResult> => {
    if (!connectionPoolRef) {
      return {
        success: false,
        environments: [],
        count: 0,
      };
    }

    const userId = (context.data as SshToolContext)?.userId;
    if (!userId) {
      throw new Error('SSH_TOOL_006: Missing user identity in tool context');
    }

    try {
      // 仅获取当前用户可见的环境
      const envs = await connectionPoolRef.getAllEnvironments(userId);

      // 检查每个环境的连接状态
      const envItems: SshEnvironmentItem[] = await Promise.all(
        envs.map(async (env) => {
          const health = await connectionPoolRef!.healthCheck(env.id);
          return {
            id: env.id,
            name: env.name,
            status: health === 'healthy' ? 'connected' : 'disconnected',
          };
        }),
      );

      return {
        success: true,
        environments: envItems,
        count: envItems.length,
      };
    } catch {
      return {
        success: false,
        environments: [],
        count: 0,
      };
    }
  })();

  // ★ 返回执行结果和控制器（非交互式工具）
  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('ssh_list does not support interactive input');
      },
      abort: (): void => {
        // 此工具执行很快，abort 基本用不到
      },
    },
  };
};
