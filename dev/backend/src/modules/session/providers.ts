import { AiHandlerService } from './ai-handler.service';
import { GlobalSystemPromptService } from './global-system-prompt.service';
import { MessageService } from './message.service';
import { SessionQueueService } from './session-queue.service';
import { SessionSectionLifecycleService } from './session-section-lifecycle.service';
import { SessionService } from './session.service';
import { SessionStreamFinalizerService } from './session-stream-finalizer.service';
import { SessionMemoryEngineService } from './session-memory-engine.service';
import { SessionTitleService } from './session-title.service';
import {
  ContextAssemblyService,
  ContextBudgetService,
  SessionMessageContextService,
} from './context';
import {
  SessionToolCallArgsService,
  SessionTurnChunkDispatcherService,
  SessionTurnStreamRunnerService,
  SessionTurnToolCallService,
} from './application/turn';
import {
  ToolContextStoreService,
  EmbeddedToolInvocationHubService,
  ToolExecutionCoordinatorService,
  ToolExecutionRuntimeService,
  ToolExecutionSessionStateService,
  ToolExecutorService,
  ToolInputDispatchService,
  ToolInputSessionService,
  ToolMessageAssemblerService,
  ToolOutputCacheService,
  ToolPolicyService,
  ToolRegistryService,
  ToolResponseFormatterService,
  ToolResultSettlementService,
  ToolStatusEmitterService,
  ToolStreamHubService,
} from './tools';
import { SessionOwnershipGuard } from './guards/session-ownership.guard';
import { SessionMemoryEngineFeatureGuard } from './guards/session-memory-engine-feature.guard';
import { CapabilityGatewayService } from './capability-gateway.service';

export const sessionCoreProviders = [
  SessionService,
  SessionMemoryEngineService,
  MessageService,
  AiHandlerService,
  SessionQueueService,
  GlobalSystemPromptService,
  SessionTitleService,
  SessionStreamFinalizerService,
  SessionSectionLifecycleService,
];

export const contextProviders = [
  ContextBudgetService,
  SessionMessageContextService,
  ContextAssemblyService,
];

export const turnProviders = [
  SessionTurnToolCallService,
  SessionTurnChunkDispatcherService,
  SessionTurnStreamRunnerService,
  SessionToolCallArgsService,
];

export const toolRuntimeProviders = [
  ToolOutputCacheService,
  ToolStreamHubService,
  ToolResponseFormatterService,
  ToolResultSettlementService,
  ToolMessageAssemblerService,
  ToolContextStoreService,
  EmbeddedToolInvocationHubService,
  ToolStatusEmitterService,
  ToolExecutionCoordinatorService,
  ToolExecutionRuntimeService,
  ToolPolicyService,
  ToolExecutionSessionStateService,
  ToolInputDispatchService,
  ToolInputSessionService,
  ToolRegistryService,
  ToolExecutorService,
];

export const sessionModuleProviders = [
  ...sessionCoreProviders,
  ...contextProviders,
  ...turnProviders,
  ...toolRuntimeProviders,
  CapabilityGatewayService,
  SessionOwnershipGuard,
  SessionMemoryEngineFeatureGuard,
];

export const sessionModuleExports = [
  SessionService,
  MessageService,
  AiHandlerService,
  SessionQueueService,
  ToolStreamHubService,
];
