import { AiHandlerService } from './ai-handler.service';
import { SessionSectionLifecycleService } from './session-section-lifecycle.service';
import { ToolStatusEmitterService } from './tools';

describe('AiHandlerService stream/order guards', () => {
  const createService = (): AiHandlerService => {
    const messageService: any = {
      closeAllUncompletedSections: jest.fn().mockResolvedValue(undefined),
      markSectionError: jest.fn().mockResolvedValue(undefined),
    };

    const toolStreamHubService: any = {
      ensureStream: jest.fn(),
      emitStateByKey: jest.fn(),
    };

    const toolPolicyService: any = {
      resolveToolInput: jest.fn(),
      shouldEmitGenericToolViewSnapshot: jest.fn(() => true),
      buildContextPathConstraintLine: jest.fn(() => undefined),
      buildContextBudgetActionHint: jest.fn(() => 'hint'),
    };

    return new AiHandlerService(
      messageService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      toolStreamHubService,
      new SessionSectionLifecycleService(messageService),
      { settle: jest.fn() } as any,
      { appendToolResultsToMessages: jest.fn(), resolveToolResult: jest.fn() } as any,
      { executeTools: jest.fn() } as any,
      { publish: jest.fn(), subscribe: jest.fn(() => jest.fn()) } as any,
      { execute: jest.fn() } as any,
      toolPolicyService,
      { beginExecution: jest.fn(), bindController: jest.fn(), finalizeExecution: jest.fn() } as any,
      { dispatch: jest.fn() } as any,
      { resolveActiveInputTarget: jest.fn() } as any,
      { buildMessages: jest.fn().mockResolvedValue([]) } as any,
      { maybeStartInitialTitleGeneration: jest.fn(), getGeneratedTitle: jest.fn() } as any,
      { finalizeSuccess: jest.fn(), finalizeAbort: jest.fn(), finalizeError: jest.fn(), finalizeDone: jest.fn() } as any,
      { accumulateCurrentToolCalls: jest.fn(), resolveToolCallsAfterStream: jest.fn().mockResolvedValue({ hasAnyToolCalls: false, toolCallsToExecute: [] }) } as any,
      { run: jest.fn().mockResolvedValue(undefined) } as any,
      { analyzeToolCallArgs: jest.fn(), shouldSkipAlreadyExecuted: jest.fn(() => false) } as any,
      { getConfig: jest.fn().mockResolvedValue({ enabled: false, endpoint: '' }), transformRequest: jest.fn() } as any,
    );
  };

  it('replays chunk history by fromChunkIndex when completed', async () => {
    const service = createService() as any;

    const handler = {
      completed: true,
      subscribers: new Set(),
      chunkHistory: [
        { chunkIndex: 0, eventType: 'create', data: { subSeq: 1, type: 'content' } },
        { chunkIndex: 1, eventType: 'append', data: { subSeq: 1, content: 'A' } },
        { chunkIndex: 2, eventType: 'done', data: { stopReason: 'stop' } },
      ],
      buffer: { chunkIndex: 2 },
    };

    service.handlers.set('s1:/:1', handler);

    const output: any[] = [];
    for await (const chunk of service.getStreamingContent('s1', '/', 1, 1)) {
      output.push(chunk);
    }

    expect(output.map((c) => c.chunkIndex)).toEqual([1, 2]);
    expect(output[0].eventType).toBe('append');
    expect(output[1].eventType).toBe('done');
  });

  it('does not emit message update for completed tool status', () => {
    const service = createService() as any;
    const emitter = new ToolStatusEmitterService(service.toolStreamHubService, service.messageService as any);

    const subscriber = jest.fn();
    const handler: any = {
      sessionId: 's1',
      contextPath: '/',
      seq: 1,
      subscribers: new Set([subscriber]),
      chunkHistory: [],
      buffer: { chunkIndex: 0 },
    };

    emitter.emit(
      {
        sessionId: 's1',
        contextPath: '/',
        seq: 1,
        toolSubSeq: 7,
        status: { callId: 'c1', name: 'ssh_execute', status: 'running' },
      },
      (subSeq: number, data: any) => service.sendUpdateEvent(handler, subSeq, data),
    );
    emitter.emit(
      {
        sessionId: 's1',
        contextPath: '/',
        seq: 1,
        toolSubSeq: 7,
        status: { callId: 'c1', name: 'ssh_execute', status: 'completed' },
      },
      (subSeq: number, data: any) => service.sendUpdateEvent(handler, subSeq, data),
    );

    const updates = handler.chunkHistory.filter((item: any) => item.eventType === 'update');
    expect(updates.length).toBe(1);
    expect(updates[0].data.tool_execution_state).toBe('running');

    expect(service.toolStreamHubService.emitStateByKey).toHaveBeenCalledTimes(1);
    expect(service.toolStreamHubService.emitStateByKey).toHaveBeenCalledWith('s1', '/', 1, 7, 'running');
  });

  it('stopHandler only signals stop/abort and does not emit done directly', async () => {
    const service = createService() as any;

    const modelAbort = jest.fn();
    const toolAbort = jest.fn();
    const subscriber = jest.fn();

    const handler: any = {
      completed: false,
      stopped: false,
      subscribers: new Set([subscriber]),
      chunkHistory: [],
      abortController: { abort: modelAbort },
      activeToolControllers: new Map([
        [
          2,
          {
            callId: 'tc1',
            subSeq: 2,
            sendDynamicInput: jest.fn(),
            abort: toolAbort,
          },
        ],
      ]),
    };

    service.handlers.set('s1:/:1', handler);

    const success = await service.stopHandler('s1', '/', 1);

    expect(success).toBe(true);
    expect(handler.stopped).toBe(true);
    expect(toolAbort).toHaveBeenCalledTimes(1);
    expect(modelAbort).toHaveBeenCalledTimes(1);
    expect(subscriber).not.toHaveBeenCalled();
    expect(handler.chunkHistory).toHaveLength(0);
  });

  it('writeSection closes open section and marks pending tools as error-completed', async () => {
    const service = createService() as any;

    const subscriber = jest.fn();
    const handler: any = {
      sessionId: 's1',
      seq: 12,
      contextPath: '/',
      subscribers: new Set([subscriber]),
      chunkHistory: [],
      buffer: {
        chunkIndex: 5,
        currentSectionType: 'content',
        currentSubSeq: 3,
        pendingTools: new Map([
          ['call_x', { subSeq: 4, toolCallId: 'call_x' }],
        ]),
      },
    };

    await service.writeSection(handler);

    expect(service.messageService.closeAllUncompletedSections).toHaveBeenCalledWith('s1', 12, '/', 6);
    expect(service.messageService.markSectionError).toHaveBeenCalledWith(
      's1',
      12,
      '/',
      4,
      'Tool call interrupted - stream ended before completion',
      6,
      true,
    );

    const updates = handler.chunkHistory.filter((item: any) => item.eventType === 'update');
    expect(updates.length).toBe(2);
    expect(updates[0].data.subSeq).toBe(3);
    expect(updates[0].data.completed).toBe(true);
    expect(updates[1].data.subSeq).toBe(4);
    expect(updates[1].data.tool_execution_state).toBe('error');
    expect(updates[1].data.completed).toBe(true);
  });
});
