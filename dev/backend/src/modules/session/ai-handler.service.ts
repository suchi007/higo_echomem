import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MessageService } from './message.service';
import { AiService } from '../ai/ai.service';
import { Session } from './entities/session.entity';
import { ToolRegistryService, registerBuiltinTools, ToolCall, ToolResult } from './tools';
import { SshConnectionPoolService } from '../ssh/services/ssh-connection-pool.service';
import {
  SessionSectionLifecycleService,
  SectionLifecycleHandler,
  TextSectionUpsertResult,
  ToolSectionUpsertResult,
} from './session-section-lifecycle.service';
import { ContextAssemblyService } from './context';
import { SessionTitleService } from './session-title.service';
import { SessionStreamFinalizerService } from './session-stream-finalizer.service';
import {
  ToolExecutionCoordinatorService,
  EmbeddedToolInvocationHubService,
  ToolExecutionRuntimeService,
  ToolExecutionSessionStateService,
  ToolInputDispatchService,
  ToolInputSessionService,
  ToolMessageAssemblerService,
  ToolPolicyService,
  ToolResultSettlementService,
  ToolStreamHubService,
} from './tools';
import {
  SessionToolCallArgsService,
  SessionTurnStreamRunnerService,
  SessionTurnToolCallService,
} from './application/turn';
import { AccessMappingService } from '../ssh/services/access-mapping.service';
import { SshCapabilityMappingService } from '../ssh/services/ssh-capability-mapping.service';
import { SshCapabilityExecutionAuthService } from '../ssh/services/ssh-capability-execution-auth.service';
import { ConnectedObjectService } from '../connected-object/connected-object.service';
import { SessionMemoryEngineService } from './session-memory-engine.service';

/**
 * Section 类型
 */
type SectionType = 'reasoning' | 'content' | 'tool';
type ReasoningContentFeedbackMode = 'NONE' | 'EMPTY' | 'RAW';

/**
 * SSE 事件类型
 */
type SseEventType = 'create' | 'append' | 'update' | 'title' | 'done' | 'error';

/**
 * 流式 chunk 数据（新格式：基于 section 的事件）
 */
interface StreamChunkData {
  subSeq?: number;
  type?: 'reasoning' | 'content' | 'tool';
  completed?: boolean;
  reasoning?: string;
  content?: string;
  toolname?: string;
  toolargs?: string;
  argsReady?: boolean;
  toolrsp?: string;
  tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
  title?: string;
  error?: string;
  stopReason?: string;  // 流结束原因：stop/length/error/user_cancel
}

/**
 * 流式内容缓冲区
 */
interface StreamingBuffer {
  reasoning: string;
  content: string;
  toolCalls: Map<string, { id: string; name: string; arguments: string }>;
  toolResponses: Map<string, string>;
  toolArgProgress: Map<string, string>;
  chunkIndex: number;
  currentSectionType: SectionType | null;  // 当前活跃的 section 类型
  currentSubSeq: number | null;  // 当前活跃 section 的 subSeq
  pendingTools: Map<string, { subSeq: number; toolCallId: string }>;  // 等待工具结果的 toolcall
  executedTools: Set<string>;  // 已执行过的工具调用ID（防重）
  toolExecutionStates: Map<number, 'wait' | 'running' | 'error' | 'completed'>;  // subSeq → 工具执行状态
  finishReason?: string;  // 流结束原因：stop/length/error 等
}

/**
 * 流式 chunk（新格式：基于 section 的事件）
 */
interface StreamChunk {
  chunkIndex: number;
  eventType: SseEventType;
  data: StreamChunkData;
}

interface ClientContextLocation {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAtIso?: string;
}

interface ClientContextPayload {
  timezone?: string;
  localTimeIso?: string;
  utcOffsetMinutes?: number;
  locale?: string;
  languages?: string[];
  platform?: string;
  location?: ClientContextLocation;
}

interface RoundMemoryTransformSnapshot {
  applied: boolean;
  summary?: string;
  pluginContext?: Record<string, unknown> | null;
  systemPrompt?: string;
  contextEnvironment?: string;
}

export interface PrimaryModelLastRequestPreview {
  occurredAt: string;
  sessionId: string;
  contextPath: string;
  seq: number;
  turnIndex: number;
  request: {
    model: string;
    messages: unknown[];
    temperature: number;
    max_tokens: number;
    stream: true;
    tools?: unknown[];
    tool_choice?: 'auto';
  };
}

/**
 * Handler 实例
 */
interface HandlerInstance {
  sessionId: string;
  seq: number;
  contextPath: string;
  clientContext?: ClientContextPayload;
  currentConnectedObjectId?: string;
  buffer: StreamingBuffer;
  completed: boolean;
  stopped: boolean;  // 用户主动停止标志
  subscribers: Set<(chunk: StreamChunk) => void>;
  chunkHistory: StreamChunk[];  // 已发送的 chunk 历史，支持断点续连
  userContent: string;  // 用户消息内容，用于标题总结
  generatedTitle?: string;  // 生成的标题
  titlePromise?: Promise<void>;  // 标题生成 Promise，用于等待标题完成
  abortController: AbortController;  // 用于中止模型请求
  activeToolControllers: Map<number, {  // ★ 正在执行的工具控制器（按 subSeq 维护，支持并发输入）
    callId: string;
    subSeq: number;
    sendDynamicInput: (data: any) => void | Promise<void>;
    abort: () => void;
  }>;
}

interface ContextTargetUpdateResultData {
  contextPath?: string;
  target?: string;
}

@Injectable()
export class AiHandlerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiHandlerService.name);
  private readonly maxChunkHistorySize = 3000;

  // Handler 实例映射: key = `${sessionId}:${contextPath}:${seq}`
  private handlers = new Map<string, HandlerInstance>();
  private readonly contextStartReservations = new Set<string>();
  private readonly lastPrimaryModelRequestByContext = new Map<string, PrimaryModelLastRequestPreview>();

  private isSessionMemoryEngineSettingsEnabled(): boolean {
    const raw = String(process.env.DEVELOPE_MODE || 'false').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
  }

  private getGlobalMemoryEngineEndpoint(): string {
    return String(process.env.GLOBAL_MEMORY_ENGINE_ENDPOINT || '').trim();
  }

  private getReasoningContentFeedbackMode(): ReasoningContentFeedbackMode {
    const raw = String(process.env.AI_MODEL_REASONING_CONTENT_FEEDBACK || 'NONE').toUpperCase();
    if (raw === 'EMPTY' || raw === 'RAW') {
      return raw;
    }
    return 'NONE';
  }

  private applyReasoningContentFeedback(messages: any[]): any[] {
    const mode = this.getReasoningContentFeedbackMode();
    if (mode === 'RAW') {
      return messages;
    }

    return messages.map((message) => {
      if (message?.role !== 'assistant') {
        return message;
      }

      if (mode === 'EMPTY') {
        return {
          ...message,
          reasoning_content: ' ',
        };
      }

      const { reasoning_content, ...rest } = message;
      return rest;
    });
  }

  constructor(
    private messageService: MessageService,
    private aiService: AiService,
    @InjectRepository(Session)
    private sessionRepository: Repository<Session>,
    private toolRegistry: ToolRegistryService,
    private sshConnectionPool: SshConnectionPoolService,
    private readonly toolStreamHubService: ToolStreamHubService,
    private readonly sectionLifecycleService: SessionSectionLifecycleService,
    private readonly toolResultSettlementService: ToolResultSettlementService,
    private readonly toolMessageAssemblerService: ToolMessageAssemblerService,
    private readonly toolExecutionCoordinatorService: ToolExecutionCoordinatorService,
    private readonly embeddedToolInvocationHubService: EmbeddedToolInvocationHubService,
    private readonly toolExecutionRuntimeService: ToolExecutionRuntimeService,
    private readonly toolPolicyService: ToolPolicyService,
    private readonly toolExecutionSessionStateService: ToolExecutionSessionStateService,
    private readonly toolInputDispatchService: ToolInputDispatchService,
    private readonly toolInputSessionService: ToolInputSessionService,
    private readonly contextAssemblyService: ContextAssemblyService,
    private readonly sessionTitleService: SessionTitleService,
    private readonly sessionStreamFinalizerService: SessionStreamFinalizerService,
    private readonly sessionTurnToolCallService: SessionTurnToolCallService,
    private readonly sessionTurnStreamRunnerService: SessionTurnStreamRunnerService,
    private readonly sessionToolCallArgsService: SessionToolCallArgsService,
    private readonly sessionMemoryEngineService: SessionMemoryEngineService,
    private readonly accessMappingService?: AccessMappingService,
    private readonly sshCapabilityMappingService?: SshCapabilityMappingService,
    private readonly sshCapabilityExecutionAuthService?: SshCapabilityExecutionAuthService,
    private readonly connectedObjectService?: ConnectedObjectService,
  ) {}

  onModuleInit() {
    // 注册内置工具，传入 SSH 连接池与子代理工具所需服务
    registerBuiltinTools(
      this.toolRegistry,
      this.sshConnectionPool,
      this.accessMappingService,
      this.aiService,
      this.messageService,
      this,
      this.sshCapabilityMappingService,
      this.sshCapabilityExecutionAuthService,
      this.connectedObjectService,
      this.sessionMemoryEngineService,
    );
    this.logger.log(`Registered ${this.toolRegistry.getNames().length} builtin tools: ${this.toolRegistry.getNames().join(', ')}`);
  }

  onModuleDestroy() {
    // 清理所有 handler
    this.handlers.clear();
    this.lastPrimaryModelRequestByContext.clear();
  }

  getLastPrimaryModelRequestPreview(sessionId: string, contextPath: string): PrimaryModelLastRequestPreview | null {
    const key = `${sessionId}:${contextPath}`;
    const item = this.lastPrimaryModelRequestByContext.get(key);
    if (!item) {
      return null;
    }
    return JSON.parse(JSON.stringify(item)) as PrimaryModelLastRequestPreview;
  }

  private getPrimaryModel(): string {
    return String(process.env.AI_PRIMARY_MODEL || '').trim() || 'qwen-plus';
  }

  private getPrimaryTemperature(): number {
    const parsed = Number.parseFloat(String(process.env.AI_TEMPERATURE || '0.7'));
    return Number.isFinite(parsed) ? parsed : 0.7;
  }

  private getPrimaryMaxTokens(): number {
    const parsed = Number.parseInt(String(process.env.AI_MAX_TOKENS || '2048'), 10);
    return Number.isFinite(parsed) ? parsed : 2048;
  }

  private buildPrimaryModelRequestSnapshot(
    modelMessages: any[],
    tools: any[] | undefined,
  ): PrimaryModelLastRequestPreview['request'] {
    const normalizedMessages = this.applyReasoningContentFeedback(modelMessages);
    const request: PrimaryModelLastRequestPreview['request'] = {
      model: this.getPrimaryModel(),
      messages: normalizedMessages,
      temperature: this.getPrimaryTemperature(),
      max_tokens: this.getPrimaryMaxTokens(),
      stream: true,
    };

    if (tools && tools.length > 0) {
      request.tools = tools;
      request.tool_choice = 'auto';
    }

    return request;
  }

  private recordPrimaryModelRequestSnapshot(params: {
    sessionId: string;
    contextPath: string;
    seq: number;
    turnIndex: number;
    modelMessages: any[];
    tools: any[];
  }): void {
    const key = `${params.sessionId}:${params.contextPath}`;
    const request = this.buildPrimaryModelRequestSnapshot(
      params.modelMessages,
      params.tools.length > 0 ? params.tools : undefined,
    );

    this.lastPrimaryModelRequestByContext.set(key, {
      occurredAt: new Date().toISOString(),
      sessionId: params.sessionId,
      contextPath: params.contextPath,
      seq: params.seq,
      turnIndex: params.turnIndex,
      request,
    });
  }

  /**
   * 启动 Handler 处理
   */
  async startHandler(
    sessionId: string,
    seq: number,
    contextPath: string,
    userContent: string,
    images?: string[],
    clientContext?: ClientContextPayload,
    currentConnectedObjectId?: string,
  ): Promise<void> {
    const handlerKey = `${sessionId}:${contextPath}:${seq}`;
    this.logger.log(`[startHandler] ====== START handlerKey=${handlerKey} ======`);

    // 检查是否已有 handler 在运行
    if (this.handlers.has(handlerKey)) {
      this.logger.warn(`[startHandler] Handler already exists for ${handlerKey}`);
      return;
    }

    // 创建 handler 实例
    const handler: HandlerInstance = {
      sessionId,
      seq,
      contextPath,
      clientContext,
      currentConnectedObjectId,
      buffer: {
        reasoning: '',
        content: '',
        toolCalls: new Map(),
        toolResponses: new Map(),
        toolArgProgress: new Map(),
        chunkIndex: 0,
        currentSectionType: null,  // 初始无活跃 section
        currentSubSeq: null,       // 初始无活跃 subSeq
        pendingTools: new Map(),   // 初始无等待工具
        executedTools: new Set(),  // 初始无已执行工具
        toolExecutionStates: new Map(),  // 初始无工具执行状态
      },
      completed: false,
      stopped: false,  // 初始化停止标志
      subscribers: new Set(),
      chunkHistory: [],  // 初始化空的历史记录
      userContent,  // 保存用户消息内容用于标题总结
      abortController: new AbortController(),  // 创建中止控制器
      activeToolControllers: new Map(),
    };

    this.handlers.set(handlerKey, handler);
    this.logger.log(`[startHandler] Handler created and stored, handlers.size=${this.handlers.size}`);

    // 主上下文第一条消息：立即启动标题生成（和 AI 流并行）
    handler.titlePromise = this.sessionTitleService.maybeStartInitialTitleGeneration(
      sessionId,
      seq,
      contextPath,
      userContent,
      handler,
    );

    // 异步处理 AI 流
    this.logger.log(`[startHandler] Starting processAiStream...`);
    this.processAiStream(handler, userContent, images).catch(error => {
      this.logger.error(`[startHandler] Handler error: ${error.message}`, error.stack);
      handler.completed = true;
      this.handlers.delete(handlerKey);
    });
    this.logger.log(`[startHandler] ====== END (async processAiStream started) ======`);
  }

  /**
   * 获取 Handler 是否存在
   */
  hasHandler(sessionId: string, contextPath: string, seq: number): boolean {
    return this.handlers.has(`${sessionId}:${contextPath}:${seq}`);
  }

  /**
   * 检查指定 contextPath 是否存在进行中的 Handler
   */
  isContextProcessing(sessionId: string, contextPath: string): boolean {
    const prefix = `${sessionId}:${contextPath}:`;

    for (const [key, handler] of this.handlers.entries()) {
      if (key.startsWith(prefix) && !handler.completed) {
        return true;
      }
    }

    return false;
  }

  tryReserveContextStart(sessionId: string, contextPath: string): boolean {
    const reserveKey = `${sessionId}:${contextPath}`;
    if (this.contextStartReservations.has(reserveKey)) {
      return false;
    }

    if (this.isContextProcessing(sessionId, contextPath)) {
      return false;
    }

    this.contextStartReservations.add(reserveKey);
    return true;
  }

  releaseContextStartReservation(sessionId: string, contextPath: string): void {
    const reserveKey = `${sessionId}:${contextPath}`;
    this.contextStartReservations.delete(reserveKey);
  }

  /**
   * 获取流式内容
   * 支持断点续连：先回放历史 chunk，再订阅实时流
   */
  async *getStreamingContent(
    sessionId: string,
    contextPath: string,
    seq: number,
    fromChunkIndex: number,
  ): AsyncGenerator<StreamChunk> {
    const handlerKey = `${sessionId}:${contextPath}:${seq}`;
    const handler = this.handlers.get(handlerKey);

    this.logger.log(`[getStreamingContent] handlerKey=${handlerKey}, found=${!!handler}, handlers.size=${this.handlers.size}`);
    if (handler) {
      this.logger.log(`[getStreamingContent] handler state: completed=${handler.completed}, chunkHistory.length=${handler.chunkHistory.length}, subscribers.size=${handler.subscribers.size}`);
    }

    if (!handler) {
      this.logger.warn(`[getStreamingContent] Handler not found for ${handlerKey}, returning empty stream`);
      return;
    }

    // 1. 先回放历史 chunk（断点续连核心逻辑）
    for (const chunk of handler.chunkHistory) {
      if (chunk.chunkIndex >= fromChunkIndex) {
        yield chunk;
      }
    }

    // 2. 如果流已结束，直接返回
    if (handler.completed) {
      return;
    }

    // 3. 创建订阅者接收实时 chunk
    const chunkQueue: StreamChunk[] = [];
    let resolveNext: ((value: StreamChunk | null) => void) | null = null;

    const subscriber = (chunk: StreamChunk) => {
      if (resolveNext) {
        resolveNext(chunk);
        resolveNext = null;
      } else {
        chunkQueue.push(chunk);
      }
    };

    handler.subscribers.add(subscriber);

    try {
      while (!handler.completed || chunkQueue.length > 0) {
        if (chunkQueue.length > 0) {
          const chunk = chunkQueue.shift();
          if (chunk && chunk.chunkIndex >= fromChunkIndex) {
            yield chunk;
          }
        } else {
          const chunk = await new Promise<StreamChunk | null>((resolve) => {
            resolveNext = resolve;
          });
          if (chunk && chunk.chunkIndex >= fromChunkIndex) {
            yield chunk;
          }
        }
      }
    } finally {
      handler.subscribers.delete(subscriber);
    }
  }

  async *getToolStreamingContent(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    fromEventIndex: number,
  ) {
    yield* this.toolStreamHubService.streamEvents(
      sessionId,
      contextPath,
      seq,
      subSeq,
      fromEventIndex,
    );
  }

  /**
   * 处理 AI 流（支持工具调用循环）
   */
  private async processAiStream(
    handler: HandlerInstance,
    userContent: string,
    images?: string[],
  ): Promise<void> {
    const { sessionId, seq, contextPath, buffer } = handler;
    const handlerKey = `${sessionId}:${contextPath}:${seq}`;
    const roundId = `rnd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const roundStartedAt = new Date().toISOString();

    let memoryEngineEndpoint = '';
    let customMemoryEngineEnabled = false;
    let roundStatus: 'completed' | 'aborted' | 'failed' = 'failed';
    let roundErrorMessage: string | undefined;
    let roundTransformSnapshot: RoundMemoryTransformSnapshot | undefined;

    try {
      const globalMemoryEngineEndpoint = this.getGlobalMemoryEngineEndpoint();
      const memoryEngineSettingsEnabled = this.isSessionMemoryEngineSettingsEnabled();
      const sessionMemoryEngineConfig = memoryEngineSettingsEnabled
        ? await this.sessionMemoryEngineService.getConfig(sessionId)
        : { enabled: false, endpoint: '' };
      const sessionMemoryEngineEnabled = Boolean(
        memoryEngineSettingsEnabled
        && sessionMemoryEngineConfig.enabled
        && sessionMemoryEngineConfig.endpoint,
      );
      memoryEngineEndpoint = sessionMemoryEngineEnabled
        ? sessionMemoryEngineConfig.endpoint
        : globalMemoryEngineEndpoint;
      customMemoryEngineEnabled = Boolean(memoryEngineEndpoint);

      // 构建初始消息历史
      let messages = await this.buildMessages(
        sessionId,
        contextPath,
        seq,
        userContent,
        images,
        handler.clientContext,
        handler.currentConnectedObjectId,
      );

      // 循环处理：支持多轮工具调用（最多30轮防止无限循环）
      let turnCount = 0;
      const maxTurns = 30;

      while (turnCount < maxTurns) {
        // 检查是否被用户主动停止
        if (handler.stopped) {
          this.logger.log(`[AI Stream] Handler stopped by user, breaking main loop`);
          break;
        }

        const modelMessageBuildResult = await this.buildModelMessagesForTurn(
          handler,
          messages,
          userContent,
          images,
          customMemoryEngineEnabled,
          memoryEngineEndpoint,
          {
            applyTransform: customMemoryEngineEnabled && turnCount === 0,
            roundId,
            roundStartedAt,
          },
        );
        const modelMessages = modelMessageBuildResult.messages;
        if (modelMessageBuildResult.roundTransformSnapshot) {
          roundTransformSnapshot = modelMessageBuildResult.roundTransformSnapshot;
        }

        // 获取可用工具（内建 + 当前 session 工具视图）
        let tools = this.toolRegistry.getDefinitions(sessionId);
        tools = this.toolPolicyService.resolveToolsForSession(tools, {
          customMemoryEngineEnabled,
        });

        this.recordPrimaryModelRequestSnapshot({
          sessionId,
          contextPath,
          seq,
          turnIndex: turnCount + 1,
          modelMessages,
          tools,
        });

        // 调用 AI 服务
        const stream = await this.aiService.chatCompletionStream(
          modelMessages,
          handler.abortController.signal,
          tools.length > 0 ? tools : undefined,
        );

        // 处理单轮流
        const turnResult = await this.processSingleTurn(handler, stream, modelMessages);

        if (turnResult.type === 'completed') {
          this.logger.log(`[AI Stream] Turn completed normally, no tool calls`);
          // 检测是否因长度限制结束
          if (turnResult.finishReason === 'length') {
            this.logger.warn(`[AI Stream] Stream ended due to length limit`);
            handler.buffer.finishReason = 'length';
          }
          break;
        }

        if (turnResult.type === 'tool_calls') {
          this.logger.log(`[AI Stream] Received tool_calls result, count=${turnResult.toolCalls.length}`);
          
          // 有工具调用，执行工具并更新消息
          const toolResults = await this.executeTools(handler, turnResult.toolCalls);
          
          this.logger.log(`[AI Stream] Tool execution completed, results count=${toolResults.length}`);

          // 更新消息历史，添加工具调用和结果
          if (turnResult.toolCalls.length !== toolResults.length) {
            this.logger.warn(`[appendToolResultsToMessages] Mismatch: ${turnResult.toolCalls.length} toolCalls but ${toolResults.length} results`);
          }
          messages = this.toolMessageAssemblerService.appendToolResultsToMessages(
            modelMessages,
            turnResult.toolCalls,
            toolResults,
            turnResult.reasoningContent,
          );
          
          this.logger.log(`[AI Stream] Messages updated, preparing for next turn`);

          turnCount++;
          this.logger.log(`Handler ${handlerKey} completed turn ${turnCount} with ${turnResult.toolCalls.length} tool calls`);
        }
      }

      if (turnCount >= maxTurns) {
        this.logger.warn(`Handler ${handlerKey} reached max turns (${maxTurns}), stopping`);
        // 达到多轮上限按 length 处理，便于前端提示“继续”
        buffer.finishReason = 'length';
      }

      await this.sessionStreamFinalizerService.finalizeSuccess(
        handler,
        () => this.writeSection(handler),
      );
      roundStatus = 'completed';

    } catch (error) {
      const processingError = error instanceof Error ? error : new Error(String(error));
      roundErrorMessage = processingError.message;
      // 区分是用户主动停止导致的错误还是真正的错误
      if (handler.stopped && (processingError.message?.includes('abort') || processingError.message?.includes('Abort'))) {
        await this.sessionStreamFinalizerService.finalizeAbort(
          handler,
          () => this.writeSection(handler),
        );
        roundStatus = 'aborted';
      } else {
        await this.sessionStreamFinalizerService.finalizeError(
          handler,
          processingError,
          () => this.writeSection(handler),
        );
        roundStatus = 'failed';
      }
    } finally {
      if (customMemoryEngineEnabled) {
        await this.sessionMemoryEngineService.sendRoundResult({
          sessionId,
          contextPath,
          seq,
          endpoint: memoryEngineEndpoint,
          roundId,
          startedAt: roundStartedAt,
          endedAt: new Date().toISOString(),
          status: roundStatus,
          finishReason: buffer.finishReason
            || (roundStatus === 'failed' ? 'error' : roundStatus === 'aborted' ? 'abort' : 'stop'),
          errorMessage: roundErrorMessage,
          transform: roundTransformSnapshot,
        });
      }

      await this.sessionStreamFinalizerService.finalizeDone(handler, () => {
        this.handlers.delete(handlerKey);
      });
    }
  }

  /**
   * 处理单轮 AI 流
   * 按照 message_state.md 状态转换表处理 section
   * @returns 是否包含工具调用
   */
  private async processSingleTurn(
    handler: HandlerInstance,
    stream: any,
    messages: any[],
  ): Promise<
    { type: 'completed'; finishReason?: string }
    | { type: 'tool_calls'; toolCalls: ToolCall[]; reasoningContent?: string }
  > {
    // tool_calls 的 index 在每轮流中都会从 0 重新编号。
    // 这里必须按“轮次”清空进度，否则会把上一轮 index_N 的参数前缀
    // 误判为本轮已发送内容，导致 append 增量丢失首字符（常见是开头的 '{'）。
    handler.buffer.toolArgProgress.clear();

    const currentToolCalls = new Map<string, ToolCall>();
    let turnReasoningContent = '';

    this.logger.log(`[AI Stream] ====== START processSingleTurn, subscriberCount=${handler.subscribers.size} ======`);

    const finishReason = await this.sessionTurnStreamRunnerService.run({
      stream,
      handler,
      currentToolCalls,
      logger: this.logger,
      handleReasoning: async (targetHandler, reasoningContent) => {
        turnReasoningContent += reasoningContent;
        await this.handleReasoning(targetHandler, reasoningContent);
      },
      handleToolCall: (targetHandler, tc, toolCalls) => this.handleToolCall(targetHandler, tc, toolCalls),
      handleContent: (targetHandler, content) => this.handleContent(targetHandler, content),
    });

    const { hasAnyToolCalls, toolCallsToExecute } = await this.sessionTurnToolCallService.resolveToolCallsAfterStream(
      handler,
      currentToolCalls,
      this.logger,
      (subSeq, data) => this.sendCreateEvent(handler, subSeq, 'tool', data),
      (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
    );

    const toolCallTurnResult = this.sessionTurnToolCallService.finalizeToolCallTurnResult(
      hasAnyToolCalls,
      currentToolCalls,
      toolCallsToExecute,
      this.logger,
    );
    if (toolCallTurnResult.shouldReturnToolCalls) {
      return {
        type: 'tool_calls',
        toolCalls: toolCallTurnResult.toolCalls,
        reasoningContent: turnReasoningContent || undefined,
      };
    }

    this.logger.log(`[AI Stream] ====== END processSingleTurn completed ======`);
    return { type: 'completed', finishReason };
  }

  /**
   * 处理 reasoning 内容
   * 状态转换：任何状态 → reasoning
   */
  private async handleReasoning(handler: HandlerInstance, reasoningContent: string): Promise<void> {
    const result = await this.upsertTextSection(handler, 'reasoning', reasoningContent, '[handleReasoning]');
    if (result.action === 'created' && result.subSeq !== undefined) {
      this.sendCreateEvent(handler, result.subSeq, 'reasoning', {
        reasoning: reasoningContent,
      });
      return;
    }

    if (result.action === 'appended' && result.subSeq !== undefined) {
      this.sendAppendEvent(handler, result.subSeq, {
        reasoning: reasoningContent,
      });
    }
  }

  /**
   * 处理 content 内容
   * 状态转换：任何状态 → content
   */
  private async handleContent(handler: HandlerInstance, content: string): Promise<void> {
    const result = await this.upsertTextSection(handler, 'content', content, '[handleContent]');
    if (result.action === 'created' && result.subSeq !== undefined) {
      this.sendCreateEvent(handler, result.subSeq, 'content', {
        content,
      });
      return;
    }

    if (result.action === 'appended' && result.subSeq !== undefined) {
      this.sendAppendEvent(handler, result.subSeq, {
        content,
      });
    }
  }

  private async upsertTextSection(
    handler: HandlerInstance,
    type: 'reasoning' | 'content',
    chunkText: string,
    logScope: string,
  ): Promise<TextSectionUpsertResult> {
    return this.sectionLifecycleService.upsertTextSection(
      this.toSectionLifecycleHandler(handler),
      type,
      chunkText,
      (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
      this.logger,
      logScope,
    );
  }

  /**
   * 处理 toolcall
   * 状态转换：任何状态 → tool
   * 创建 tool section (completed=false) 累积参数，参数完整后执行工具并更新为 completed=true
   */
  private async handleToolCall(
    handler: HandlerInstance,
    tc: any,
    currentToolCalls: Map<string, ToolCall>
  ): Promise<void> {
    const { buffer, sessionId, seq, contextPath } = handler;

    // 使用 index 仅用于流片段合并阶段，获取收集到的 toolCall
    const tempKey = `index_${tc.index}`;
    const toolCall = currentToolCalls.get(tempKey);
    if (!toolCall) return;

    const {
      fullArgs,
      previousArgsReady,
      incrementalArgs,
      currentArgsReady,
      toolCallId,
      tempKey: analyzedTempKey,
    } = this.sessionToolCallArgsService.analyzeToolCallArgs(
      toolCall as any,
      tc,
      buffer.toolArgProgress.get(tempKey) || '',
    );
    buffer.toolArgProgress.set(tempKey, fullArgs);

    // 允许在 tool_call_id 未到达时就开始流式输出参数。
    // 无 id 阶段使用 tempKey 关联；id 到达后迁移为 tool_call_id，避免重复建 section。
    // 如果已经执行过，跳过
    if (this.sessionToolCallArgsService.shouldSkipAlreadyExecuted(buffer.executedTools, analyzedTempKey, toolCallId)) {
      this.logger.debug(`[handleToolCall] Tool ${toolCall.function.name} already executed, skipping`);
      return;
    }

    const upsertResult = await this.upsertToolSection(
      handler,
      analyzedTempKey,
      toolCallId,
      toolCall.function.name,
      fullArgs,
      currentArgsReady,
    );

    if (upsertResult.action === 'created') {
      this.logger.log(`[handleToolCall] Created tool section subSeq=${upsertResult.subSeq} for ${toolCall.function.name} (key=${upsertResult.pendingKey})`);
      this.sendCreateEvent(handler, upsertResult.subSeq, 'tool', {
        toolname: toolCall.function.name,
        toolargs: '',
        argsReady: false,
        tool_execution_state: toolCallId ? 'wait' : undefined,
      });
    } else {
      this.logger.log(`[handleToolCall] Updated tool section subSeq=${upsertResult.subSeq} with args (key=${upsertResult.pendingKey}, incremental=${incrementalArgs.length}, total=${fullArgs.length})`);
    }

    if (incrementalArgs) {
      this.sendAppendEvent(handler, upsertResult.subSeq, {
        toolargs: incrementalArgs,
      });
    }

    if (!previousArgsReady && currentArgsReady) {
      if (toolCallId) {
        const toolDefinition = this.toolRegistry.getDefinition(toolCall.function.name, sessionId);
        const shouldPublishSessionInvoke = toolDefinition?.function.group?.startsWith('embedded_session_tool:');
        if (shouldPublishSessionInvoke) {
          this.embeddedToolInvocationHubService.publish({
            session_id: sessionId,
            context_path: contextPath,
            seq,
            sub_seq: upsertResult.subSeq,
            call_id: toolCallId,
            tool_name: toolCall.function.name,
            args: this.parseToolArguments(fullArgs) || {},
          });
        }

        this.toolStreamHubService.ensureStream({
          sessionId,
          contextPath,
          seq,
          subSeq: upsertResult.subSeq,
          toolName: toolCall.function.name,
        });
        if (this.shouldEmitGenericToolViewSnapshot(toolCall.function.name)) {
          this.toolStreamHubService.publishViewSnapshot(
            sessionId,
            contextPath,
            seq,
            upsertResult.subSeq,
            {
              version: 1,
              mime: 'text/plain',
              content: this.buildToolArgsViewSnapshotContent(toolCall.function.name, fullArgs),
              meta: {
                stage: 'args_ready',
                tool_call_id: toolCallId,
              },
            },
          );
        }
      }

      if (upsertResult.action === 'created') {
        await this.messageService.updateSectionContent(sessionId, seq, contextPath, upsertResult.subSeq, {
          argsReady: true,
          lastChunkIndex: buffer.chunkIndex,
        });
      }

      this.sendUpdateEvent(handler, upsertResult.subSeq, {
        toolargs: fullArgs,
        argsReady: true,
        tool_call_id: toolCallId,
      });
    }
  }

  private async upsertToolSection(
    handler: HandlerInstance,
    tempKey: string,
    toolCallId: string | undefined,
    toolName: string,
    fullArgs: string,
    currentArgsReady: boolean,
  ): Promise<ToolSectionUpsertResult> {
    return this.sectionLifecycleService.upsertToolSection(
      this.toSectionLifecycleHandler(handler),
      {
        tempKey,
        toolCallId,
        toolName,
        fullArgs,
        currentArgsReady,
      },
      (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
    );
  }

  /**
   * 执行工具并更新 tool section
   * 包含状态推送和工具组上下文管理
   */
  private async executeToolAndUpdateSection(
    handler: HandlerInstance,
    toolCall: ToolCall,
    toolCallId: string  // 使用 tool_call_id 作为 key
  ): Promise<void> {
    const { buffer, sessionId, seq, contextPath } = handler;

    const executionStart = this.toolExecutionSessionStateService.beginExecution({
      stopped: handler.stopped,
      toolCallId,
      buffer,
    });
    if (!executionStart.proceed) {
      if (executionStart.reason === 'already-executed') {
        this.logger.debug(`[executeToolAndUpdateSection] Tool call ${toolCallId} already executed, skipping`);
      } else if (executionStart.reason === 'stopped') {
        this.logger.log(`[executeToolAndUpdateSection] Handler stopped by user before execution, skipping`);
      } else {
        this.logger.error(`[executeToolAndUpdateSection] Cannot find tool section for toolCallId=${toolCallId}`);
      }
      return;
    }
    const toolSubSeq = executionStart.toolSubSeq;

    this.logger.log(`[executeToolAndUpdateSection] Executing tool ${toolCall.function.name}, toolCallId=${toolCallId}`);

    let runtimeResult: { result: Promise<ToolResult>; controller?: { sendDynamicInput: (data: any) => void | Promise<void>; abort: () => void } };
    try {
      runtimeResult = await this.toolExecutionRuntimeService.execute(
        {
          sessionId,
          contextPath,
          seq,
          toolSubSeq,
          toolCallId,
          toolCall,
          currentConnectedObjectId: handler.currentConnectedObjectId,
          abortSignal: handler.abortController.signal,
        },
        (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
      );
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `[executeToolAndUpdateSection] Runtime execution preparation failed: ${errorMessage}`,
      );
      await this.persistToolFailure(handler, toolSubSeq, toolCallId, errorMessage, 0);
      return;
    }

    try {
      // ★ 如果工具有控制器（支持交互式输入），立即保存到 handler
      // 必须在 await resultPromise 之前保存，否则前端在收到 'running' 状态后发送输入会找不到控制器
      const controllerBinding = this.toolExecutionSessionStateService.bindController({
        toolCallId,
        toolSubSeq,
        controller: runtimeResult.controller,
      });
      if (controllerBinding) {
        handler.activeToolControllers.set(toolSubSeq, controllerBinding);
        this.logger.log(`[executeToolAndUpdateSection] Controller saved for tool (callId=${toolCallId}, subSeq=${toolSubSeq})`);
      }

      const result = await runtimeResult.result;

      await this.maybeRefreshSessionTitleFromToolResult(handler, toolCall.function.name, result);

      const settlement = await this.toolResultSettlementService.settle(
        {
          sessionId,
          contextPath,
          seq,
          subSeq: toolSubSeq,
          toolName: toolCall.function.name,
          toolCallId,
          result,
          lastChunkIndex: buffer.chunkIndex,
          shouldEmitGenericSnapshot: this.shouldEmitGenericToolViewSnapshot(toolCall.function.name),
        },
        (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
      );

      buffer.toolResponses.set(toolCallId, settlement.serialized);
      buffer.toolExecutionStates.set(toolSubSeq, settlement.newState);

      this.logger.log(`[executeToolAndUpdateSection] Updated tool section subSeq=${toolSubSeq} with result (toolCallId=${toolCallId})`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `[executeToolAndUpdateSection] Tool execution failed: ${errorMessage}`,
      );
      await this.persistToolFailure(handler, toolSubSeq, toolCallId, errorMessage);
    } finally {
      this.toolExecutionSessionStateService.finalizeExecution({
        buffer,
        toolSubSeq,
        activeToolControllers: handler.activeToolControllers,
      });
    }
  }

  private async persistToolFailure(
    handler: HandlerInstance,
    toolSubSeq: number,
    toolCallId: string,
    errorMessage: string,
    executionTime: number = 0,
  ): Promise<void> {
    const { buffer, sessionId, seq, contextPath } = handler;
    const fallbackRsp = { error: errorMessage };

    await this.messageService.updateSectionContent(sessionId, seq, contextPath, toolSubSeq, {
      toolrsp: JSON.stringify(fallbackRsp),
      toolExecutionState: 'error',
      error: errorMessage,
      completed: true,
      lastChunkIndex: buffer.chunkIndex,
    });

    this.sendUpdateEvent(handler, toolSubSeq, {
      toolrsp: JSON.stringify(fallbackRsp),
      tool_execution_state: 'error',
      error: errorMessage,
      completed: true,
    });

    buffer.toolResponses.set(toolCallId, JSON.stringify({
      success: false,
      error: errorMessage,
      executionTime,
    }));
    buffer.toolExecutionStates.set(toolSubSeq, 'error');
  }

  private async maybeRefreshSessionTitleFromToolResult(
    handler: HandlerInstance,
    toolName: string,
    result: ToolResult,
  ): Promise<void> {
    if (toolName !== 'context_target_update' || !result.success) {
      return;
    }

    const data = (result.data || {}) as ContextTargetUpdateResultData;
    const contextPath = typeof data.contextPath === 'string' ? data.contextPath : handler.contextPath;
    const target = typeof data.target === 'string' ? data.target : '';
    if (!target) {
      return;
    }

    const nextTitle = await this.sessionTitleService.updateTitleFromContextTarget(
      handler.sessionId,
      contextPath,
      target,
      handler,
    );
    if (!nextTitle) {
      return;
    }

    this.sendTitleEvent(handler, nextTitle);
  }

  private sendTitleEvent(handler: HandlerInstance, title: string): void {
    const chunk: StreamChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'title',
      data: { title },
    };

    handler.subscribers.forEach((cb) => cb(chunk));
    this.pushChunkHistory(handler, chunk);
    handler.buffer.chunkIndex++;
  }

  private pushChunkHistory(handler: HandlerInstance, chunk: StreamChunk): void {
    handler.chunkHistory.push(chunk);
    if (handler.chunkHistory.length > this.maxChunkHistorySize) {
      handler.chunkHistory.splice(0, handler.chunkHistory.length - this.maxChunkHistorySize);
    }
  }

  /**
   * 闭合当前 section
   */
  private async closeCurrentSection(handler: HandlerInstance): Promise<void> {
    await this.sectionLifecycleService.closeCurrentSection(
      this.toSectionLifecycleHandler(handler),
      (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
    );
  }

  /**
   * 发送 create 事件
   */
  private sendCreateEvent(
    handler: HandlerInstance,
    subSeq: number,
    type: 'reasoning' | 'content' | 'tool',
    initialData: {
      reasoning?: string;
      content?: string;
      toolname?: string;
      toolargs?: string;
      argsReady?: boolean;
      tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
      error?: string;
      completed?: boolean;
    }
  ): void {
    const chunk: StreamChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'create',
      data: {
        subSeq,
        type,
        completed: false,  // 默认值
        ...initialData,    // 允许调用者覆盖 completed
      },
    };

    handler.subscribers.forEach(cb => cb(chunk));
    this.pushChunkHistory(handler, chunk);
    handler.buffer.chunkIndex++;
    this.logger.log(`[sendCreateEvent] Sent: subSeq=${subSeq}, type=${type}, chunkIndex=${handler.buffer.chunkIndex}`);
  }

  /**
   * 发送 append 事件
   */
  private sendAppendEvent(
    handler: HandlerInstance,
    subSeq: number,
    data: {
      reasoning?: string;
      content?: string;
      toolargs?: string;
      argsReady?: boolean;
      toolrsp?: string;
    }
  ): void {
    const chunk: StreamChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'append',
      data: {
        subSeq,
        ...data,
      },
    };

    handler.subscribers.forEach(cb => cb(chunk));
    this.pushChunkHistory(handler, chunk);
    handler.buffer.chunkIndex++;
  }

  /**
   * 发送 update 事件
   */
  private sendUpdateEvent(
    handler: HandlerInstance,
    subSeq: number,
    data: {
      completed?: boolean;
      toolargs?: string;
      argsReady?: boolean;
      tool_call_id?: string;
      toolrsp?: string;
      tool_execution_state?: 'wait' | 'running' | 'error' | 'completed';
      error?: string;
    }
  ): void {
    const chunk: StreamChunk = {
      chunkIndex: handler.buffer.chunkIndex + 1,
      eventType: 'update',
      data: {
        subSeq,
        ...data,
      },
    };

    handler.subscribers.forEach(cb => cb(chunk));
    this.pushChunkHistory(handler, chunk);
    handler.buffer.chunkIndex++;
    this.logger.log(`[sendUpdateEvent] Sent: subSeq=${subSeq}, completed=${data.completed || false}, chunkIndex=${handler.buffer.chunkIndex}`);
  }

  /**
   * 检查字符串是否为有效 JSON
   */
  private isValidJson(str: string): boolean {
    try {
      JSON.parse(str);
      return true;
    } catch {
      return false;
    }
  }

  private shouldEmitGenericToolViewSnapshot(toolName: string): boolean {
    return this.toolPolicyService.shouldEmitGenericToolViewSnapshot(toolName);
  }

  private buildToolArgsViewSnapshotContent(toolName: string, argsJson: string): string {
    return [
      `tool: ${toolName}`,
      'stage: args_ready',
      '',
      argsJson,
    ].join('\n');
  }

  private parseToolArguments(argumentsJson: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(argumentsJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private normalizeContextPath(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    if (trimmed === '/') {
      return '/';
    }

    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  private buildExecutionKeysForTool(handler: HandlerInstance, tool: ToolCall): string[] {
    const toolName = tool.function.name;
    const definition = this.toolRegistry.getDefinition(toolName, handler.sessionId);
    const groupName = definition?.function.group || 'default';
    const fallbackGroupKey = `group:${handler.sessionId}:${handler.contextPath}:${groupName}`;
    const parsedArgs = this.parseToolArguments(tool.function.arguments);

    // 这些工具会直接修改共享会话状态，保持串行可避免写冲突。
    const serializedToolNames = new Set([
      'ssh_switch',
      'context_target_update',
      'focus_update',
      'memory_summarize_to_section',
    ]);

    if (serializedToolNames.has(toolName)) {
      return [fallbackGroupKey];
    }

    if (toolName === 'sub_agent') {
      const action = typeof parsedArgs?.action === 'string' ? parsedArgs.action.trim() : '';
      if (action === 'launch') {
        return [`call:${tool.id}`];
      }

      const targetPath = this.normalizeContextPath(parsedArgs?.context_path) || handler.contextPath;
      return [`ctx:${handler.sessionId}:${targetPath}`];
    }

    if (toolName.startsWith('ssh_')) {
      const argEnvId = typeof parsedArgs?.envId === 'string'
        ? parsedArgs.envId.trim()
        : typeof parsedArgs?.ssh_environment_id === 'string'
          ? parsedArgs.ssh_environment_id.trim()
          : '';

      // ssh_execute/ssh_upload_request 是执行/交互型工具，默认按 call 并行。
      if (toolName === 'ssh_execute' || toolName === 'ssh_upload_request') {
        return [`call:${tool.id}`];
      }

      if (argEnvId) {
        return [`ssh-env:${argEnvId}`];
      }
    }

    // 默认按 call 并行，避免被 group 粗粒度串行化。
    return [`call:${tool.id}`];
  }

  /**
   * 执行工具调用
   */
  private async executeTools(
    handler: HandlerInstance,
    toolCalls: ToolCall[],
  ): Promise<Array<{ callId: string; result: ToolResult }>> {
    return this.toolExecutionCoordinatorService.executeTools(handler, toolCalls, {
      logger: this.logger,
      ensureToolSection: async (tool, callId) => this.sectionLifecycleService.ensureToolSectionForExecution(
        this.toSectionLifecycleHandler(handler),
        callId,
        tool.function.name,
        tool.function.arguments,
      ),
      onToolSectionCreated: (tool, subSeq) => {
        this.sendCreateEvent(handler, subSeq, 'tool', {
          toolname: tool.function.name,
          toolargs: tool.function.arguments,
          argsReady: true,
          tool_execution_state: 'wait',
        });
      },
      executeTool: async (tool, callId) => this.executeToolAndUpdateSection(handler, tool, callId),
      getExecutionKeys: (tool) => this.buildExecutionKeysForTool(handler, tool),
      resolveToolResult: (callId, toolResponses) =>
        this.toolMessageAssemblerService.resolveToolResult(callId, toolResponses),
    });
  }

  /**
   * 获取生成的标题
   * 优先从内存获取，否则从数据库读取
   */
  async getGeneratedTitle(sessionId: string, seq: number = 1): Promise<string | undefined> {
    return this.sessionTitleService.getGeneratedTitle(sessionId, seq, this.handlers as Map<string, { generatedTitle?: string }>);
  }

  /**
   * 写入最终 section（流结束时调用）
   * 根据当前状态闭合 section
   */
  private async writeSection(
    handler: HandlerInstance,
  ): Promise<void> {
    await this.sectionLifecycleService.finalizeOnStreamEnd(
      this.toSectionLifecycleHandler(handler),
      (subSeq, data) => this.sendUpdateEvent(handler, subSeq, data),
      this.logger,
    );
  }

  private toSectionLifecycleHandler(handler: HandlerInstance): SectionLifecycleHandler {
    return {
      sessionId: handler.sessionId,
      seq: handler.seq,
      contextPath: handler.contextPath,
      buffer: handler.buffer,
    };
  }

  /**
   * 构建消息历史
   */
  private async buildMessages(
    sessionId: string,
    contextPath: string,
    currentSeq: number,
    userContent: string,
    images?: string[],
    clientContext?: ClientContextPayload,
    currentConnectedObjectId?: string,
  ): Promise<any[]> {
    return this.contextAssemblyService.buildMessages(
      sessionId,
      contextPath,
      currentSeq,
      userContent,
      images,
      clientContext,
      currentConnectedObjectId,
    );
  }

  private async buildModelMessagesForTurn(
    handler: HandlerInstance,
    currentMessages: any[],
    userContent: string,
    images: string[] | undefined,
    customMemoryEngineEnabled: boolean,
    endpoint: string,
    options: {
      applyTransform: boolean;
      roundId: string;
      roundStartedAt: string;
    },
  ): Promise<{ messages: any[]; roundTransformSnapshot?: RoundMemoryTransformSnapshot }> {
    if (!customMemoryEngineEnabled || !options.applyTransform) {
      return { messages: currentMessages };
    }

    const transformInput = await this.contextAssemblyService.buildMemoryEngineTransformInput(
      handler.sessionId,
      handler.contextPath,
      handler.seq,
      userContent,
      images,
      handler.clientContext,
      handler.currentConnectedObjectId,
    );

    const currentUserSignature = JSON.stringify(transformInput.fixedMessages.currentUserMessage);
    const currentUserIndex = (() => {
      for (let i = currentMessages.length - 1; i >= 0; i--) {
        if (JSON.stringify(currentMessages[i]) === currentUserSignature) {
          return i;
        }
      }
      return -1;
    })();

    const requestMessages = [
      ...(transformInput.fixedMessages.systemMessage ? [transformInput.fixedMessages.systemMessage] : []),
      ...(transformInput.fixedMessages.contextEnvironmentMessage
        ? [transformInput.fixedMessages.contextEnvironmentMessage]
        : []),
      transformInput.fixedMessages.currentUserMessage,
    ];

    const toolResponseMessages = currentUserIndex >= 0
      ? currentMessages.slice(currentUserIndex + 1)
      : [];

    const transformed = await this.sessionMemoryEngineService.transformRequest({
      sessionId: handler.sessionId,
      contextPath: handler.contextPath,
      anchor: {
        seq: handler.seq,
        subSeq: handler.buffer.currentSubSeq ?? 0,
      },
      roundId: options.roundId,
      roundStartedAt: options.roundStartedAt,
      endpoint,
      requestMessages,
      modelContextWindowTokens: transformInput.modelContextWindowTokens,
      fixedAnchors: transformInput.fixedMessages,
    });

    return {
      messages: this.applyReasoningContentFeedback([
        ...transformed.messages,
        ...toolResponseMessages,
      ]),
      roundTransformSnapshot: {
        applied: true,
        summary: transformed.summary,
        pluginContext: transformed.pluginContext ?? null,
        systemPrompt: transformInput.fixedMessages.systemMessage?.content ?? '',
        contextEnvironment: transformInput.fixedMessages.contextEnvironmentMessage?.content ?? '',
      },
    };
  }

  /**
   * 停止 Handler 处理
   * 设置停止标志并中止模型请求，让 processAiStream 自己处理后续逻辑
   */
  async stopHandler(
    sessionId: string,
    contextPath: string,
    seq: number,
  ): Promise<boolean> {
    const handlerKey = `${sessionId}:${contextPath}:${seq}`;
    const handler = this.handlers.get(handlerKey);

    if (!handler) {
      this.logger.warn(`Stop handler requested but handler not found: ${handlerKey}`);
      return false;
    }

    if (handler.completed) {
      this.logger.warn(`Stop handler requested but handler already completed: ${handlerKey}`);
      return false;
    }

    this.logger.log(`Stopping handler for ${handlerKey}`);

    // 1. 设置停止标志（让 processAiStream 优雅退出）
    handler.stopped = true;

    // 1.1 中止所有活跃工具控制器，避免并发工具遗漏 abort。
    for (const controller of handler.activeToolControllers.values()) {
      try {
        controller.abort();
      } catch (error) {
        this.logger.warn(
          `Failed to abort tool controller for ${handlerKey}: ${
            (error as Error)?.message || String(error)
          }`,
        );
      }
    }

    // 2. 中止模型请求（触发 stream 异常或结束）
    handler.abortController.abort();

    // 不再直接发送 done 事件，由 processAiStream 统一处理
    this.logger.log(`Handler ${handlerKey} stop signal sent`);
    return true;
  }

  /**
   * 处理 tool-input 输入原语（text/resize）并路由到正在执行的工具控制器。
   */
  async handleToolInput(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    input: unknown,
  ): Promise<void> {
    const handlerKey = `${sessionId}:${contextPath}:${seq}`;
    const handler = this.handlers.get(handlerKey);
    
    if (!handler) {
      throw new NotFoundException('TOOL_INPUT_HANDLER_NOT_FOUND');
    }

    const { controller, toolName } = await this.toolInputSessionService.resolveActiveInputTarget({
      handler,
      sessionId,
      contextPath,
      seq,
      subSeq,
    });

    await this.toolInputDispatchService.dispatch({
      sessionId,
      contextPath,
      seq,
      subSeq,
      toolName,
      input,
      controller,
    });
  }

  /**
   * 兼容旧接口，转发到新的 tool-input 处理。
   */
  async handleInteractiveInput(
    sessionId: string,
    contextPath: string,
    seq: number,
    subSeq: number,
    input: unknown,
  ): Promise<void> {
    await this.handleToolInput(sessionId, contextPath, seq, subSeq, input);
  }

}
