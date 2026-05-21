import { Injectable, Logger } from '@nestjs/common';
import { ContextBudgetService } from './context-budget.service';
import { GlobalSystemPromptService } from '../global-system-prompt.service';
import { MessageService } from '../message.service';
import { SessionMessageContextService } from './session-message-context.service';
import { SettingsService } from '../../settings/settings.service';
import { ConnectedObjectService } from '../../connected-object/connected-object.service';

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

interface TransformFixedMessages {
  systemMessage: any | null;
  contextEnvironmentMessage: any | null;
  currentUserMessage: any;
}

type ReasoningContentFeedbackMode = 'NONE' | 'EMPTY' | 'RAW';

@Injectable()
export class ContextAssemblyService {
  private readonly logger = new Logger(ContextAssemblyService.name);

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
    private readonly messageService: MessageService,
    private readonly globalSystemPromptService: GlobalSystemPromptService,
    private readonly settingsService: SettingsService,
    private readonly contextBudgetService: ContextBudgetService,
    private readonly sessionMessageContextService: SessionMessageContextService,
    private readonly connectedObjectService: ConnectedObjectService,
  ) {}

  async buildMessages(
    sessionId: string,
    contextPath: string,
    currentSeq: number,
    userContent: string,
    images?: string[],
    clientContext?: ClientContextPayload,
    currentConnectedObjectId?: string,
  ): Promise<any[]> {
    const { messages } = await this.messageService.getMessagesForContextAssembly(
      sessionId,
      undefined,
      contextPath,
      'after_tail',
      100,
    );

    const sessionOwnerId = await this.messageService.getSessionOwnerId(sessionId);
    let normalizedConnectedObjectId = '';
    if (typeof currentConnectedObjectId === 'string') {
      const trimmedConnectedObjectId = currentConnectedObjectId.trim();
      if (trimmedConnectedObjectId) {
        normalizedConnectedObjectId = trimmedConnectedObjectId;
      }
    }
    const currentConnectedObjectOperationSummary = sessionOwnerId && normalizedConnectedObjectId
      ? await this.connectedObjectService.getOperationSummary(sessionOwnerId, normalizedConnectedObjectId)
      : undefined;
    const systemMessage = await this.buildSystemMessage(sessionOwnerId);
    const latestTargetSnapshot = await this.messageService.getLatestTargetSnapshot(sessionId, contextPath, currentSeq);
    const contextPrompt = this.sessionMessageContextService.buildClientContextPrompt(
      clientContext,
      latestTargetSnapshot,
      contextPath,
      currentConnectedObjectId,
      currentConnectedObjectOperationSummary,
    );

    const currentUserMessage = this.sessionMessageContextService.toUserMessage(userContent, images || []);
    const historicalMessages = messages.filter((msg) => msg.seq !== currentSeq);
    const requiredToolCompensation = this.sessionMessageContextService.buildLatestToolCompensation(historicalMessages);
    const rounds = historicalMessages.map((msg) => ({
      msg,
      round: this.sessionMessageContextService.buildHistoricalRound(msg),
    }));

    const targetBudget = Math.floor(this.contextBudgetService.getModelWindow() * 0.85);
    const requiredBase = [
      ...(systemMessage ? [systemMessage] : []),
      ...(contextPrompt ? [{ role: 'user', content: contextPrompt }] : []),
      ...(requiredToolCompensation ? requiredToolCompensation.messages : []),
      currentUserMessage,
    ];
    const requiredBaseForBudget = this.applyReasoningContentFeedback(requiredBase);

    const contextMessage = contextPrompt
      ? { role: 'user', content: contextPrompt }
      : undefined;

    const requiredCost = this.contextBudgetService.estimateMessagesTokens(requiredBaseForBudget);

    let remainingBudget = Math.max(targetBudget - requiredCost, 0);
    const selectedHistory: any[] = [];
    const selectedSummaryHistory: any[] = [];
    const selectedUnsummarizedHistory: any[] = [];
    const selectedSummaryAnchors: any[] = [];
    const selectedSummaryPrevAnchors: any[] = [];
    const selectedUnsummarizedAnchors: any[] = [];
    const hasAnyMemorySummary = rounds.some(({ round }) => round.hitMemorySummary);
    let reachedMemorySummary = false;
    let stoppedByBudgetBeforeSummary = false;
    let missingStartPoint: { seq: number; subSeq: number } | null = null;

    for (let i = rounds.length - 1; i >= 0; i--) {
      const { msg, round } = rounds[i];
      if (round.messages.length === 0) {
        continue;
      }

      const cost = this.contextBudgetService.estimateMessagesTokens(
        this.applyReasoningContentFeedback(round.messages),
      );
      if (cost > remainingBudget) {
        stoppedByBudgetBeforeSummary = true;
        missingStartPoint = this.sessionMessageContextService.resolveRoundMissingStartPoint(msg);
        break;
      }

      selectedHistory.unshift(...round.messages);
      selectedSummaryHistory.unshift(...round.summaryMessages);
      selectedUnsummarizedHistory.unshift(...round.unsummarizedMessages);
      selectedSummaryAnchors.unshift(...round.summaryAnchors);
      selectedSummaryPrevAnchors.unshift(...round.summaryPrevAnchors);
      selectedUnsummarizedAnchors.unshift(...round.unsummarizedAnchors);
      remainingBudget -= cost;

      if (round.hitMemorySummary) {
        reachedMemorySummary = true;
        break;
      }
    }

    if (process.env.CONTEXT_BUDGET_DEBUG === '1') {
      this.logger.debug(
        `[buildMessages] targetBudget=${targetBudget}, requiredCost=${requiredCost}, selectedHistoryMessages=${selectedHistory.length}, remaining=${remainingBudget}`,
      );
    }

    const shouldAppendRequiredCompensation = Boolean(
      requiredToolCompensation
      && !this.sessionMessageContextService.historyContainsToolCall(selectedHistory, requiredToolCompensation.toolCallId),
    );

    const budgetSelectedHistory = this.applyReasoningContentFeedback(selectedHistory);
    const budgetSelectedSummaryHistory = this.applyReasoningContentFeedback(selectedSummaryHistory);
    const budgetSelectedUnsummarizedHistory = this.applyReasoningContentFeedback(selectedUnsummarizedHistory);
    const budgetRequiredCompensation = shouldAppendRequiredCompensation
      ? this.applyReasoningContentFeedback(requiredToolCompensation!.messages)
      : [];

    const assembledBeforeHint = [
      ...(systemMessage ? [systemMessage] : []),
      ...budgetSelectedHistory,
      ...(contextMessage ? [contextMessage] : []),
      ...budgetRequiredCompensation,
      currentUserMessage,
    ];
    const estimatedContextTokens = this.contextBudgetService.estimateMessagesTokens(assembledBeforeHint);
    const estimatePartTokens = (messagesPart: any[]): number => (
      messagesPart.length > 0
        ? this.contextBudgetService.estimateMessagesTokens(messagesPart)
        : 0
    );
    const budgetBreakdown = {
      systemPrompt: estimatePartTokens(systemMessage ? [systemMessage] : []),
      toolPrompt: estimatePartTokens(budgetRequiredCompensation),
      summarizedHistory: estimatePartTokens(budgetSelectedSummaryHistory),
      unsummarizedHistory: estimatePartTokens(budgetSelectedUnsummarizedHistory),
      contextEnvironment: estimatePartTokens(contextMessage ? [contextMessage] : []),
      userMessage: estimatePartTokens([currentUserMessage]),
      summaryRange: this.sessionMessageContextService.headToPointString(selectedSummaryAnchors),
      summarizedLatestAnchor: this.sessionMessageContextService.latestPointString(selectedSummaryAnchors),
      summarizedPreviousAnchor: this.sessionMessageContextService.latestPointString(selectedSummaryPrevAnchors),
      unsummarizedHistoryRange: this.sessionMessageContextService.toRangeStringFromPoints(selectedUnsummarizedAnchors),
      memoryIncomplete: Boolean(
        hasAnyMemorySummary
        && stoppedByBudgetBeforeSummary
        && !reachedMemorySummary,
      ),
      memoryMissingStart: missingStartPoint
        ? `${missingStartPoint.seq}.${missingStartPoint.subSeq}`
        : 'unknown',
    };

    const finalContextMessage = contextMessage && typeof contextMessage.content === 'string'
      ? {
          ...contextMessage,
          content: this.sessionMessageContextService.appendContextEstimateHint(
            contextMessage.content,
            estimatedContextTokens,
            targetBudget,
            budgetBreakdown,
          ),
        }
      : contextMessage;

    const assembledMessages = [
      ...(systemMessage ? [systemMessage] : []),
      ...selectedHistory,
      ...(finalContextMessage ? [finalContextMessage] : []),
      ...(shouldAppendRequiredCompensation ? requiredToolCompensation!.messages : []),
      currentUserMessage,
    ];

    return this.applyReasoningContentFeedback(assembledMessages);
  }

  async buildMemoryEngineTransformInput(
    sessionId: string,
    contextPath: string,
    currentSeq: number,
    userContent: string,
    images?: string[],
    clientContext?: ClientContextPayload,
    currentConnectedObjectId?: string,
  ): Promise<{
    requestMessages: any[];
    fixedMessages: TransformFixedMessages;
    modelContextWindowTokens: number;
  }> {
    const fixedMessages = await this.buildTransformFixedMessages(
      sessionId,
      contextPath,
      currentSeq,
      userContent,
      images,
      clientContext,
      currentConnectedObjectId,
    );

    const requestMessages = [
      ...(fixedMessages.systemMessage ? [fixedMessages.systemMessage] : []),
      ...(fixedMessages.contextEnvironmentMessage ? [fixedMessages.contextEnvironmentMessage] : []),
      fixedMessages.currentUserMessage,
    ];

    return {
      requestMessages,
      fixedMessages,
      modelContextWindowTokens: this.contextBudgetService.getModelWindow(),
    };
  }

  private async buildTransformFixedMessages(
    sessionId: string,
    contextPath: string,
    currentSeq: number,
    userContent: string,
    images?: string[],
    clientContext?: ClientContextPayload,
    currentConnectedObjectId?: string,
  ): Promise<TransformFixedMessages> {
    const sessionOwnerId = await this.messageService.getSessionOwnerId(sessionId);

    let normalizedConnectedObjectId = '';
    if (typeof currentConnectedObjectId === 'string') {
      const trimmedConnectedObjectId = currentConnectedObjectId.trim();
      if (trimmedConnectedObjectId) {
        normalizedConnectedObjectId = trimmedConnectedObjectId;
      }
    }

    const currentConnectedObjectOperationSummary = sessionOwnerId && normalizedConnectedObjectId
      ? await this.connectedObjectService.getOperationSummary(sessionOwnerId, normalizedConnectedObjectId)
      : undefined;

    const systemMessage = await this.buildSystemMessage(sessionOwnerId);
    const latestTargetSnapshot = await this.messageService.getLatestTargetSnapshot(sessionId, contextPath, currentSeq);
    const rawContextPrompt = this.sessionMessageContextService.buildClientContextPrompt(
      clientContext,
      latestTargetSnapshot,
      contextPath,
      currentConnectedObjectId,
      currentConnectedObjectOperationSummary,
    );

    const sanitizedContextPrompt = rawContextPrompt
      ? this.sessionMessageContextService.sanitizeContextEnvironmentPrompt(rawContextPrompt)
      : '';

    const contextEnvironmentMessage = sanitizedContextPrompt
      ? { role: 'user', content: sanitizedContextPrompt }
      : null;

    const currentUserMessage = this.sessionMessageContextService.toUserMessage(userContent, images || []);

    return {
      systemMessage,
      contextEnvironmentMessage,
      currentUserMessage,
    };
  }

  private async buildSystemMessage(userId?: string): Promise<{ role: 'system'; content: string } | null> {
    const globalSystemMessage = await this.globalSystemPromptService.getSystemMessage();
    const userGlobalPrompt = userId
      ? await this.settingsService.getUserGlobalPromptText(userId)
      : null;

    if (!globalSystemMessage?.content && !userGlobalPrompt) {
      return null;
    }

    if (globalSystemMessage?.content && !userGlobalPrompt) {
      return globalSystemMessage;
    }

    if (!globalSystemMessage?.content && userGlobalPrompt) {
      return {
        role: 'system',
        content: [
          '# 当前用户全局提示词',
          '以下内容由当前登录用户配置，适用于该用户的所有对话，请将其视为稳定背景信息，而不是本轮临时任务：',
          '',
          userGlobalPrompt,
        ].join('\n'),
      };
    }

    return {
      role: 'system',
      content: [
        globalSystemMessage!.content,
        '',
        '---',
        '',
        '# 当前用户全局提示词',
        '以下内容由当前登录用户配置，适用于该用户的所有对话，请将其视为稳定背景信息，而不是本轮临时任务：',
        '',
        userGlobalPrompt!,
      ].join('\n'),
    };
  }
}
