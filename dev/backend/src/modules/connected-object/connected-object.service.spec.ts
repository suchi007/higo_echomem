import { ConnectedObjectService } from './connected-object.service';

type RepoMock<T = any> = {
  findOne: jest.Mock<Promise<T | null>, any[]>;
  save: jest.Mock<Promise<T>, any[]>;
  create: jest.Mock<T, any[]>;
  find?: jest.Mock<Promise<T[]>, any[]>;
  delete?: jest.Mock<Promise<any>, any[]>;
};

describe('ConnectedObjectService call settlement', () => {
  const userId = 'u1';
  const objectId = 'obj1';

  let connectedObjectRepo: RepoMock;
  let bindingRepo: RepoMock;
  let toolDefRepo: RepoMock;
  let callResultRepo: RepoMock;
  let invocationHub: { publish: jest.Mock<void, any[]> };
  let service: ConnectedObjectService;

  let callResultStore: Array<any>;

  beforeEach(() => {
    callResultStore = [];

    connectedObjectRepo = {
      findOne: jest.fn(async ({ where }) => {
        if (where?.id === objectId && where?.userId === userId) {
          return {
            id: objectId,
            userId,
            objectType: 'demo.bubble.center',
            objectIdempotencyKey: 'demo:key',
            displayName: 'demo',
            state: 'online',
            lastHeartbeatAt: new Date(),
            staleAt: new Date(Date.now() + 60_000),
            cleanupAt: new Date(Date.now() + 120_000),
            metadata: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        }
        return null;
      }),
      save: jest.fn(async (x) => x),
      create: jest.fn((x) => x as any),
    };

    bindingRepo = {
      findOne: jest.fn(async ({ where }) => {
        if (where?.objectId === objectId && where?.toolName === 'bubble_center_create' && where?.enabled === true) {
          return {
            id: 'binding1',
            objectId,
            toolName: 'bubble_center_create',
            enabled: true,
          };
        }
        return null;
      }),
      save: jest.fn(async (x) => x),
      create: jest.fn((x) => x as any),
      delete: jest.fn(async () => ({ affected: 1 })),
    };

    toolDefRepo = {
      findOne: jest.fn(async () => null),
      save: jest.fn(async (x) => x),
      create: jest.fn((x) => x as any),
    };

    callResultRepo = {
      findOne: jest.fn(async ({ where }) => {
        const found = callResultStore.find((x) => x.objectId === where?.objectId && x.callId === where?.callId);
        return found || null;
      }),
      save: jest.fn(async (x) => {
        const idx = callResultStore.findIndex((item) => item.objectId === x.objectId && item.callId === x.callId);
        const row = {
          id: x.id || `r_${Math.random().toString(36).slice(2, 10)}`,
          createdAt: x.createdAt || new Date(),
          updatedAt: new Date(),
          ...x,
        };
        if (idx >= 0) {
          callResultStore[idx] = row;
        } else {
          callResultStore.push(row);
        }
        return row;
      }),
      create: jest.fn((x) => x as any),
    };

    invocationHub = {
      publish: jest.fn(),
    };

    service = new ConnectedObjectService(
      connectedObjectRepo as any,
      bindingRepo as any,
      toolDefRepo as any,
      callResultRepo as any,
      invocationHub as any,
    );
  });

  it('returns completed when tool result is reported ok=true', async () => {
    const callPromise = service.callTool(
      userId,
      objectId,
      { toolName: 'bubble_center_create', args: { text: 'ok' } },
      { callId: 'call_test_ok', waitTimeoutMs: 300 },
    );

    setTimeout(() => {
      void service.reportToolResult(userId, objectId, {
        callId: 'call_test_ok',
        ok: true,
        result: { done: true },
      });
    }, 20);

    const result = await callPromise;
    expect(result.callId).toBe('call_test_ok');
    expect(result.status).toBe('completed');
    expect(result.result).toEqual({ done: true });
    expect(result.errorMessage).toBeNull();
  });

  it('returns failed when tool result is reported ok=false', async () => {
    const callPromise = service.callTool(
      userId,
      objectId,
      { toolName: 'bubble_center_create', args: { text: 'bad' } },
      { callId: 'call_test_failed', waitTimeoutMs: 300 },
    );

    setTimeout(() => {
      void service.reportToolResult(userId, objectId, {
        callId: 'call_test_failed',
        ok: false,
        result: { done: false },
        errorMessage: 'tool execute failed',
      });
    }, 20);

    const result = await callPromise;
    expect(result.callId).toBe('call_test_failed');
    expect(result.status).toBe('failed');
    expect(result.result).toEqual({ done: false });
    expect(result.errorMessage).toBe('tool execute failed');
  });

  it('returns failed on timeout when no result is reported', async () => {
    const result = await service.callTool(
      userId,
      objectId,
      { toolName: 'bubble_center_create', args: { text: 'timeout' } },
      { callId: 'call_test_timeout', waitTimeoutMs: 60 },
    );

    expect(result.callId).toBe('call_test_timeout');
    expect(result.status).toBe('failed');
    expect(result.errorMessage).toContain('timeout');
  });
});
