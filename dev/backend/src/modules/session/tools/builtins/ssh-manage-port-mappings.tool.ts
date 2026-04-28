import { ToolDefinition, ToolExecutor, ToolContext, ToolExecutorResult } from '../tool.types';
import { AccessMappingService } from '../../../ssh/services/access-mapping.service';

interface SshToolContext {
  userId?: string;
  currentSshEnvId?: string;
}

type MappingAction = 'help' | 'create' | 'delete' | 'list' | 'query';

interface MappingView {
  id: string;
  label: string;
  ssh_environment_id: string;
  ssh_environment_name: string;
  env_hash: string;
  domain: string;
  url: string;
  target_port: number;
  status: string;
  created_at: string;
}

let accessMappingServiceRef: AccessMappingService | null = null;

export function setAccessMappingManageService(service: AccessMappingService): void {
  accessMappingServiceRef = service;
}

export const sshManagePortMappingsDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_manage_port_mappings',
    description: 'Manage SSH port mappings: create, delete, list, and query.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['help', 'create', 'delete', 'list', 'query'],
          description: 'Sub-command to run. If omitted, defaults to help.',
        },
        ssh_environment_id: {
          type: 'string',
          description: 'Target SSH environment ID. Defaults to current active environment.',
        },
        target_port: {
          type: 'integer',
          description: 'Used by create. Target HTTP service port, 1-65535.',
        },
        label: {
          type: 'string',
          description: 'Used by create/query/delete. Mapping label.',
        },
        mapping_id: {
          type: 'string',
          description: 'Used by query/delete. Mapping ID.',
        },
        domain: {
          type: 'string',
          description: 'Used by query/delete. Full mapped domain.',
        },
        refresh_health: {
          type: 'boolean',
          description: 'Used by list/query. Whether to probe and refresh status.',
        },
      },
      required: [],
    },
    group: 'ssh_state',
  },
};

function toMappingView(item: {
  id: string;
  name?: string | null;
  label?: string | null;
  sshEnvironmentId: string;
  envHash?: string | null;
  subdomain?: string | null;
  domain?: string | null;
  targetPort: number;
  status: string;
  createdAt: Date;
}, envName: string): MappingView {
  const domain = item.domain || item.subdomain || '';
  return {
    id: item.id,
    label: item.label || item.name || '',
    ssh_environment_id: item.sshEnvironmentId,
    ssh_environment_name: envName,
    env_hash: item.envHash || '',
    domain,
    url: `https://${domain}`,
    target_port: item.targetPort,
    status: item.status,
    created_at: item.createdAt.toISOString(),
  };
}

async function resolveMappingBySelector(
  service: AccessMappingService,
  userId: string,
  sshEnvironmentId: string,
  args: Record<string, unknown>,
): Promise<Awaited<ReturnType<AccessMappingService['findAllBySshEnv']>>[number] | null> {
  const mappingId = typeof args.mapping_id === 'string' ? args.mapping_id : undefined;
  const domain = typeof args.domain === 'string' ? args.domain : undefined;
  const label = typeof args.label === 'string' ? args.label : undefined;

  const mappings = await service.findAllBySshEnv(userId, sshEnvironmentId);
  if (mappingId) {
    return mappings.find((item) => item.id === mappingId) || null;
  }
  if (domain) {
    return mappings.find((item) => (item.domain || item.subdomain) === domain) || null;
  }
  if (label) {
    return mappings.find((item) => (item.label || item.name) === label) || null;
  }
  return null;
}

function buildHelpPayload() {
  return {
    success: true,
    action: 'help',
    summary: 'ssh_manage_port_mappings supports create/delete/list/query for SSH port mappings.',
    actions: {
      create: {
        required: ['target_port'],
        optional: ['ssh_environment_id', 'ssh_environment_name', 'label'],
        example: {
          action: 'create',
          ssh_environment_id: '5a9e78d0-92cc-482e-a130-273648a7d7ee',
          target_port: 18889,
          label: 'demo',
        },
      },
      delete: {
        required: ['one of mapping_id/domain/label'],
        optional: ['ssh_environment_id', 'ssh_environment_name'],
        example: {
          action: 'delete',
          mapping_id: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
        },
      },
      list: {
        required: [],
        optional: ['ssh_environment_id', 'ssh_environment_name', 'refresh_health'],
        example: {
          action: 'list',
          ssh_environment_name: 'my-dev-box',
          refresh_health: true,
        },
      },
      query: {
        required: ['one of mapping_id/domain/label'],
        optional: ['ssh_environment_id', 'ssh_environment_name', 'refresh_health'],
        example: {
          action: 'query',
          domain: 'demo-abc123def0.www.higo.world',
        },
      },
    },
  };
}

async function resolveTargetEnvironment(
  service: AccessMappingService,
  userId: string,
  contextEnvId?: string,
  args?: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const envIdArg = typeof args?.ssh_environment_id === 'string' ? args.ssh_environment_id : undefined;
  const envNameArg = typeof args?.ssh_environment_name === 'string' ? args.ssh_environment_name : undefined;

  if (envIdArg) {
    const env = await service.getOwnedEnvironment(userId, envIdArg);
    return { id: env.id, name: env.name };
  }

  if (envNameArg) {
    const env = await service.findOwnedEnvironmentByName(userId, envNameArg);
    if (!env) {
      throw new Error(`SSH_MAPPING_TOOL_203: ssh environment not found by name ${envNameArg}`);
    }
    return { id: env.id, name: env.name };
  }

  if (contextEnvId) {
    const env = await service.getOwnedEnvironment(userId, contextEnvId);
    return { id: env.id, name: env.name };
  }

  throw new Error('SSH_MAPPING_TOOL_203: missing ssh_environment_id or ssh_environment_name');
}

export const sshManagePortMappingsExecutor: ToolExecutor = (
  args: Record<string, unknown>,
  context: ToolContext,
): ToolExecutorResult => {
  const contextData = (context.data as SshToolContext) || {};
  const userId = contextData.userId;
  const actionRaw = typeof args.action === 'string' ? args.action : 'help';

  const resultPromise = (async () => {
    if (!accessMappingServiceRef) {
      throw new Error('SSH_MAPPING_TOOL_201: access mapping service not available');
    }

    if (!userId) {
      throw new Error('SSH_MAPPING_TOOL_202: missing user identity in tool context');
    }

    if (!['help', 'create', 'delete', 'list', 'query'].includes(actionRaw)) {
      throw new Error(`SSH_MAPPING_TOOL_206: unsupported action ${String(actionRaw)}`);
    }
    const action = actionRaw as MappingAction;

    if (action === 'help') {
      return buildHelpPayload();
    }

    const targetEnv = await resolveTargetEnvironment(
      accessMappingServiceRef,
      userId,
      contextData.currentSshEnvId,
      args,
    );
    const sshEnvironmentId = targetEnv.id;
    const sshEnvironmentName = targetEnv.name;

    if (action === 'create') {
      const targetPort = Number(args.target_port);
      if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        throw new Error('SSH_MAPPING_TOOL_204: target_port must be in 1-65535');
      }

      const label = typeof args.label === 'string' ? args.label : undefined;
      const mapping = await accessMappingServiceRef.create(userId, sshEnvironmentId, {
        label,
        targetPort,
      });

      return {
        success: true,
        action: 'create',
        ssh_environment_id: sshEnvironmentId,
        ssh_environment_name: sshEnvironmentName,
        mapping: toMappingView(mapping, sshEnvironmentName),
      };
    }

    if (action === 'delete') {
      const mapping = await resolveMappingBySelector(accessMappingServiceRef, userId, sshEnvironmentId, args);
      if (!mapping) {
        throw new Error('SSH_MAPPING_TOOL_205: mapping not found by mapping_id/domain/label');
      }

      await accessMappingServiceRef.remove(userId, sshEnvironmentId, mapping.id);
      return {
        success: true,
        action: 'delete',
        ssh_environment_id: sshEnvironmentId,
        ssh_environment_name: sshEnvironmentName,
        deleted_mapping: toMappingView(mapping, sshEnvironmentName),
      };
    }

    if (action === 'list') {
      const refreshHealth = typeof args.refresh_health === 'boolean' ? args.refresh_health : true;
      const mappings = await accessMappingServiceRef.queryMappingsForTool(
        userId,
        sshEnvironmentId,
        refreshHealth,
      );

      return {
        success: true,
        action: 'list',
        ssh_environment_id: sshEnvironmentId,
        ssh_environment_name: sshEnvironmentName,
        count: mappings.length,
        mappings: mappings.map((item) => toMappingView(item, sshEnvironmentName)),
      };
    }

    if (action === 'query') {
      const refreshHealth = typeof args.refresh_health === 'boolean' ? args.refresh_health : false;
      const mappings = await accessMappingServiceRef.queryMappingsForTool(
        userId,
        sshEnvironmentId,
        refreshHealth,
      );

      const mappingId = typeof args.mapping_id === 'string' ? args.mapping_id : undefined;
      const domain = typeof args.domain === 'string' ? args.domain : undefined;
      const label = typeof args.label === 'string' ? args.label : undefined;

      const match = mappings.find((item) => {
        if (mappingId && item.id === mappingId) {
          return true;
        }
        if (domain && (item.domain || item.subdomain) === domain) {
          return true;
        }
        if (label && (item.label || item.name) === label) {
          return true;
        }
        return false;
      });

      return {
        success: true,
        action: 'query',
        ssh_environment_id: sshEnvironmentId,
        ssh_environment_name: sshEnvironmentName,
        found: Boolean(match),
        mapping: match ? toMappingView(match, sshEnvironmentName) : null,
      };
    }

    throw new Error(`SSH_MAPPING_TOOL_206: unsupported action ${String(actionRaw)}`);
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('ssh_manage_port_mappings does not support interactive input');
      },
      abort: (): void => {
        // Non-interactive quick operation; abort is a no-op.
      },
    },
  };
};
