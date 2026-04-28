import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';

interface SubAgentSubmitConclusionArgs {
  conclusion: string;
  summary?: string;
  confidence?: number;
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export const subAgentSubmitConclusionDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'sub_agent_submit_conclusion',
    description: '仅用于子代理上下文提交最终结论。根上下文(/)禁止调用。',
    parameters: {
      type: 'object',
      properties: {
        conclusion: {
          type: 'string',
          description: '子代理最终结论，父代理将优先使用该字段作为结论输出。',
          maxLength: 12000,
        },
        summary: {
          type: 'string',
          description: '可选的结论摘要。',
          maxLength: 2000,
        },
        confidence: {
          type: 'number',
          description: '可选结论置信度，范围 0 到 1。',
        },
      },
      required: ['conclusion'],
    },
    group: 'planner_state',
  },
};

export const subAgentSubmitConclusionExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (context.contextPath === '/') {
      throw new Error('AGENT_003: sub_agent_submit_conclusion is only valid in sub-agent context, not root context');
    }

    const { conclusion, summary, confidence } = args as SubAgentSubmitConclusionArgs;

    const normalizedConclusion = normalizeText(conclusion);
    if (!normalizedConclusion) {
      throw new Error('AGENT_001: 子代理输入参数无效（conclusion 为空或格式错误）');
    }

    const normalizedSummary = normalizeText(summary);

    let normalizedConfidence: number | null = null;
    if (confidence !== undefined) {
      if (typeof confidence !== 'number' || Number.isNaN(confidence) || confidence < 0 || confidence > 1) {
        throw new Error('AGENT_001: 子代理输入参数无效（confidence 必须在 0 到 1 之间）');
      }
      normalizedConfidence = confidence;
    }

    return {
      success: true,
      accepted: true,
      context_path: context.contextPath,
      conclusion: normalizedConclusion,
      summary: normalizedSummary || undefined,
      confidence: normalizedConfidence ?? undefined,
      conclusion_length: normalizedConclusion.length,
    };
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('sub_agent_submit_conclusion does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};
