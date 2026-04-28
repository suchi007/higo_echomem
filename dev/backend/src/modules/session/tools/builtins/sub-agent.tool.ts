import { ToolDefinition, ToolExecutor, ToolExecutorResult, ToolViewSnapshotPayload } from '../tool.types';
import { SectionStreamCollector, type SectionStreamEventData } from '../section-stream-collector';

interface SubAgentArgs {
  prompt: string;
  context_path: string;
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

function validateSubAgentTargetPath(callerPath: string, targetPath: string): void {
  const childPathHint = '仅接受当前 context_path 的子路径（可多层）';

  // 规则 A：禁止自调用。
  if (callerPath === targetPath) {
    throw new Error(`AGENT_004: 子代理目标上下文非法（SELF_CALL_FORBIDDEN，${childPathHint}）`);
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

async function runSubAgentAndCollectConclusion(
  sessionId: string,
  contextPath: string,
  prompt: string,
  onOutputStream?: (outputChunk: string) => void,
  onViewSnapshot?: (snapshot: ToolViewSnapshotPayload) => void,
  signal?: AbortSignal,
  isAborted?: () => boolean,
  onStarted?: (seq: number) => void,
  abortPromise?: Promise<never>,
): Promise<string> {
  if (isAborted?.() || signal?.aborted) {
    throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
  }

  if (!messageServiceRef || !handlerServiceRef) {
    throw new Error('AGENT_002: 子代理执行失败（服务未初始化）');
  }

  if (handlerServiceRef.isContextProcessing?.(sessionId, contextPath)) {
    throw new Error('AGENT_002: 子代理执行失败（CONTEXT_BUSY: 上下文忙碌，请稍后重试）');
  }

  const runSingleRound = async (roundPrompt: string): Promise<string | null> => {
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

    const reader = (async () => {
      for await (const chunk of handlerServiceRef!.getStreamingContent(sessionId, contextPath, msg.seq, 0)) {
        if (signal?.aborted || isAborted?.()) {
          if (handlerServiceRef!.stopHandler) {
            void handlerServiceRef!.stopHandler(sessionId, contextPath, msg.seq);
          }
          throw new Error('AGENT_002: 子代理执行失败（请求已取消）');
        }

        const consumeResult = collector.consume(chunk.eventType, chunk.data);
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
      await Promise.race([reader, abortPromise]);
    } else {
      await reader;
    }

    if (!done) {
      throw new Error('AGENT_002: 子代理执行失败（未正常完成）');
    }

    return collector.getSubmittedConclusion();
  };

  const reminder = '【提醒】本次 sub-agent 对话未检测到显式结论提交。请在结束前调用 sub_agent_submit_conclusion 提交最终结论。';
  const retryPrompt = [
    '你上一轮没有调用 sub_agent_submit_conclusion。',
    '请仅做一件事：调用 sub_agent_submit_conclusion，并填写非空 conclusion。',
    '如果你认为任务已完成，也必须先提交 conclusion 再结束。',
  ].join('\n');

  const firstRoundConclusion = await runSingleRound(prompt);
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
      recommended_tool: 'sub_agent_submit_conclusion',
      retry: 1,
    },
  });

  const secondRoundConclusion = await runSingleRound(retryPrompt);
  if (secondRoundConclusion) {
    onViewSnapshot?.({
      feature: 'content_snapshot',
      mime: 'text/plain',
      content: secondRoundConclusion,
    });
    return secondRoundConclusion;
  }

  throw new Error('AGENT_005: 子代理执行失败（提醒后仍未调用 sub_agent_submit_conclusion 或 conclusion 为空）');
}

/**
 * 子代理执行工具定义
 */
export const subAgentDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'sub_agent',
    description: '在指定 context_path 触发子代理执行，输入 prompt，返回执行结论。',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '子代理执行指令。',
        },
        context_path: {
          type: 'string',
          description: '子代理执行的目标上下文路径，例如 /sub-agent/planner。',
        },
      },
      required: ['prompt', 'context_path'],
    },
    group: 'planner_state',
  },
};

/**
 * 子代理执行工具执行器
 * 真实触发目标 context_path 的子代理执行并收集结论。
 */
export const subAgentExecutor: ToolExecutor = (args, context, onOutputStream, onViewSnapshot, signal): ToolExecutorResult => {
  const { prompt, context_path } = args as SubAgentArgs;
  let manuallyAborted = false;
  let activeSeq: number | null = null;
  let activeContextPath: string | null = null;

  let rejectAbortPromise: ((reason?: any) => void) | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    rejectAbortPromise = reject;
  });

  const emitAbort = (): void => {
    if (manuallyAborted) {
      return;
    }

    manuallyAborted = true;

    if (activeSeq !== null && activeContextPath && handlerServiceRef?.stopHandler) {
      void handlerServiceRef.stopHandler(context.sessionId, activeContextPath, activeSeq);
    }

    rejectAbortPromise?.(new Error('AGENT_002: 子代理执行失败（请求已取消）'));
  };

  if (signal) {
    if (signal.aborted) {
      emitAbort();
    } else {
      signal.addEventListener('abort', () => {
        emitAbort();
      }, { once: true });
    }
  }

  const resultPromise = (async (): Promise<any> => {
    const normalized = typeof prompt === 'string' ? prompt.trim() : '';

    if (!normalized) {
      throw new Error('AGENT_001: 子代理输入参数无效（prompt 为空或格式错误）');
    }

    const callerContextPath = normalizeContextPath(context.contextPath || '/');
    const normalizedContextPath = normalizeContextPath(context_path);
    validateSubAgentTargetPath(callerContextPath, normalizedContextPath);
    activeContextPath = normalizedContextPath;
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
          activeSeq = seq;
        },
        abortPromise,
      );

      return {
        success: true,
        context_path: normalizedContextPath,
        conclusion,
      };
    } finally {
      activeSeq = null;
      activeContextPath = null;
    }
  })();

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
