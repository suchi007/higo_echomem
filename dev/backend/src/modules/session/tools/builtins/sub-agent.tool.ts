import { ToolDefinition, ToolExecutor, ToolExecutorResult, ToolViewSnapshotPayload } from '../tool.types';
import { SectionStreamCollector, type SectionStreamEventData } from '../section-stream-collector';

interface LegacySubAgentArgs {
  prompt: string;
  context_path: string;
}

type SubAgentWaitMode = 'all' | 'any' | 'none';
type LaunchTaskStatus = 'pending' | 'running' | 'success' | 'failed';

interface SubAgentLaunchTaskArgs {
  task_id?: string;
  name?: string;
  agent?: string;
  prompt: string;
  context_path?: string;
}

interface LaunchSubAgentArgs {
  action: 'launch';
  tasks: SubAgentLaunchTaskArgs[];
  wait_mode?: SubAgentWaitMode;
  timeout_ms?: number;
}

interface ReportEnvironmentArtifact {
  path: string;
}

interface ReportEnvironmentArtifacts {
  environment_id: string;
  artifacts: ReportEnvironmentArtifact[];
}

interface ReportSubAgentArgs {
  action: 'report';
  run_id?: string;
  status?: 'success' | 'partial' | 'failed';
  summary?: string;
  conclusion?: string;
  artifacts?: ReportEnvironmentArtifacts[];
}

interface HelpSubAgentArgs {
  action: 'help';
  target_action?: 'launch' | 'report' | 'help' | 'list';
}

type SubAgentArgs = LegacySubAgentArgs | LaunchSubAgentArgs | ReportSubAgentArgs | HelpSubAgentArgs;

interface LaunchAcceptedTask {
  task_id: string;
  run_id: string;
  name: string;
  agent: string;
  context_path: string;
  status: LaunchTaskStatus;
}

interface LaunchRejectedTask {
  task_id: string;
  error_code: string;
  message: string;
}

interface LaunchSnapshotPayload {
  batch_id: string;
  created_at: string;
  accepted: LaunchAcceptedTask[];
  rejected: LaunchRejectedTask[];
}

interface PersistentSubAgentItem {
  context_path: string;
  agent: string;
  status: 'idle' | 'running' | 'error';
  created_at: string;
  last_active_at: string;
  created_by: 'tool' | 'user';
  launch_mode: 'persistent' | 'ephemeral';
}

interface PlannerStateContextData {
  sub_agent_registry?: Record<string, PersistentSubAgentItem>;
}

interface SubAgentMessageService {
  createMessage: (
    sessionId: string,
    usermsg: string,
    contextPath?: string,
    images?: string[],
  ) => Promise<{ seq: number }>;
}

interface SubAgentHandlerService {
  isContextProcessing?: (sessionId: string, contextPath: string) => boolean;
  tryReserveContextStart?: (sessionId: string, contextPath: string) => boolean;
  releaseContextStartReservation?: (sessionId: string, contextPath: string) => void;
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
    data?: SectionStreamEventData & {
      error?: string;
    };
  }>;
  stopHandler?: (
    sessionId: string,
    contextPath: string,
    seq: number,
  ) => Promise<boolean>;
}

let messageServiceRef: SubAgentMessageService | null = null;
let handlerServiceRef: SubAgentHandlerService | null = null;

export function setSubAgentServices(
  messageService: SubAgentMessageService,
  handlerService: SubAgentHandlerService,
): void {
  messageServiceRef = messageService;
  handlerServiceRef = handlerService;
}

function normalizeContextPath(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';

  // 基础格式校验：绝对路径、无空段、无上跳。
  if (!raw || !raw.startsWith('/')) {
    throw new Error('AGENT_001: 子代理输入参数无效（context_path 必须以 / 开头）');
  }
  if (raw.includes('..') || raw.includes('//')) {
    throw new Error('AGENT_001: 子代理输入参数无效（context_path 包含非法片段）');
  }
  if (raw.length > 128) {
    throw new Error('AGENT_001: 子代理输入参数无效（context_path 长度超限）');
  }

  if (raw !== '/' && raw.endsWith('/')) {
    return raw.replace(/\/+$/, '');
  }

  return raw;
}

const MAX_SUB_AGENT_DEPTH = 3;

function getSubAgentDepth(contextPath: string): number {
  let count = 0;
  let pos = 0;
  while ((pos = contextPath.indexOf('@ephemeral', pos)) !== -1) {
    count++;
    pos += 1;
  }
  return count;
}

function validateSubAgentTargetPath(callerPath: string, targetPath: string): void {
  const childPathHint = '仅接受当前 context_path 的子路径（可多层）';

  // 规则 A：禁止自调用。
  if (callerPath === targetPath) {
    throw new Error(`AGENT_004: 子代理目标上下文非法（SELF_CALL_FORBIDDEN，${childPathHint}）`);
  }

  // 规则 F：限制子代理嵌套深度，防止无限递归。
  const targetDepth = getSubAgentDepth(targetPath);
  if (targetDepth > MAX_SUB_AGENT_DEPTH) {
    throw new Error(
      `AGENT_004: 子代理目标上下文非法（MAX_DEPTH_EXCEEDED，最大嵌套深度 ${MAX_SUB_AGENT_DEPTH} 层）`
    );
  }

  // 规则 E：根上下文可调用任意非根绝对路径。
  if (callerPath === '/') {
    if (targetPath === '/') {
      throw new Error(`AGENT_004: 子代理目标上下文非法（ROOT_TARGET_FORBIDDEN，${childPathHint}）`);
    }
    return;
  }

  // 非根上下文仅允许向下调用严格子路径。
  if (!targetPath.startsWith(`${callerPath}/`)) {
    if (callerPath.startsWith(`${targetPath}/`) || targetPath === '/') {
      throw new Error(`AGENT_004: 子代理目标上下文非法（ANCESTOR_FORBIDDEN，${childPathHint}）`);
    }

    const callerParent = callerPath.slice(0, callerPath.lastIndexOf('/')) || '/';
    const targetParent = targetPath.slice(0, targetPath.lastIndexOf('/')) || '/';
    if (callerParent === targetParent) {
      throw new Error(`AGENT_004: 子代理目标上下文非法（SIBLING_FORBIDDEN，${childPathHint}）`);
    }

    throw new Error(`AGENT_004: 子代理目标上下文非法（DESCENDANT_ONLY，${childPathHint}）`);
  }
}

function createBatchId(): string {
  return `launch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createRunId(index: number): string {
  return `r-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeTaskId(rawTaskId: unknown, index: number): string {
  if (typeof rawTaskId === 'string' && rawTaskId.trim()) {
    return rawTaskId.trim().slice(0, 64);
  }
  return `t${index + 1}`;
}

function normalizeTaskName(rawName: unknown, fallbackTaskId: string): string {
  if (typeof rawName === 'string' && rawName.trim()) {
    return rawName.trim().slice(0, 64);
  }
  return fallbackTaskId;
}

function normalizeTaskAgent(rawAgent: unknown): string {
  if (typeof rawAgent === 'string' && rawAgent.trim()) {
    return rawAgent.trim().slice(0, 64);
  }
  return 'Explore';
}

function buildEphemeralContextPath(callerContextPath: string, taskName: string, taskId: string): string {
  const parent = callerContextPath === '/' ? '' : callerContextPath;
  const normalizedPurpose = taskName
    .toLowerCase()
    .replace(/[^a-z0-9\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || taskId.toLowerCase();
  const shortId = Math.random().toString(36).slice(2, 6);
  return `${parent}/@ephemeral/${normalizedPurpose}-${shortId}`;
}

function emitLaunchSnapshot(
  onViewSnapshot: ((snapshot: ToolViewSnapshotPayload) => void) | undefined,
  snapshot: LaunchSnapshotPayload,
): void {
  onViewSnapshot?.({
    feature: 'content_snapshot',
    mime: 'application/json',
    content: JSON.stringify(snapshot, null, 2),
    meta: {
      snapshot_type: 'sub_agent_launch',
      action: 'launch',
      batch_id: snapshot.batch_id,
    },
  });
}

function ensureSubAgentRegistry(contextData: object): Record<string, PersistentSubAgentItem> {
  const data = contextData as PlannerStateContextData;
  if (!data.sub_agent_registry || typeof data.sub_agent_registry !== 'object' || Array.isArray(data.sub_agent_registry)) {
    data.sub_agent_registry = {};
  }
  return data.sub_agent_registry;
}

function upsertPersistentSubAgent(
  contextData: object,
  item: {
    contextPath: string;
    agent: string;
    status: 'idle' | 'running' | 'error';
    launchMode: 'persistent' | 'ephemeral';
  },
): void {
  const now = new Date().toISOString();
  const registry = ensureSubAgentRegistry(contextData);
  const existing = registry[item.contextPath];

  registry[item.contextPath] = {
    context_path: item.contextPath,
    agent: item.agent,
    status: item.status,
    created_at: existing?.created_at || now,
    last_active_at: now,
    created_by: existing?.created_by || 'tool',
    launch_mode: item.launchMode,
  };
}

function listPersistentSubAgents(contextData: object): Array<Omit<PersistentSubAgentItem, 'launch_mode'>> {
  const registry = ensureSubAgentRegistry(contextData);
  return Object.values(registry)
    .filter((item) => item.launch_mode === 'persistent')
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    .map((item) => ({
      context_path: item.context_path,
      agent: item.agent,
      status: item.status,
      created_at: item.created_at,
      last_active_at: item.last_active_at,
      created_by: item.created_by,
    }));
}

const SUB_AGENT_TIMEOUT_MS = 60000;

async function runSubAgentAndCollectConclusion(
  sessionId: string,
  contextPath: string,
  prompt: string,
  onOutputStream?: (outputChunk: string) => void,
  onViewSnapshot?: (snapshot: ToolViewSnapshotPayload) => void,
  signal?: AbortSignal,
  isAborted?: () => boolean,
  onStarted?: (seq: number) => void,
  abortPromise?: Promise<void>,
): Promise<string> {
  if (isAborted?.() || signal?.aborted) {
    throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
  }

  if (!messageServiceRef || !handlerServiceRef) {
    throw new Error('AGENT_002: 子代理执行失败（服务未初始化）');
  }

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`AGENT_002: 子代理执行失败（超时：${SUB_AGENT_TIMEOUT_MS}ms）`));
    }, SUB_AGENT_TIMEOUT_MS);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('AGENT_002: 子代理执行失败（请求已取消）'));
    });
  });

  const runSingleRound = async (roundPrompt: string): Promise<string | null> => {
    const reserved = handlerServiceRef!.tryReserveContextStart
      ? handlerServiceRef!.tryReserveContextStart(sessionId, contextPath)
      : !handlerServiceRef!.isContextProcessing?.(sessionId, contextPath);

    if (!reserved) {
      throw new Error('AGENT_002: 子代理执行失败（CONTEXT_BUSY: 上下文忙碌，请稍后重试）');
    }

    try {
      const msg = await messageServiceRef!.createMessage(sessionId, roundPrompt, contextPath);
      onStarted?.(msg.seq);

      if (isAborted?.() || signal?.aborted) {
        if (handlerServiceRef!.stopHandler) {
          void handlerServiceRef!.stopHandler(sessionId, contextPath, msg.seq);
        }
        throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
      }

      await handlerServiceRef!.startHandler(sessionId, msg.seq, contextPath, roundPrompt);

      let done = false;
      const collector = new SectionStreamCollector();
      const emittedInvocationCallIds = new Set<string>();

      const reader = (async () => {
        for await (const chunk of handlerServiceRef!.getStreamingContent(sessionId, contextPath, msg.seq, 0)) {
          if (signal?.aborted || isAborted?.()) {
            if (handlerServiceRef!.stopHandler) {
              void handlerServiceRef!.stopHandler(sessionId, contextPath, msg.seq);
            }
            throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
          }

          const consumeResult = collector.consume(chunk.eventType, chunk.data);

          const chunkData = (chunk.data || {}) as {
            toolname?: unknown;
            toolargs?: unknown;
            argsReady?: unknown;
            tool_call_id?: unknown;
            subSeq?: unknown;
          };
          const callId = typeof chunkData.tool_call_id === 'string' ? chunkData.tool_call_id.trim() : '';
          const toolName = typeof chunkData.toolname === 'string' ? chunkData.toolname.trim() : '';
          const argsReady = chunkData.argsReady === true;
          const rawArgs = typeof chunkData.toolargs === 'string' ? chunkData.toolargs : '';
          if (argsReady && callId && toolName && !emittedInvocationCallIds.has(callId)) {
            const parsedArgs = rawArgs ? parseJsonObjectSafe(rawArgs) : null;
            if (parsedArgs) {
              onViewSnapshot?.({
                feature: 'tool_invocation',
                callId,
                toolName,
                args: parsedArgs,
                meta: {
                  source: 'sub_agent_child_stream',
                  sub_seq: typeof chunkData.subSeq === 'number' ? chunkData.subSeq : undefined,
                },
              });
              emittedInvocationCallIds.add(callId);
            }
          }

          if (consumeResult.outputDelta) {
            onOutputStream?.(consumeResult.outputDelta);
          }

          for (const snapshot of consumeResult.snapshots) {
            onViewSnapshot?.({
              feature: 'content_snapshot',
              mime: snapshot.mime,
              content: snapshot.content,
              meta: {
                sub_seq: snapshot.subSeq,
                section_type: snapshot.type,
                ...(snapshot.meta || {}),
              },
            });
          }

          if (chunk.eventType === 'error') {
            throw new Error(`AGENT_002: 子代理执行失败（${chunk.data?.error || '未知错误'}）`);
          }

          if (chunk.eventType === 'done') {
            done = true;
            break;
          }
        }
      })();

      if (abortPromise) {
        await Promise.race([
          reader,
          abortPromise.then(() => {
            throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
          }),
        ]);
      } else {
        await reader;
      }

      if (!done) {
        throw new Error('AGENT_002: 子代理执行失败（未正常完成）');
      }

      return collector.getSubmittedConclusion();
    } finally {
      handlerServiceRef?.releaseContextStartReservation?.(sessionId, contextPath);
    }
  };

  const reminder = '【提醒】本次 sub-agent 对话未检测到显式结论回传。请在结束前调用 sub_agent(action=report) 提交 summary。';
  const retryPrompt = [
    '你上一轮没有调用 sub_agent(action=report)。',
    '请仅做一件事：调用 sub_agent，参数 action=report，并填写非空 summary（可同时填 conclusion）。',
    '如果你认为任务已完成，也必须先提交 report 再结束。',
  ].join('\n');

  const firstRoundConclusion = await Promise.race([
    runSingleRound(prompt),
    timeoutPromise,
  ]);
  if (firstRoundConclusion) {
    onViewSnapshot?.({
      feature: 'content_snapshot',
      mime: 'text/plain',
      content: firstRoundConclusion,
    });
    return firstRoundConclusion;
  }

  onOutputStream?.(`\n${reminder}\n`);
  onViewSnapshot?.({
    feature: 'content_snapshot',
    mime: 'text/plain',
    content: reminder,
    meta: {
      stage: 'conclusion_reminder',
      recommended_tool: 'sub_agent',
      recommended_action: 'report',
      retry: 1,
    },
  });

  const secondRoundConclusion = await Promise.race([
    runSingleRound(retryPrompt),
    timeoutPromise,
  ]);
  if (secondRoundConclusion) {
    onViewSnapshot?.({
      feature: 'content_snapshot',
      mime: 'text/plain',
      content: secondRoundConclusion,
    });
    return secondRoundConclusion;
  }

  throw new Error('AGENT_005: 子代理执行失败（提醒后仍未调用 sub_agent(action=report) 或 summary/conclusion 为空）');
}

function normalizeReportArtifacts(value: unknown): ReportEnvironmentArtifacts[] {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error('AGENT_001: 子代理输入参数无效（artifacts 必须为数组）');
  }

  const normalized = value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`AGENT_001: 子代理输入参数无效（artifacts[${index}] 必须为对象）`);
    }

    const env = item as { environment_id?: unknown; artifacts?: unknown };
    const environmentId = typeof env.environment_id === 'string' ? env.environment_id.trim() : '';
    if (!environmentId) {
      throw new Error(`AGENT_001: 子代理输入参数无效（artifacts[${index}].environment_id 不能为空）`);
    }

    if (!Array.isArray(env.artifacts)) {
      throw new Error(`AGENT_001: 子代理输入参数无效（artifacts[${index}].artifacts 必须为数组）`);
    }

    const normalizedArtifacts = env.artifacts.map((artifact, artifactIndex) => {
      if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
        throw new Error(`AGENT_001: 子代理输入参数无效（artifacts[${index}].artifacts[${artifactIndex}] 必须为对象）`);
      }

      const candidate = artifact as { path?: unknown };
      const path = typeof candidate.path === 'string' ? candidate.path.trim() : '';
      if (!path) {
        throw new Error(`AGENT_001: 子代理输入参数无效（artifacts[${index}].artifacts[${artifactIndex}].path 不能为空）`);
      }

      return { path };
    });

    return {
      environment_id: environmentId,
      artifacts: normalizedArtifacts,
    };
  });

  return normalized;
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildSubAgentHelp(targetAction?: string): Record<string, unknown> {
  const launchHelp = {
    action: 'launch',
    summary: '批量启动一个或多个 sub-agent 任务，支持结构化 view snapshot 进度上报。',
    required: ['action=launch', 'tasks[]'],
    optional: ['wait_mode(all)', 'timeout_ms'],
    example: {
      action: 'launch',
      tasks: [
        {
          task_id: 't1',
          name: '接口排查',
          prompt: '检查接口错误根因',
          context_path: '/research/api',
        },
      ],
      wait_mode: 'all',
    },
  };

  const reportHelp = {
    action: 'report',
    summary: '子上下文回传短结论和多环境产物。summary/conclusion 至少提供一个。',
    required: ['action=report', 'summary|conclusion'],
    optional: ['run_id', 'status', 'artifacts[]'],
    example: {
      action: 'report',
      run_id: 'r-123',
      status: 'success',
      summary: '根因已定位',
      artifacts: [
        {
          environment_id: 'env-1',
          artifacts: [{ path: '/workspace/design/root-cause.md' }],
        },
      ],
    },
  };

  const helpHelp = {
    action: 'help',
    summary: '返回 sub_agent 各 action 的参数与示例。',
    required: ['action=help'],
    optional: ['target_action'],
    example: {
      action: 'help',
      target_action: 'launch',
    },
  };

  const listHelp = {
    action: 'list',
    summary: '查询当前上下文可见的持久 sub-agent 列表（不包含 ephemeral）。',
    required: ['action=list'],
    optional: [],
    example: {
      action: 'list',
    },
  };

  const all = {
    actions: {
      launch: launchHelp,
      report: reportHelp,
      help: helpHelp,
      list: listHelp,
    },
  };

  if (!targetAction) {
    return all;
  }

  if (targetAction === 'launch') {
    return launchHelp;
  }
  if (targetAction === 'report') {
    return reportHelp;
  }
  if (targetAction === 'help') {
    return helpHelp;
  }
  if (targetAction === 'list') {
    return listHelp;
  }

  throw new Error('SUBAGENT_HELP_TARGET_INVALID: target_action 必须为 launch|report|help|list');
}

/**
 * 子代理执行工具定义
 */
export const subAgentDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'sub_agent',
    description: '用于启动 sub-agent 任务（支持单任务兼容与 launch 批量模式），并返回执行结论。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['launch', 'report', 'help', 'list'],
          description: '可选。传 launch 批量执行；传 report 回传结论；传 help 查询用法；不传则使用兼容的单任务模式。',
        },
        target_action: {
          type: 'string',
          enum: ['launch', 'report', 'help', 'list'],
          description: 'help 模式下可选，查询指定 action 的详细说明。',
        },
        tasks: {
          type: 'array',
          description: 'launch 模式下的任务列表。',
          items: {
            type: 'object',
            properties: {
              task_id: {
                type: 'string',
                description: '任务ID，可选；不传时自动生成。',
              },
              name: {
                type: 'string',
                description: '任务名称，用于view snapshot展示。',
              },
              agent: {
                type: 'string',
                description: '子代理名称，默认 Explore。',
              },
              prompt: {
                type: 'string',
                description: '子任务指令。',
              },
              context_path: {
                type: 'string',
                description: '目标上下文路径；不传时自动分配 ephemeral 路径。',
              },
            },
            required: ['prompt'],
          },
        },
        wait_mode: {
          type: 'string',
          enum: ['all'],
          description: '等待模式。当前仅支持 all。',
        },
        run_id: {
          type: 'string',
          description: 'report 模式下可选，关联子任务 run_id。',
        },
        status: {
          type: 'string',
          enum: ['success', 'partial', 'failed'],
          description: 'report 模式回传状态。',
        },
        summary: {
          type: 'string',
          description: 'report 模式短结论（建议 <=120 字）。',
          maxLength: 2000,
        },
        conclusion: {
          type: 'string',
          description: '兼容字段，可作为 report 模式的详细结论。',
          maxLength: 12000,
        },
        artifacts: {
          type: 'array',
          description: 'report 模式多环境产物列表。',
          items: {
            type: 'object',
            properties: {
              environment_id: {
                type: 'string',
                description: '环境 ID。',
              },
              artifacts: {
                type: 'array',
                description: '该环境下的产物。',
                items: {
                  type: 'object',
                  properties: {
                    path: {
                      type: 'string',
                      description: '产物路径。',
                    },
                  },
                  required: ['path'],
                },
              },
            },
            required: ['environment_id', 'artifacts'],
          },
        },
        prompt: {
          type: 'string',
          description: '兼容模式：单任务子代理执行指令。',
        },
        context_path: {
          type: 'string',
          description: '兼容模式：单任务目标上下文路径，例如 /sub-agent/planner。',
        },
      },
    },
    group: 'planner_state',
  },
};

/**
 * 子代理执行工具执行器
 * 真实触发目标 context_path 的子代理执行并收集结论。
 */
export const subAgentExecutor: ToolExecutor = (args, context, onOutputStream, onViewSnapshot, signal): ToolExecutorResult => {
  const rawArgs = args as SubAgentArgs;
  let manuallyAborted = false;
  const activeRuns = new Map<string, { seq: number | null; contextPath: string }>();

  let resolveAbortPromise: (() => void) | null = null;
  const abortPromise = new Promise<void>((resolve) => {
    resolveAbortPromise = resolve;
  });

  let abortListener: (() => void) | null = null;

  const cleanupAbortListener = (): void => {
    if (signal && abortListener) {
      signal.removeEventListener('abort', abortListener);
      abortListener = null;
    }
  };

  const emitAbort = (): void => {
    if (manuallyAborted) {
      return;
    }

    manuallyAborted = true;

    if (handlerServiceRef?.stopHandler) {
      for (const activeRun of activeRuns.values()) {
        if (activeRun.seq !== null) {
          void handlerServiceRef.stopHandler(context.sessionId, activeRun.contextPath, activeRun.seq);
        }
      }
    }

    resolveAbortPromise?.();
    resolveAbortPromise = null;
    cleanupAbortListener();
  };

  if (signal) {
    if (signal.aborted) {
      emitAbort();
    } else {
      abortListener = () => {
        emitAbort();
      };
      signal.addEventListener('abort', abortListener, { once: true });
    }
  }

  const resultPromise = (async (): Promise<any> => {
    const action = typeof (rawArgs as { action?: unknown }).action === 'string'
      ? (rawArgs as { action: string }).action
      : undefined;

    if (action === 'help') {
      const helpArgs = rawArgs as HelpSubAgentArgs;
      const targetAction = typeof helpArgs.target_action === 'string' ? helpArgs.target_action : undefined;
      return {
        success: true,
        accepted: true,
        action: 'help',
        target_action: targetAction,
        help: buildSubAgentHelp(targetAction),
      };
    }

    if (action === 'list') {
      return {
        success: true,
        accepted: true,
        action: 'list',
        items: listPersistentSubAgents(context.data),
      };
    }

    if (action === 'report') {
      if (context.contextPath === '/') {
        throw new Error('AGENT_003: sub_agent(action=report) is only valid in sub-agent context, not root context');
      }

      const reportArgs = rawArgs as ReportSubAgentArgs;
      const summary = typeof reportArgs.summary === 'string' ? reportArgs.summary.trim() : '';
      const conclusion = typeof reportArgs.conclusion === 'string' ? reportArgs.conclusion.trim() : '';

      if (!summary && !conclusion) {
        throw new Error('AGENT_001: 子代理输入参数无效（report 模式下 summary/conclusion 至少提供一个非空值）');
      }

      const status = reportArgs.status ?? 'success';
      const artifacts = normalizeReportArtifacts(reportArgs.artifacts);

      return {
        success: true,
        accepted: true,
        action: 'report',
        run_id: typeof reportArgs.run_id === 'string' ? reportArgs.run_id.trim() || undefined : undefined,
        status,
        context_path: context.contextPath,
        summary: summary || undefined,
        conclusion: conclusion || undefined,
        artifacts,
      };
    }

    if (action === 'launch') {
      const launchArgs = rawArgs as LaunchSubAgentArgs;
      const waitMode = launchArgs.wait_mode ?? 'all';
      if (waitMode !== 'all') {
        throw new Error('AGENT_001: 子代理输入参数无效（wait_mode 当前仅支持 all）');
      }

      if (!Array.isArray(launchArgs.tasks) || launchArgs.tasks.length === 0) {
        throw new Error('AGENT_001: 子代理输入参数无效（launch.tasks 不能为空）');
      }

      const callerContextPath = normalizeContextPath(context.contextPath || '/');
      const batchId = createBatchId();
      const createdAt = new Date().toISOString();
      const accepted: LaunchAcceptedTask[] = [];
      const rejected: LaunchRejectedTask[] = [];

      const runnableTasks: Array<{
        taskId: string;
        runId: string;
        name: string;
        agent: string;
        launchMode: 'persistent' | 'ephemeral';
        contextPath: string;
        prompt: string;
      }> = [];

      launchArgs.tasks.forEach((task, index) => {
        const taskId = normalizeTaskId(task?.task_id, index);
        const name = normalizeTaskName(task?.name, taskId);
        const agent = normalizeTaskAgent(task?.agent);
        const normalizedPrompt = typeof task?.prompt === 'string' ? task.prompt.trim() : '';
        if (!normalizedPrompt) {
          rejected.push({
            task_id: taskId,
            error_code: 'SUBAGENT_TASK_INVALID',
            message: 'prompt 为空或格式错误',
          });
          return;
        }

        try {
          const hasExplicitContextPath = typeof task?.context_path === 'string' && task.context_path.trim().length > 0;
          const contextPath = hasExplicitContextPath
            ? normalizeContextPath(task.context_path)
            : buildEphemeralContextPath(callerContextPath, name, taskId);
          validateSubAgentTargetPath(callerContextPath, contextPath);
          const launchMode: 'persistent' | 'ephemeral' = hasExplicitContextPath ? 'persistent' : 'ephemeral';

          const runId = createRunId(index);
          accepted.push({
            task_id: taskId,
            run_id: runId,
            name,
            agent,
            context_path: contextPath,
            status: 'pending',
          });

          upsertPersistentSubAgent(context.data, {
            contextPath,
            agent,
            status: 'idle',
            launchMode,
          });

          runnableTasks.push({
            taskId,
            runId,
            name,
            agent,
            launchMode,
            contextPath,
            prompt: normalizedPrompt,
          });
        } catch (error) {
          rejected.push({
            task_id: taskId,
            error_code: 'SUBAGENT_TASK_INVALID',
            message: error instanceof Error ? error.message : 'context_path 非法',
          });
        }
      });

      const launchSnapshot: LaunchSnapshotPayload = {
        batch_id: batchId,
        created_at: createdAt,
        accepted,
        rejected,
      };
      emitLaunchSnapshot(onViewSnapshot, launchSnapshot);

      const runTask = async (task: {
        taskId: string;
        runId: string;
        name: string;
        agent: string;
        launchMode: 'persistent' | 'ephemeral';
        contextPath: string;
        prompt: string;
      }): Promise<Record<string, unknown>> => {
        const acceptedItem = accepted.find((item) => item.run_id === task.runId);
        if (acceptedItem) {
          acceptedItem.status = 'running';
          upsertPersistentSubAgent(context.data, {
            contextPath: task.contextPath,
            agent: task.agent,
            status: 'running',
            launchMode: task.launchMode,
          });
          emitLaunchSnapshot(onViewSnapshot, launchSnapshot);
        }

        activeRuns.set(task.runId, { seq: null, contextPath: task.contextPath });
        try {
          const conclusion = await runSubAgentAndCollectConclusion(
            context.sessionId,
            task.contextPath,
            task.prompt,
            onOutputStream,
            onViewSnapshot,
            signal,
            () => manuallyAborted,
            (seq) => {
              const activeRun = activeRuns.get(task.runId);
              if (activeRun) {
                activeRun.seq = seq;
                activeRuns.set(task.runId, activeRun);
              }
            },
            abortPromise,
          );

          if (acceptedItem) {
            acceptedItem.status = 'success';
            upsertPersistentSubAgent(context.data, {
              contextPath: task.contextPath,
              agent: task.agent,
              status: 'idle',
              launchMode: task.launchMode,
            });
            emitLaunchSnapshot(onViewSnapshot, launchSnapshot);
          }

          return {
            task_id: task.taskId,
            run_id: task.runId,
            name: task.name,
            agent: task.agent,
            context_path: task.contextPath,
            status: 'success',
            conclusion,
          };
        } catch (error) {
          if (acceptedItem) {
            acceptedItem.status = 'failed';
            upsertPersistentSubAgent(context.data, {
              contextPath: task.contextPath,
              agent: task.agent,
              status: 'error',
              launchMode: task.launchMode,
            });
            emitLaunchSnapshot(onViewSnapshot, launchSnapshot);
          }

          return {
            task_id: task.taskId,
            run_id: task.runId,
            name: task.name,
            agent: task.agent,
            context_path: task.contextPath,
            status: 'failed',
            error: error instanceof Error ? error.message : String(error),
          };
        } finally {
          activeRuns.delete(task.runId);
        }
      };

      const results = await Promise.all(runnableTasks.map((task) => runTask(task)));
      return {
        action: 'launch',
        batch_id: batchId,
        accepted,
        rejected,
        results,
      };
    }

    const legacyArgs = rawArgs as LegacySubAgentArgs;
    const normalized = typeof legacyArgs.prompt === 'string' ? legacyArgs.prompt.trim() : '';

    if (!normalized) {
      throw new Error('AGENT_001: 子代理输入参数无效（prompt 为空或格式错误）');
    }

    const callerContextPath = normalizeContextPath(context.contextPath || '/');
    // context_path is optional in legacy mode; fallback to ephemeral path when omitted.
    const hasExplicitContextPath = typeof legacyArgs.context_path === 'string' && legacyArgs.context_path.trim().length > 0;
    const normalizedContextPath = hasExplicitContextPath
      ? normalizeContextPath(legacyArgs.context_path)
      : buildEphemeralContextPath(callerContextPath, 'sub-agent', 'legacy');
    validateSubAgentTargetPath(callerContextPath, normalizedContextPath);
    const legacyRunKey = 'legacy';
    activeRuns.set(legacyRunKey, { seq: null, contextPath: normalizedContextPath });
    try {
      const conclusion = await runSubAgentAndCollectConclusion(
        context.sessionId,
        normalizedContextPath,
        normalized,
        onOutputStream,
        onViewSnapshot,
        signal,
        () => manuallyAborted,
        (seq) => {
          const activeRun = activeRuns.get(legacyRunKey);
          if (activeRun) {
            activeRun.seq = seq;
            activeRuns.set(legacyRunKey, activeRun);
          }
        },
        abortPromise,
      );

      return {
        success: true,
        context_path: normalizedContextPath,
        conclusion,
      };
    } finally {
      activeRuns.delete(legacyRunKey);
    }
  })().finally(() => {
    cleanupAbortListener();
  });

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('sub_agent does not support interactive input');
      },
      abort: (): void => {
        emitAbort();
      },
    },
  };
};
