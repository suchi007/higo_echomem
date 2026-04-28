import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';

type UploadStatus = 'success' | 'partial' | 'failed' | 'cancelled';

interface UploadRequestArgs {
  envId: string;
  path: string;
  overwrite?: boolean;
  accept?: string;
  maxFiles?: number;
}

interface UploadSummary {
  total: number;
  succeeded: number;
  failed: number;
}

interface UploadFileItem {
  name: string;
  path: string;
  size: number;
  status: 'success' | 'failed';
  error?: string;
}

interface UploadToolResult {
  status: UploadStatus;
  envId: string;
  path: string;
  summary: UploadSummary;
  files: UploadFileItem[];
  message?: string;
}

const UPLOAD_WAIT_TIMEOUT_MS = 5 * 60 * 1000;

export const sshUploadRequestDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'ssh_upload_request',
    description:
      '一次性上传请求工具。调用后仅等待一次前端结果回传。若返回 success/partial/failed/cancelled 或错误（如 UPLOAD_TOOL_ABORTED、UPLOAD_TOOL_TIMEOUT），均表示本次调用已结束，不应继续等待，也不应重复发起同一调用，除非用户明确要求重新上传。',
    parameters: {
      type: 'object',
      properties: {
        envId: {
          type: 'string',
          description: '目标 SSH 环境 ID',
        },
        path: {
          type: 'string',
          description: '目标上传目录（绝对路径）',
        },
        overwrite: {
          type: 'boolean',
          description: '是否允许覆盖同名文件，默认 false',
        },
        accept: {
          type: 'string',
          description: '前端文件选择器 accept 过滤规则',
        },
        maxFiles: {
          type: 'integer',
          description: '允许选择的最大文件数量',
        },
      },
      required: ['envId', 'path'],
    },
    group: 'ssh_state',
  },
};

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('UPLOAD_TOOL_INPUT_INVALID');
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, errorCode: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(errorCode);
  }
  return value.trim();
}

function asNonNegativeNumber(value: unknown, errorCode: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(errorCode);
  }
  return value;
}

function normalizeSummary(value: unknown, required: boolean): UploadSummary {
  if (!required && value === undefined) {
    return { total: 0, succeeded: 0, failed: 0 };
  }

  const summary = asObject(value);
  return {
    total: asNonNegativeNumber(summary.total, 'UPLOAD_TOOL_INPUT_INVALID'),
    succeeded: asNonNegativeNumber(summary.succeeded, 'UPLOAD_TOOL_INPUT_INVALID'),
    failed: asNonNegativeNumber(summary.failed, 'UPLOAD_TOOL_INPUT_INVALID'),
  };
}

function normalizeFiles(value: unknown): UploadFileItem[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error('UPLOAD_TOOL_INPUT_INVALID');
  }

  return value.map((item) => {
    const file = asObject(item);
    const statusValue = file.status;
    if (statusValue !== 'success' && statusValue !== 'failed') {
      throw new Error('UPLOAD_TOOL_INPUT_INVALID');
    }

    const parsed: UploadFileItem = {
      name: asString(file.name, 'UPLOAD_TOOL_INPUT_INVALID'),
      path: asString(file.path, 'UPLOAD_TOOL_INPUT_INVALID'),
      size: asNonNegativeNumber(file.size, 'UPLOAD_TOOL_INPUT_INVALID'),
      status: statusValue,
    };

    if (file.error !== undefined) {
      if (typeof file.error !== 'string') {
        throw new Error('UPLOAD_TOOL_INPUT_INVALID');
      }
      parsed.error = file.error;
    }

    return parsed;
  });
}

function normalizeUploadResult(
  payload: unknown,
  args: UploadRequestArgs,
): UploadToolResult {
  const data = asObject(payload);

  const status = data.status;
  if (
    status !== 'success' &&
    status !== 'partial' &&
    status !== 'failed' &&
    status !== 'cancelled'
  ) {
    throw new Error('UPLOAD_TOOL_INPUT_INVALID');
  }

  const envId = asString(data.envId, 'UPLOAD_TOOL_INPUT_INVALID');
  const path = asString(data.path, 'UPLOAD_TOOL_INPUT_INVALID');

  if (envId !== args.envId || path !== args.path) {
    throw new Error('INTERACTIVE_TOOL_MISMATCH');
  }

  const requireSummary = status !== 'cancelled';
  const summary = normalizeSummary(data.summary, requireSummary);
  const files = normalizeFiles(data.files);

  const result: UploadToolResult = {
    status,
    envId,
    path,
    summary,
    files,
  };

  if (data.message !== undefined) {
    if (typeof data.message !== 'string') {
      throw new Error('UPLOAD_TOOL_INPUT_INVALID');
    }
    result.message = data.message;
  }

  return result;
}

export const sshUploadRequestExecutor: ToolExecutor = (
  rawArgs: Record<string, unknown>,
  _context,
  _onOutputStream,
  _onViewSnapshot,
  signal?: AbortSignal,
): ToolExecutorResult => {
  const args: UploadRequestArgs = {
    envId: typeof rawArgs.envId === 'string' ? rawArgs.envId : '',
    path: typeof rawArgs.path === 'string' ? rawArgs.path : '',
    overwrite: rawArgs.overwrite === true,
    accept: typeof rawArgs.accept === 'string' ? rawArgs.accept : undefined,
    maxFiles:
      typeof rawArgs.maxFiles === 'number' && Number.isFinite(rawArgs.maxFiles)
        ? rawArgs.maxFiles
        : undefined,
  };
  if (typeof args.envId !== 'string' || !args.envId.trim()) {
    throw new Error('UPLOAD_TOOL_ARGS_INVALID');
  }
  if (typeof args.path !== 'string' || !args.path.trim()) {
    throw new Error('UPLOAD_TOOL_ARGS_INVALID');
  }

  let isSettled = false;
  let timeoutRef: NodeJS.Timeout | null = null;
  let onAbort: (() => void) | null = null;

  let resolveResult: ((value: UploadToolResult) => void) | null = null;
  let rejectResult: ((reason?: unknown) => void) | null = null;

  const cleanup = () => {
    if (timeoutRef) {
      clearTimeout(timeoutRef);
      timeoutRef = null;
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
      onAbort = null;
    }
  };

  const settleResolve = (value: UploadToolResult) => {
    if (isSettled || !resolveResult) {
      return;
    }
    isSettled = true;
    cleanup();
    resolveResult(value);
  };

  const settleReject = (error: Error) => {
    if (isSettled || !rejectResult) {
      return;
    }
    isSettled = true;
    cleanup();
    rejectResult(error);
  };

  const result = new Promise<UploadToolResult>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  timeoutRef = setTimeout(() => {
    settleReject(new Error('UPLOAD_TOOL_TIMEOUT'));
  }, UPLOAD_WAIT_TIMEOUT_MS);

  if (signal) {
    onAbort = () => {
      settleReject(new Error('UPLOAD_TOOL_ABORTED'));
    };

    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort);
    }
  }

  return {
    result,
    controller: {
      sendDynamicInput: (data: unknown): void => {
        const normalized = normalizeUploadResult(data, args);
        settleResolve(normalized);
      },
      abort: (): void => {
        settleReject(new Error('UPLOAD_TOOL_ABORTED'));
      },
    },
  };
};