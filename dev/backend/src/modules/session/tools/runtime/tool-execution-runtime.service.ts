import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Session } from '../../entities/session.entity';
import { SshEnvironment } from '../../../ssh/entities/ssh-environment.entity';
import { ToolExecutionController, ToolExecutionStatus, ToolResult, ToolViewSnapshotPayload } from '..';
import { ToolExecutorService } from '../tool-executor.service';
import { ToolRegistryService } from '../tool-registry.service';
import { ToolContextStoreService } from './tool-context-store.service';
import { ToolStatusEmitterService } from './tool-status-emitter.service';
import { ToolStreamHubService } from './tool-stream-hub.service';

export interface ToolExecutionRuntimeInput {
  sessionId: string;
  contextPath: string;
  seq: number;
  toolSubSeq: number;
  toolCallId: string;
  currentConnectedObjectId?: string;
  toolCall: {
    function: {
      name: string;
    };
  };
  abortSignal: AbortSignal;
}

@Injectable()
export class ToolExecutionRuntimeService {
  private readonly logger = new Logger(ToolExecutionRuntimeService.name);

  constructor(
    private readonly toolRegistry: ToolRegistryService,
    private readonly toolExecutor: ToolExecutorService,
    private readonly toolContextStoreService: ToolContextStoreService,
    private readonly toolStatusEmitterService: ToolStatusEmitterService,
    private readonly toolStreamHubService: ToolStreamHubService,
    @InjectRepository(Session)
    private readonly sessionRepository: Repository<Session>,
    @InjectRepository(SshEnvironment)
    private readonly sshEnvironmentRepository: Repository<SshEnvironment>,
  ) {}

  async execute(
    input: ToolExecutionRuntimeInput,
    sendUpdate: (subSeq: number, data: Record<string, any>) => void,
  ): Promise<{ result: Promise<ToolResult>; controller?: ToolExecutionController }> {
    const { sessionId, contextPath, seq, toolSubSeq, toolCallId, toolCall, currentConnectedObjectId, abortSignal } = input;

    const toolDef = this.toolRegistry.getDefinition(toolCall.function.name, sessionId);
    if (!toolDef) {
      throw new Error(`Tool definition not found for ${toolCall.function.name}`);
    }
    const groupName = toolDef.function.group;

    const toolContextData = await this.toolContextStoreService.load(sessionId, contextPath, groupName);

    const sessionOwner = await this.sessionRepository.findOne({
      where: { id: sessionId },
      select: ['id', 'userId', 'sshEnvironmentId'],
    });
    if (sessionOwner?.userId) {
      Object.assign(toolContextData, { userId: sessionOwner.userId });

      const hasCurrentSshEnv = typeof (toolContextData as { currentSshEnvId?: unknown }).currentSshEnvId === 'string'
        && String((toolContextData as { currentSshEnvId?: unknown }).currentSshEnvId).length > 0;

      if (!hasCurrentSshEnv) {
        const defaultSshEnvId = sessionOwner.sshEnvironmentId
          || (await this.resolveDefaultSshEnvironmentId(sessionOwner.userId));
        if (defaultSshEnvId) {
          Object.assign(toolContextData, { currentSshEnvId: defaultSshEnvId });
        }
      }
    }

    this.toolStreamHubService.ensureStream({
      sessionId,
      contextPath,
      seq,
      subSeq: toolSubSeq,
      toolName: toolCall.function.name,
    });

    const handleOutputStream = (outputChunk: string) => {
      this.logger.debug(
        `[execute] Tool output chunk: ${outputChunk.substring(0, 100)}...`,
      );

      if (outputChunk.startsWith('[STDERR] ')) {
        this.toolStreamHubService.appendOutput(
          sessionId,
          contextPath,
          seq,
          toolSubSeq,
          outputChunk.slice('[STDERR] '.length),
          'stderr',
        );
        return;
      }

      this.toolStreamHubService.appendOutput(
        sessionId,
        contextPath,
        seq,
        toolSubSeq,
        outputChunk,
        'stdout',
      );
    };

    const { result: resultPromise, controller } = await this.toolExecutor.executeSingle(
      input.toolCall as any,
      {
        sessionId,
        contextPath,
        seq,
        toolCallId,
        toolName: toolCall.function.name,
        currentConnectedObjectId,
        data: toolContextData,
      },
      (status: ToolExecutionStatus, returnedGroupName: string, changedData) => {
        this.toolStatusEmitterService.emit(
          {
            sessionId,
            contextPath,
            seq,
            toolSubSeq,
            status,
          },
          sendUpdate,
        );

        if (changedData !== null && changedData !== undefined) {
          this.toolContextStoreService.save(sessionId, contextPath, returnedGroupName, changedData).catch((error) => {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.error(`[execute] Failed to save tool context: ${message}`);
          });
        }
      },
      handleOutputStream,
      (snapshot: ToolViewSnapshotPayload) => {
        if (snapshot.feature === 'tool_invocation') {
          this.toolStreamHubService.publishToolInvocation(
            sessionId,
            contextPath,
            seq,
            toolSubSeq,
            {
              callId: snapshot.callId,
              toolName: snapshot.toolName,
              args: snapshot.args,
              meta: snapshot.meta,
            },
          );
          return;
        }

        this.toolStreamHubService.publishToolViewSnapshot(
          sessionId,
          contextPath,
          seq,
          toolSubSeq,
          snapshot,
        );
      },
      undefined,
      abortSignal,
    );

    return { result: resultPromise, controller };
  }

  private async resolveDefaultSshEnvironmentId(userId: string): Promise<string | null> {
    const env = await this.sshEnvironmentRepository.findOne({
      where: { ownerUserId: userId, isDefault: true },
      select: ['id'],
    });

    return env?.id ?? null;
  }
}
