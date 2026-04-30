import { subAgentExecutor, setSubAgentServices } from './sub-agent.tool';

describe('sub_agent tool', () => {
  afterEach(() => {
    setSubAgentServices(null as any, null as any);
  });

  function setupSuccessfulSubAgentServices(): void {
    setSubAgentServices(
      {
        createMessage: jest.fn().mockResolvedValue({ seq: 101 }),
      } as any,
      {
        tryReserveContextStart: jest.fn().mockReturnValue(true),
        releaseContextStartReservation: jest.fn(),
        startHandler: jest.fn().mockResolvedValue(undefined),
        getStreamingContent: jest.fn().mockImplementation(async function* () {
          yield {
            eventType: 'create',
            data: {
              subSeq: 1,
              type: 'tool',
              toolname: 'sub_agent',
              toolargs: JSON.stringify({ action: 'report', summary: 'mock-summary' }),
              toolrsp: JSON.stringify({ action: 'report', conclusion: 'mock-conclusion' }),
              argsReady: true,
              tool_execution_state: 'completed',
            },
          };
          yield { eventType: 'done', data: { subSeq: 1, type: 'tool', completed: true } };
        }),
      } as any,
    );
  }

  it('help action returns structured help payload', async () => {
    const { result } = subAgentExecutor(
      { action: 'help', target_action: 'list' },
      { sessionId: 's1', contextPath: '/', seq: 1, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.action).toBe('help');
    expect(rsp.target_action).toBe('list');
    expect(rsp.help).toBeDefined();
    expect(rsp.help.action).toBe('list');
  });

  it('list action returns only persistent sub-agents', async () => {
    const data = {
      sub_agent_registry: {
        '/a/persistent': {
          context_path: '/a/persistent',
          agent: 'Explore',
          status: 'idle',
          created_at: '2026-04-30T10:00:00.000Z',
          last_active_at: '2026-04-30T10:01:00.000Z',
          created_by: 'tool',
          launch_mode: 'persistent',
        },
        '/a/ephemeral': {
          context_path: '/a/ephemeral',
          agent: 'Explore',
          status: 'running',
          created_at: '2026-04-30T10:02:00.000Z',
          last_active_at: '2026-04-30T10:03:00.000Z',
          created_by: 'tool',
          launch_mode: 'ephemeral',
        },
      },
    };

    const { result } = subAgentExecutor(
      { action: 'list' },
      { sessionId: 's1', contextPath: '/', seq: 1, data },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.action).toBe('list');
    expect(rsp.items).toHaveLength(1);
    expect(rsp.items[0].context_path).toBe('/a/persistent');
  });

  it('launch emits structured snapshots and returns per-task result', async () => {
    const snapshots: any[] = [];
    const { result } = subAgentExecutor(
      {
        action: 'launch',
        tasks: [
          {
            task_id: 't1',
            name: 'API排查',
            agent: 'Explore',
            prompt: 'check root cause',
            context_path: '/sub/task-1',
          },
        ],
      },
      { sessionId: 's1', contextPath: '/', seq: 1, data: {} },
      undefined,
      (snapshot) => snapshots.push(snapshot),
    );

    const rsp = await result;
    expect(rsp.action).toBe('launch');
    expect(rsp.accepted).toHaveLength(1);
    expect(rsp.accepted[0].name).toBe('API排查');
    expect(rsp.accepted[0].context_path).toBe('/sub/task-1');
    expect(rsp.results).toHaveLength(1);
    expect(rsp.results[0].status).toBe('failed');

    const launchSnapshots = snapshots.filter(
      (snapshot) =>
        snapshot?.mime === 'application/json' &&
        snapshot?.meta?.snapshot_type === 'sub_agent_launch',
    );

    expect(launchSnapshots.length).toBeGreaterThan(0);
    const firstPayload = JSON.parse(launchSnapshots[0].content);
    expect(firstPayload.accepted[0].name).toBe('API排查');
    expect(firstPayload.accepted[0].context_path).toBe('/sub/task-1');
  });

  it('launch succeeds when child stream reports via sub_agent(action=report)', async () => {
    setupSuccessfulSubAgentServices();

    const { result } = subAgentExecutor(
      {
        action: 'launch',
        tasks: [
          {
            task_id: 't1',
            name: '成功任务',
            agent: 'Explore',
            prompt: 'do work and report',
            context_path: '/sub/success-task',
          },
        ],
      },
      { sessionId: 's1', contextPath: '/', seq: 1, data: {} },
    );

    const rsp = await result;
    expect(rsp.action).toBe('launch');
    expect(rsp.results).toHaveLength(1);
    expect(rsp.results[0].status).toBe('success');
    expect(rsp.results[0].conclusion).toBe('mock-conclusion');
  });

  it('launched persistent task appears in list', async () => {
    setupSuccessfulSubAgentServices();
    const data: any = {};

    const launch = subAgentExecutor(
      {
        action: 'launch',
        tasks: [
          {
            task_id: 't1',
            name: '可复用任务',
            agent: 'Explore',
            prompt: 'finish and report',
            context_path: '/sub/reusable-task',
          },
        ],
      },
      { sessionId: 's1', contextPath: '/', seq: 1, data },
    );

    await launch.result;

    const list = subAgentExecutor(
      { action: 'list' },
      { sessionId: 's1', contextPath: '/', seq: 2, data },
    );
    const listRsp = await list.result;

    expect(listRsp.action).toBe('list');
    expect(Array.isArray(listRsp.items)).toBe(true);
    expect(listRsp.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          context_path: '/sub/reusable-task',
          status: 'idle',
          agent: 'Explore',
        }),
      ]),
    );
  });
});
