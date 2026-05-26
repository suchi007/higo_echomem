import { ToolRegistryService } from '../tool-registry.service';
import { SshConnectionPoolService } from '../../../ssh/services/ssh-connection-pool.service';
import type { MessageService } from '../../message.service';
import { getCurrentTimeDefinition, getCurrentTimeExecutor } from './get-current-time.tool';
import {
  sshCurrentDefinition,
  sshCurrentExecutor,
  setSshConnectionPool as setSshCurrentPool,
} from './ssh-current.tool';
import {
  sshSwitchDefinition,
  sshSwitchExecutor,
  setSshConnectionPool as setSshSwitchPool,
  setSshCapabilityMappingService,
} from './ssh-switch.tool';
import {
  sshExecuteDefinition,
  sshExecuteExecutor,
  setSshConnectionPool as setSshExecutePool,
  setSshCapabilityExecutionAuthService,
  setSshCapabilityMappingService as setSshExecuteCapabilityMappingService,
} from './ssh-execute.tool';
import {
  sshListDefinition,
  sshListExecutor,
  setSshConnectionPool as setSshListPool,
} from './ssh-list.tool';
import {
  sshUploadRequestDefinition,
  sshUploadRequestExecutor,
} from './ssh-upload-request.tool';
import {
  sshManagePortMappingsDefinition,
  sshManagePortMappingsExecutor,
  setAccessMappingManageService,
} from './ssh-manage-port-mappings.tool';
import { subAgentDefinition, subAgentExecutor, setSubAgentServices } from './sub-agent.tool';
import {
  memorySummarizeToSectionDefinition,
  memorySummarizeToSectionExecutor,
  setMemorySummarizeMessageService,
} from './memory-summarize-to-section.tool';
import {
  memoryQuerySectionDefinition,
  memoryQuerySectionExecutor,
  setMemoryQueryMessageService,
} from './memory-query-section.tool';
import {
  memoryQueryViaEngineDefinition,
  memoryQueryViaEngineExecutor,
  setMemoryQueryViaEngineService,
} from './memory-query-via-engine.tool';
import {
  contextTargetUpdateDefinition,
  contextTargetUpdateExecutor,
  setContextTargetUpdateMessageService,
} from './context-target-update.tool';
import {
  focusUpdateDefinition,
  focusUpdateExecutor,
  setFocusUpdateMessageService,
} from './focus-update.tool';
import { AccessMappingService } from '../../../ssh/services/access-mapping.service';
import { AiService } from '../../../ai/ai.service';
import { SshCapabilityMappingService } from '../../../ssh/services/ssh-capability-mapping.service';
import { SshCapabilityExecutionAuthService } from '../../../ssh/services/ssh-capability-execution-auth.service';
import { ConnectedObjectService } from '../../../connected-object/connected-object.service';
import {
  connectedObjectFindDefinition,
  connectedObjectFindExecutor,
  connectedObjectToolCallDefinition,
  connectedObjectToolCallExecutor,
  connectedObjectToolGuideDefinition,
  connectedObjectToolGuideExecutor,
  setConnectedObjectGatewayService,
} from './connected-object-gateway.tool';
import { SessionMemoryEngineService } from '../../session-memory-engine.service';

/**
 * 注册所有内置工具
 * @param registry 工具注册表服务
 * @param sshPool SSH连接池服务（可选，用于SSH工具）
 */
export function registerBuiltinTools(
  registry: ToolRegistryService,
  sshPool?: SshConnectionPoolService,
  accessMappingService?: AccessMappingService,
  aiService?: AiService,
  messageService?: {
    createMessage: (
      sessionId: string,
      usermsg: string,
      contextPath?: string,
      images?: string[],
    ) => Promise<{ seq: number }>;
  },
  handlerService?: {
    startHandler: (
      sessionId: string,
      seq: number,
      contextPath: string,
      userContent: string,
      images?: string[],
    ) => Promise<void>;
    getStreamingContent: (
      sessionId: string,
      contextPath: string,
      seq: number,
      fromChunkIndex: number,
    ) => AsyncGenerator<{
      eventType: string;
      data?: {
        content?: string;
        error?: string;
      };
    }>;
  },
  capabilityMappingService?: SshCapabilityMappingService,
  capabilityExecutionAuthService?: SshCapabilityExecutionAuthService,
  connectedObjectService?: ConnectedObjectService,
  sessionMemoryEngineService?: SessionMemoryEngineService,
): void {
  // 如果提供了SSH连接池，注入到需要它的工具中
  if (sshPool) {
    setSshCurrentPool(sshPool);
    setSshSwitchPool(sshPool);
    setSshExecutePool(sshPool);
    setSshListPool(sshPool);
  }

  if (accessMappingService) {
    setAccessMappingManageService(accessMappingService);
  }

  if (capabilityMappingService) {
    setSshCapabilityMappingService(capabilityMappingService);
    setSshExecuteCapabilityMappingService(capabilityMappingService);
  }

  if (capabilityExecutionAuthService) {
    setSshCapabilityExecutionAuthService(capabilityExecutionAuthService);
  }

  if (connectedObjectService) {
    setConnectedObjectGatewayService(connectedObjectService);
  }

  if (messageService && handlerService) {
    setSubAgentServices(messageService, handlerService);
  }

  if (messageService) {
    setMemorySummarizeMessageService(messageService as MessageService);
    setMemoryQueryMessageService(messageService as MessageService);
    setContextTargetUpdateMessageService(messageService as MessageService);
    setFocusUpdateMessageService(messageService as MessageService);
  }

  if (sessionMemoryEngineService) {
    setMemoryQueryViaEngineService(sessionMemoryEngineService);
  }

  registry.registerMany([
    {
      definition: getCurrentTimeDefinition,
      executor: getCurrentTimeExecutor,
    },
    {
      definition: subAgentDefinition,
      executor: subAgentExecutor,
    },
    {
      definition: memorySummarizeToSectionDefinition,
      executor: memorySummarizeToSectionExecutor,
    },
    {
      definition: memoryQuerySectionDefinition,
      executor: memoryQuerySectionExecutor,
    },
    {
      definition: memoryQueryViaEngineDefinition,
      executor: memoryQueryViaEngineExecutor,
    },
    {
      definition: contextTargetUpdateDefinition,
      executor: contextTargetUpdateExecutor,
    },
    {
      definition: focusUpdateDefinition,
      executor: focusUpdateExecutor,
    },
    {
      definition: connectedObjectFindDefinition,
      executor: connectedObjectFindExecutor,
    },
    {
      definition: connectedObjectToolGuideDefinition,
      executor: connectedObjectToolGuideExecutor,
    },
    {
      definition: connectedObjectToolCallDefinition,
      executor: connectedObjectToolCallExecutor,
    },
    {
      definition: sshListDefinition,
      executor: sshListExecutor,
    },
    {
      definition: sshCurrentDefinition,
      executor: sshCurrentExecutor,
    },
    {
      definition: sshSwitchDefinition,
      executor: sshSwitchExecutor,
    },
    {
      definition: sshExecuteDefinition,
      executor: sshExecuteExecutor,
    },
    {
      definition: sshUploadRequestDefinition,
      executor: sshUploadRequestExecutor,
    },
    {
      definition: sshManagePortMappingsDefinition,
      executor: sshManagePortMappingsExecutor,
    },
  ]);
}

// 导出单个工具，便于测试
export { getCurrentTimeDefinition, getCurrentTimeExecutor } from './get-current-time.tool';
export { sshListDefinition, sshListExecutor } from './ssh-list.tool';
export { sshCurrentDefinition, sshCurrentExecutor } from './ssh-current.tool';
export { sshSwitchDefinition, sshSwitchExecutor } from './ssh-switch.tool';
export { sshExecuteDefinition, sshExecuteExecutor } from './ssh-execute.tool';
export { sshUploadRequestDefinition, sshUploadRequestExecutor } from './ssh-upload-request.tool';
export {
  sshManagePortMappingsDefinition,
  sshManagePortMappingsExecutor,
} from './ssh-manage-port-mappings.tool';
export { subAgentDefinition, subAgentExecutor } from './sub-agent.tool';
export {
  memorySummarizeToSectionDefinition,
  memorySummarizeToSectionExecutor,
} from './memory-summarize-to-section.tool';
export {
  memoryQuerySectionDefinition,
  memoryQuerySectionExecutor,
} from './memory-query-section.tool';
export {
  memoryQueryViaEngineDefinition,
  memoryQueryViaEngineExecutor,
} from './memory-query-via-engine.tool';
export {
  contextTargetUpdateDefinition,
  contextTargetUpdateExecutor,
} from './context-target-update.tool';
export {
  focusUpdateDefinition,
  focusUpdateExecutor,
} from './focus-update.tool';
export {
  connectedObjectFindDefinition,
  connectedObjectFindExecutor,
  connectedObjectToolGuideDefinition,
  connectedObjectToolGuideExecutor,
  connectedObjectToolCallDefinition,
  connectedObjectToolCallExecutor,
} from './connected-object-gateway.tool';
