import { AiHandlerService } from './ai-handler.service';
import { ContextAssemblyService } from './context';
import { SessionSectionLifecycleService } from './session-section-lifecycle.service';
import { SessionMessageContextService } from './context';

describe('AiHandlerService context assembly', () => {
  const createService = (overrides?: {
    getMessages?: jest.Mock;
    getMessagesForContextAssembly?: jest.Mock;
    getSessionOwnerId?: jest.Mock;
    getLatestTargetSnapshot?: jest.Mock;
    getSystemMessage?: jest.Mock;
    getUserGlobalPromptText?: jest.Mock;
    estimateMessagesTokens?: jest.Mock;
    getModelWindow?: jest.Mock;
    trimContextPromptForBudget?: jest.Mock;
  }): AiHandlerService => {
    const getMessages = overrides?.getMessages || jest.fn().mockResolvedValue({ messages: [] });
    const messageService: any = {
      getMessages,
      getMessagesForContextAssembly:
        overrides?.getMessagesForContextAssembly
        || getMessages,
      getSessionOwnerId: overrides?.getSessionOwnerId || jest.fn().mockResolvedValue('u1'),
      getLatestTargetSnapshot: overrides?.getLatestTargetSnapshot || jest.fn().mockResolvedValue({}),
    };

    const globalSystemPromptService: any = {
      getSystemMessage: overrides?.getSystemMessage || jest.fn().mockResolvedValue({ role: 'system', content: 'SYS' }),
    };

    const settingsService: any = {
      getUserGlobalPromptText: overrides?.getUserGlobalPromptText || jest.fn().mockResolvedValue(null),
    };

    const contextBudgetService: any = {
      estimateMessagesTokens: overrides?.estimateMessagesTokens || jest.fn((msgs: any[]) => msgs.length * 10),
      getModelWindow: overrides?.getModelWindow || jest.fn(() => 32000),
      trimContextPromptForBudget:
        overrides?.trimContextPromptForBudget || jest.fn((prompt: string) => prompt.slice(0, 100)),
    };

    const toolPolicyService: any = {
      resolveToolInput: jest.fn(),
      shouldEmitGenericToolViewSnapshot: jest.fn(() => true),
      buildContextPathConstraintLine: jest.fn(() => undefined),
      buildContextBudgetActionHint: jest.fn(() => 'hint'),
    };
    const sessionMessageContextService = new SessionMessageContextService(toolPolicyService);
    const contextAssemblyService = new ContextAssemblyService(
      messageService,
      globalSystemPromptService,
      settingsService,
      contextBudgetService,
      sessionMessageContextService,
      { getOperationSummary: jest.fn().mockResolvedValue(undefined) } as any,
    );

    return new AiHandlerService(
      messageService,
      {} as any,
      {} as any,
      { getNames: jest.fn(() => []) } as any,
      {} as any,
      {} as any,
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
      contextAssemblyService,
      { maybeStartInitialTitleGeneration: jest.fn(), getGeneratedTitle: jest.fn() } as any,
      { finalizeSuccess: jest.fn(), finalizeAbort: jest.fn(), finalizeError: jest.fn(), finalizeDone: jest.fn() } as any,
      { accumulateCurrentToolCalls: jest.fn(), resolveToolCallsAfterStream: jest.fn().mockResolvedValue({ hasAnyToolCalls: false, toolCallsToExecute: [] }) } as any,
      { run: jest.fn().mockResolvedValue(undefined) } as any,
      { analyzeToolCallArgs: jest.fn(), shouldSkipAlreadyExecuted: jest.fn(() => false) } as any,
      { getConfig: jest.fn().mockResolvedValue({ enabled: false, endpoint: '' }), transformRequest: jest.fn() } as any,
    );
  };

  it('cuts off older history when memory summary is hit', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 1,
          usermsg: 'old round',
          sections: [{ subSeq: 1, type: 'content', content: 'older content' }],
        },
        {
          seq: 2,
          usermsg: 'middle round',
          sections: [
            {
              subSeq: 1,
              type: 'content',
              content: 'middle content',
              memorySummaryText: 'summary marker',
            },
          ],
        },
        {
          seq: 3,
          usermsg: 'latest history',
          sections: [{ subSeq: 1, type: 'content', content: 'latest content' }],
        },
        {
          seq: 4,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({
      getMessages,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({ target: 'fix timeout', seq: 4, subSeq: 2 }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      4,
      'current input',
      [],
      { timezone: 'Asia/Shanghai' },
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('summary marker');
    expect(joined).toContain('latest content');
    expect(joined).not.toContain('older content');
    expect(joined).not.toContain('old round');
  });

  it('keeps history strictly contiguous from newest to oldest under budget', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 1,
          usermsg: 'older round',
          sections: [{ subSeq: 1, type: 'content', content: 'older small content' }],
        },
        {
          seq: 2,
          usermsg: 'middle round',
          sections: [{ subSeq: 1, type: 'content', content: 'middle huge content' }],
        },
        {
          seq: 3,
          usermsg: 'latest round',
          sections: [{ subSeq: 1, type: 'content', content: 'latest small content' }],
        },
        {
          seq: 4,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const estimateMessagesTokens = jest.fn((msgs: any[]) => {
      const joined = JSON.stringify(msgs);
      if (joined.includes('middle huge content')) {
        return 100;
      }
      return msgs.length * 10;
    });

    const service = createService({
      getMessages,
      getModelWindow: jest.fn(() => 100),
      estimateMessagesTokens,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({ target: 'strict-order', seq: 4, subSeq: 1 }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      4,
      'current input',
      [],
      undefined,
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('latest small content');
    expect(joined).not.toContain('middle huge content');
    expect(joined).not.toContain('older small content');
  });

  it('warns memory is incomplete when budget stops before summary anchor', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 1,
          usermsg: 'summary round',
          sections: [
            {
              subSeq: 1,
              type: 'content',
              content: 'summary raw content',
              memorySummaryText: 'summary marker',
            },
          ],
        },
        {
          seq: 2,
          usermsg: 'latest history round',
          sections: [{ subSeq: 1, type: 'content', content: 'latest raw content' }],
        },
        {
          seq: 3,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const estimateMessagesTokens = jest.fn((msgs: any[]) => {
      const joined = JSON.stringify(msgs);
      if (joined.includes('summary marker')) {
        return 100;
      }
      return msgs.length * 10;
    });

    const service = createService({
      getMessages,
      getModelWindow: jest.fn(() => 100),
      estimateMessagesTokens,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({ target: 'memory-warning', seq: 3, subSeq: 1 }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      3,
      'current input',
      [],
      undefined,
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('[CTX_MEMORY_WARNING]');
    expect(joined).toContain('记忆不完整');
    expect(joined).toContain('missing_from=1.1');
  });

  it('appends user global prompt to the system message when configured', async () => {
    const service = createService({
      getUserGlobalPromptText: jest.fn().mockResolvedValue('我的项目根目录固定在 /workspace/app'),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      1,
      'current input',
      [],
      undefined,
    );

    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('SYS');
    expect(messages[0].content).toContain('# 当前用户全局提示词');
    expect(messages[0].content).toContain('/workspace/app');
  });

  it('injects fallback tool compensation for latest unresolved tool', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 10,
          usermsg: 'history user',
          sections: [
            {
              parentSeq: 10,
              subSeq: 2,
              type: 'tool',
              toolname: 'ssh_execute',
              toolCallId: 'call_1',
              toolExecutionState: 'error',
              error: 'command failed',
            },
          ],
        },
        {
          seq: 11,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({ getMessages });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      11,
      'current input',
      [],
      undefined,
    );

    const toolMessages = messages.filter((m: any) => m.role === 'tool');
    expect(toolMessages.length).toBeGreaterThan(0);

    const assistantToolCallMessages = messages.filter((m: any) => m.role === 'assistant' && Array.isArray(m.tool_calls));
    expect(assistantToolCallMessages.length).toBeGreaterThan(0);
    const latestAssistantToolCallMessage = assistantToolCallMessages[assistantToolCallMessages.length - 1];
    expect(latestAssistantToolCallMessage.content).toBeNull();
    expect(typeof latestAssistantToolCallMessage.tool_calls[0].function.arguments).toBe('string');

    const latestTool = toolMessages[toolMessages.length - 1];
    const payload = JSON.parse(String(latestTool.content));
    expect(payload.error_code).toBe('TOOL_EXECUTION_ERROR');
    expect(payload.tool_name).toBe('ssh_execute');
  });

  it('rebuilds historical tool rounds with assistant content null', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 9,
          usermsg: 'history user',
          sections: [
            {
              subSeq: 1,
              type: 'tool',
              toolname: 'ssh_execute',
              toolCallId: 'call_hist_1',
              toolargs: '{"command":"pwd","purpose":"查看目录"}',
              toolrsp: '{"cwd":"/tmp"}',
            },
          ],
        },
        {
          seq: 10,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({ getMessages });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      10,
      'current input',
      [],
      undefined,
    );

    const historicalAssistantToolCall = messages.find((m: any) =>
      m.role === 'assistant'
      && Array.isArray(m.tool_calls)
      && m.tool_calls[0]?.id === 'call_hist_1',
    );

    expect(historicalAssistantToolCall).toBeDefined();
    expect(historicalAssistantToolCall.content).toBeNull();
    expect(historicalAssistantToolCall.tool_calls[0].function.arguments).toBe('{"command":"pwd","purpose":"查看目录"}');
  });

  it('skips malformed historical tool arguments when rebuilding context', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 12,
          usermsg: 'history user',
          sections: [
            {
              subSeq: 1,
              type: 'tool',
              toolname: 'ssh_execute',
              toolCallId: 'call_bad_1',
              toolargs: '{"command":"echo hi"',
              toolrsp: '{"ok":true}',
            },
          ],
        },
        {
          seq: 13,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({ getMessages });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      13,
      'current input',
      [],
      undefined,
    );

    const badAssistantToolCall = messages.find((m: any) =>
      m.role === 'assistant'
      && Array.isArray(m.tool_calls)
      && m.tool_calls[0]?.id === 'call_bad_1',
    );

    expect(badAssistantToolCall).toBeUndefined();
  });

  it('keeps context message when required budget overflows', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 20,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const estimateMessagesTokens = jest.fn((msgs: any[]) => {
      const joined = JSON.stringify(msgs);
      if (joined.includes('上下文环境信息')) {
        return 200;
      }
      return 20;
    });

    const service = createService({
      getMessages,
      getModelWindow: jest.fn(() => 100),
      estimateMessagesTokens,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({ target: 'target-x', seq: 20, subSeq: 3 }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      20,
      'current input',
      [],
      { timezone: 'Asia/Shanghai', localTimeIso: '2026-04-12T10:00:00+08:00' },
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('SYS');
    expect(joined).toContain('current input');
    expect(joined).toContain('上下文环境信息：');
    expect(joined).toContain('[CTX_BUDGET]');
    expect(joined).toContain('[CTX_BUDGET_PARTS]');
    expect(joined).toContain('system_prompt=');
    expect(joined).toContain('tool_prompt=');
    expect(joined).toContain('summary=');
    expect(joined).toContain('unsummarized_history=');
    expect(joined).toContain('context_environment=');
    expect(joined).toContain('user_message=');
    expect(joined).toContain('[CTX_HISTORY_RANGE]');
    expect(joined).toContain('summary_range=');
    expect(joined).toContain('unsummarized_history_range=');
    expect(joined).toContain('[CTX_MEMORY_RELATION]');
    expect(joined).toContain('latest_compressed_at=');
    expect(joined).toContain('previous_compressed_at=');
    expect(joined).toContain('inclusion relation');
    expect(joined).not.toMatch(/uncompressed_window=[0-9]+\.0(?:-|;|\b)/);
    expect(joined).toContain('[CTX_ACTION]');
  });

  it('builds history from newest to oldest to avoid summary and unsummarized overlap', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 24,
          usermsg: 'history round',
          sections: [
            { subSeq: 2, type: 'content', content: 'covered raw content 24.2' },
            {
              subSeq: 9,
              type: 'content',
              content: 'summary anchor raw 24.9',
              memorySummaryText: 'summary text 24.9',
              memoryRangeFromSeq: 15,
              memoryRangeFromSubSeq: 11,
              memoryRangeToSeq: 24,
              memoryRangeToSubSeq: 9,
              memoryPrevSummarySeq: 15,
              memoryPrevSummarySubSeq: 11,
            },
          ],
        },
        {
          seq: 29,
          usermsg: 'new raw round',
          sections: [{ subSeq: 2, type: 'content', content: 'uncompressed raw 29.2' }],
        },
        {
          seq: 30,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({
      getMessages,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({ target: 'target-z', seq: 29, subSeq: 2 }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      30,
      'current input',
      [],
      { timezone: 'Asia/Shanghai' },
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('[CTX_HISTORY_RANGE]');
    expect(joined).toContain('summary_range=head-24.9');
    expect(joined).toContain('unsummarized_history_range=29.2-29.2');
    expect(joined).not.toContain('unsummarized_history_range=24.2');
  });

  it('shows explicit no-target guidance in context environment when target is missing', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 1,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({
      getMessages,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({}),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      1,
      'current input',
      [],
      undefined,
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('当前目标：未设置。');
    expect(joined).not.toContain('如用户给出明确稳定目标，调用 context_target_update 设置。');
    expect(joined).toContain('上下文环境信息：');
  });

  it('includes target snapshot without extra goal metadata when target exists', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 8,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({
      getMessages,
      getLatestTargetSnapshot: jest.fn().mockResolvedValue({
        target: '完成发布流程',
        seq: 7,
        subSeq: 4,
      }),
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      8,
      'current input',
      [],
      undefined,
    );

    const joined = JSON.stringify(messages);
    expect(joined).toContain('当前目标：完成发布流程');
    expect(joined).not.toContain('目标设置点：');
    expect(joined).not.toContain('若当前目标已过期或偏离最新诉求，调用 context_target_update 更新。');
  });

  it('uses internal assembly message chain so memory summary fields are not lost by API DTO mapping', async () => {
    const getMessages = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 41,
          usermsg: 'history without summary',
          sections: [{ subSeq: 1, type: 'content', content: 'raw from public dto path' }],
        },
        {
          seq: 42,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const getMessagesForContextAssembly = jest.fn().mockResolvedValue({
      messages: [
        {
          seq: 41,
          usermsg: 'history with summary',
          sections: [
            {
              subSeq: 1,
              type: 'content',
              content: 'raw covered by summary',
              memorySummaryText: 'summary from internal chain',
              memoryRangeFromSeq: 1,
              memoryRangeFromSubSeq: 1,
              memoryRangeToSeq: 41,
              memoryRangeToSubSeq: 1,
            },
          ],
        },
        {
          seq: 42,
          usermsg: 'current round',
          sections: [],
        },
      ],
    });

    const service = createService({
      getMessages,
      getMessagesForContextAssembly,
    });

    const messages = await (service as any).buildMessages(
      's1',
      '/',
      42,
      'current input',
      [],
      undefined,
    );

    const joined = JSON.stringify(messages);
    expect(getMessagesForContextAssembly).toHaveBeenCalled();
    expect(getMessages).not.toHaveBeenCalled();
    expect(joined).toContain('summary from internal chain');
    expect(joined).not.toContain('raw from public dto path');
  });
});
