import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';
import { MessageService } from '../../message.service';

interface FocusUpdateArgs {
  uri: string;
  title?: string;
  note?: string;
  effectiveAtSeq?: number;
}

interface MessageFocus {
  version: 1;
  type: 'ssh_file' | 'mapped_app' | 'url';
  uri: string;
  title?: string;
  note?: string;
  createdAt: string;
}

let messageServiceRef: MessageService | null = null;

export function setFocusUpdateMessageService(service: MessageService | null): void {
  messageServiceRef = service;
}

export const focusUpdateDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'focus_update',
    description: '更新当前 context_path 的聚焦资源快照，用于驱动右侧聚焦面板。',
    parameters: {
      type: 'object',
      properties: {
        purpose: {
          type: 'string',
          description: '本次更新聚焦资源的目的摘要。',
          maxLength: 200,
        },
        uri: {
          type: 'string',
          description: '聚焦资源地址。',
          maxLength: 2048,
        },
        title: {
          type: 'string',
          description: '可选标题。',
          maxLength: 200,
        },
        note: {
          type: 'string',
          description: '可选说明。',
          maxLength: 500,
        },
        effectiveAtSeq: {
          type: 'integer',
          description: '可选生效消息 seq；默认当前 context 的最新 seq。',
        },
      },
      required: ['purpose', 'uri'],
    },
    group: 'memory_state',
  },
};

function isSshFileUri(uri: string): boolean {
  if (/^\/api\/ssh-environments\/[^/]+\/files\/.+/i.test(uri)) {
    return true;
  }

  try {
    const parsed = new URL(uri);
    return /^\/api\/ssh-environments\/[^/]+\/files\/.+/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isMappedAppUri(uri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const suffix = (process.env.BASE_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '');
  if (!suffix) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  return host === suffix || host.endsWith(`.${suffix}`);
}

function inferFocusType(uri: string): MessageFocus['type'] {
  if (isSshFileUri(uri)) {
    return 'ssh_file';
  }

  if (isMappedAppUri(uri)) {
    return 'mapped_app';
  }

  return 'url';
}

function normalizeOptionalText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  if (!normalized) {
    return undefined;
  }
  return normalized.slice(0, maxLength);
}

export const focusUpdateExecutor: ToolExecutor = (args, context): ToolExecutorResult => {
  const resultPromise = (async (): Promise<any> => {
    if (!messageServiceRef) {
      throw new Error('FOCUS_UPDATE_FAILED: message service unavailable');
    }

    const {
      uri,
      title,
      note,
      effectiveAtSeq,
    } = args as FocusUpdateArgs;

    const normalizedUri = typeof uri === 'string' ? uri.trim() : '';
    if (!normalizedUri) {
      throw new Error('FOCUS_INVALID_URI: uri must be non-empty string');
    }

    const inferredType = inferFocusType(normalizedUri);

    const resolvedSeq = Number.isInteger(effectiveAtSeq)
      ? Number(effectiveAtSeq)
      : await messageServiceRef.getLatestSeqByContext(context.sessionId, context.contextPath);

    if (!Number.isInteger(resolvedSeq) || resolvedSeq <= 0) {
      throw new Error('FOCUS_UPDATE_FAILED: no message found for current context');
    }

    const focus: MessageFocus = {
      version: 1,
      type: inferredType,
      uri: normalizedUri.slice(0, 2048),
      title: normalizeOptionalText(title, 200),
      note: normalizeOptionalText(note, 500),
      createdAt: new Date().toISOString(),
    };

    await messageServiceRef.updateMessageFocus(
      context.sessionId,
      context.contextPath,
      resolvedSeq,
      JSON.stringify(focus),
    );

    return {
      success: true,
      contextPath: context.contextPath,
      effectiveAtSeq: resolvedSeq,
      focus,
    };
  })();

  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('focus_update does not support interactive input');
      },
      abort: (): void => {
        // no-op
      },
    },
  };
};
