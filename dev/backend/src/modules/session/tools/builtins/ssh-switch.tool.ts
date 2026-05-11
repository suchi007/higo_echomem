import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult } from '../tool.types';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';
import { SshCapabilityMappingService } from '../../../ssh/services/ssh-capability-mapping.service';

/**
 * SSH切换结果接口
 */
interface SshSwitchResult {
  success: boolean;
  previous_environment_id?: string;
  current_environment_id: string;
  capability_ready?: boolean;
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
 * 工具定义：切换SSH环境
 */
export const sshSwitchDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_switch',
    description: '切换当前会话的活跃SSH环境，切换到指定的SSH环境ID。切换后会断开之前的环境连接（如果有），并准备连接新环境',
    parameters: {
      type: 'object',
      properties: {
        ssh_environment_id: {
          type: 'string',
          description: '要切换到的SSH环境ID',
        },
      },
      required: ['ssh_environment_id'],
    },
    group: 'ssh_state',
  },
};

// 模块级连接池服务引用（由index.ts初始化时注入）
let connectionPoolRef: SshConnectionPoolService | null = null;
let capabilityMappingRef: SshCapabilityMappingService | null = null;

/**
 * 设置连接池服务引用
 */
export function setSshConnectionPool(pool: SshConnectionPoolService): void {
  connectionPoolRef = pool;
}

export function setSshCapabilityMappingService(service: SshCapabilityMappingService | null): void {
  capabilityMappingRef = service;
}

/**
 * 工具执行器：切换SSH环境
 * 
 * ★ 新的执行器模式：返回 { result, controller }
 * 这是一个非交互式工具，controller 只提供 abort 方法
 */
export const sshSwitchExecutor: ToolExecutor = (
  args: Record<string, unknown>,
  context: ToolContext,
): ToolExecutorResult => {
  const newEnvId = args.ssh_environment_id as string;
  const data = (context.data as SshToolContext) || {};
  const previousEnvId = data.currentSshEnvId;
  const userId = data.userId;

  if (!connectionPoolRef) {
    throw new Error('SSH connection pool not available');
  }

  if (!userId) {
    throw new Error('SSH_TOOL_006: Missing user identity in tool context');
  }

  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<SshSwitchResult> => {
    // 验证新环境是否存在（通过尝试获取连接）
    try {
      await connectionPoolRef.getConnection(newEnvId, userId);
      let capabilityReady = false;
      if (capabilityMappingRef) {
        try {
          await capabilityMappingRef.ensureMapping(context.sessionId, newEnvId, userId);
          capabilityReady = true;
        } catch {
          capabilityReady = false;
        }
      }
      
      // 如果之前有活跃环境，释放其连接
      if (previousEnvId && previousEnvId !== newEnvId) {
        try {
          await connectionPoolRef.releaseConnection(previousEnvId);
        } catch {
          // 忽略释放旧连接的错误
        }
      }

      // 更新上下文数据
      const updatedData: SshToolContext = {
        ...data,
        currentSshEnvId: newEnvId,
        currentPath: undefined, // 切换环境后重置工作目录
      };
      Object.assign(context.data, updatedData);

      return {
        success: true,
        previous_environment_id: previousEnvId,
        current_environment_id: newEnvId,
        capability_ready: capabilityReady,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      throw new Error(`SSH_TOOL_002: SSH environment not available - ${errorMessage}`);
    }
  })();

  // ★ 返回执行结果和控制器（非交互式工具只提供 abort）
  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('ssh_switch does not support interactive input');
      },
      abort: (): void => {
        // 此工具执行很快，abort 基本用不到
      },
    },
  };
};
