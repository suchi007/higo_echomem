import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AiService } from '../ai/ai.service';
import { MessageService } from './message.service';
import { subAgentExecutor } from './tools/builtins/sub-agent.tool';
import type { ToolContext } from './tools/tool.types';
import { CapabilityExecutionBinding, CapabilityHttpError } from '../ssh/services/ssh-capability-execution-auth.service';
import { inferFocusType, isCompliantFocusUri } from './focus-uri.util';

interface CapabilityRouteDescriptor {
  route_id: string;
  method: 'GET' | 'POST';
  path: string;
  description: string;
  implemented?: boolean;
}

interface CapabilityHelpDescriptor {
  method: string;
  description: string;
  detail_path: string;
}

interface CapabilityRpcEnvelope {
  request_id?: string;
  params?: Record<string, unknown>;
}

interface SubAgentLaunchRecord {
  launchRequestId: string;
  sessionId: string;
  contextPath: string;
  targetContextPath: string;
  agent: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  status: 'running' | 'success' | 'error';
  result?: unknown;
  error?: {
    code: string;
    message: string;
  };
  completionPromise: Promise<void>;
}

interface ModelCallRequestRecord {
  requestId: string;
  sessionId: string;
  contextPath: string;
  createdAt: string;
  updatedAt: string;
  status: 'running' | 'success' | 'error';
  progressChars: {
    content: number;
    reasoning: number;
    tool_call: number;
    total: number;
  };
  result?: unknown;
  error?: {
    code: string;
    message: string;
  };
  completionPromise: Promise<void>;
}

type QueryableSectionType = 'content' | 'reasoning' | 'tool';

interface QuerySummaryHit {
  seq: number;
  subSeq: number;
  source: 'memory_summary_text' | 'view_state.summary' | 'toolrsp.summary';
  text: string;
}

@Injectable()
export class CapabilityGatewayService {
  private readonly subAgentLaunches = new Map<string, SubAgentLaunchRecord>();
  private readonly modelCallRequests = new Map<string, ModelCallRequestRecord>();

  private readonly routes: CapabilityRouteDescriptor[] = [
    {
      route_id: 'help.root',
      method: 'GET',
      path: '/v1/capabilities/help',
      description: '能力网关总览',
      implemented: true,
    },
    {
      route_id: 'help.routes',
      method: 'GET',
      path: '/v1/capabilities/help/routes',
      description: '列出全部帮助路由',
      implemented: true,
    },
    {
      route_id: 'help.capabilities',
      method: 'GET',
      path: '/v1/capabilities/help/capabilities',
      description: '列出可调用能力与能力详情入口',
      implemented: true,
    },
    {
      route_id: 'help.capability.detail',
      method: 'GET',
      path: '/v1/capabilities/help/capabilities/{method}',
      description: '查看单个能力的调用方式与请求样例',
      implemented: true,
    },
    {
      route_id: 'rpc.model.call',
      method: 'POST',
      path: '/v1/capabilities/rpc/model.call',
      description: '调用平台模型能力',
      implemented: true,
    },
    {
      route_id: 'rpc.model.call.await',
      method: 'POST',
      path: '/v1/capabilities/rpc/model.call.await',
      description: '按 model_call_request_id 等待或轮询模型异步调用结果',
      implemented: true,
    },
    {
      route_id: 'rpc.sub_agent.launch',
      method: 'POST',
      path: '/v1/capabilities/rpc/sub_agent.launch',
      description: '发起子 agent 异步调用（立即返回 launch_request_id）',
      implemented: true,
    },
    {
      route_id: 'rpc.sub_agent.await',
      method: 'POST',
      path: '/v1/capabilities/rpc/sub_agent.await',
      description: '按 launch_request_id 等待或查询子 agent 执行结果',
      implemented: true,
    },
    {
      route_id: 'rpc.sub_agent.query',
      method: 'POST',
      path: '/v1/capabilities/rpc/sub_agent.query',
      description: '按 context_path 查询子 agent 上下文消息内容（默认仅 content section）',
      implemented: true,
    },
    {
      route_id: 'rpc.focus.update',
      method: 'POST',
      path: '/v1/capabilities/rpc/focus.update',
      description: '更新当前焦点对象',
      implemented: true,
    },
  ];

  constructor(
    private readonly aiService: AiService,
    private readonly messageService: MessageService,
  ) {}

  getHelpRoot(auth: CapabilityExecutionBinding | null) {
    const capabilities = this.getCapabilityDescriptors();

    return {
      ok: true,
      service: {
        name: 'higo-ssh-capability-gateway',
        version: '1.0.0',
        transport: 'http-rpc-over-ssh-reverse-mapping',
        auth: {
          required_for_rpc: true,
          scheme: 'Bearer',
          auth_key_env: 'HIGO_CAP_AUTH_KEY',
          note: 'help 接口公开；rpc 接口需要 Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        session_bound: true,
      },
      execution_scope: this.getExecutionScopeGuidance(),
      session: auth
        ? {
            context_binding_id: auth.executionId,
            execution_id: auth.executionId,
            ssh_environment_id: auth.sshEnvironmentId,
            context_path: auth.contextPath,
            allowed_methods: auth.allowedMethods,
          }
        : {
            bound: false,
            note: '当前未携带有效 execution auth key，仅返回公共帮助信息',
          },
      links: {
        routes: '/v1/capabilities/help/routes',
        capabilities: '/v1/capabilities/help/capabilities',
        capability: '/v1/capabilities/help/capabilities/{method}',
        invoke: '/v1/capabilities/rpc/{method}',
      },
      quick_start: [
        '1) GET /v1/capabilities/help 查看总览与下一步入口',
        '2) GET /v1/capabilities/help/capabilities 获取能力列表',
        '3) GET /v1/capabilities/help/capabilities/{method} 查看参数与样例',
        '4) 在同一 session + ssh环境 + context_path 下复用 HIGO_CAP_AUTH_KEY，并从 HIGO_CAP_PROPERTIES_FILE 读取 base_url/help_url 后调用 POST /v1/capabilities/rpc/{method}',
        '5) model.call 如预计耗时较长，可传 params.async=true，立即返回 model_call_request_id，再用 model.call.await 等待或轮询结果',
        '6) sub_agent 异步调用：先 sub_agent.launch 拿 target_context_path，再用 sub_agent.await 等待结果，最后 sub_agent.query 按 context_path 查询内容',
        '7) 请求体必须使用 {"params":{...}}，不要直接把参数放在顶层',
      ],
      capabilities,
    };
  }

  getHelpRoutes() {
    return {
      ok: true,
      routes: this.routes,
    };
  }

  getHelpRoute(routeId: string) {
    const route = this.routes.find((item) => item.route_id === routeId);
    if (!route) {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', `unknown routeId: ${routeId}`, 404);
    }

    return {
      ok: true,
      route: {
        ...route,
        auth: route.path.startsWith('/v1/capabilities/rpc/')
          ? 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>'
          : 'not required',
        execution_scope_note: route.path.startsWith('/v1/capabilities/rpc/')
          ? 'HIGO_CAP_AUTH_KEY 绑定到 session + ssh环境 + context_path，可在同一 context_path 的多次 ssh_execute 复用。'
          : undefined,
      },
    };
  }

  getHelpCapabilities() {
    return {
      ok: true,
      capabilities: this.getCapabilityDescriptors(),
      links: {
        capability: '/v1/capabilities/help/capabilities/{method}',
        invoke: '/v1/capabilities/rpc/{method}',
      },
      execution_scope: this.getExecutionScopeGuidance(),
    };
  }

  getHelpCapability(method: string) {
    const normalizedMethod = method.trim();
    const detail = this.getCapabilityDetail(normalizedMethod);
    if (!detail) {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', `unknown capability method: ${method}`, 404);
    }
    return {
      ok: true,
      capability: detail,
    };
  }

  private getCapabilityDescriptors(): CapabilityHelpDescriptor[] {
    return [
      {
        method: 'model.call',
        description: '调用平台模型能力（文本生成）',
        detail_path: '/v1/capabilities/help/capabilities/model.call',
      },
      {
        method: 'model.call.await',
        description: '按 model_call_request_id 等待或轮询模型异步调用结果',
        detail_path: '/v1/capabilities/help/capabilities/model.call.await',
      },
      {
        method: 'focus.update',
        description: '更新当前会话焦点对象',
        detail_path: '/v1/capabilities/help/capabilities/focus.update',
      },
      {
        method: 'sub_agent.launch',
        description: '发起子 agent 异步调用并返回 launch_request_id',
        detail_path: '/v1/capabilities/help/capabilities/sub_agent.launch',
      },
      {
        method: 'sub_agent.await',
        description: '按 launch_request_id 等待或查询子 agent 结果',
        detail_path: '/v1/capabilities/help/capabilities/sub_agent.await',
      },
      {
        method: 'sub_agent.query',
        description: '按 context_path 查询子 agent 内容（默认仅 content section）',
        detail_path: '/v1/capabilities/help/capabilities/sub_agent.query',
      },
    ];
  }

  private getCapabilityDetail(method: string): Record<string, unknown> | null {
    if (method === 'model.call') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/model.call',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              input: {
                text: 'string (required)',
              },
              async: 'boolean (optional, default false)',
              model_profile: 'string (optional, e.g. fast)',
              context_mode: 'string (optional, e.g. isolated)',
              instructions: 'string (optional)',
            },
          },
          example: {
            request_id: 'req-001',
            params: {
              input: {
                text: '请用一句话总结今天的工作进展',
              },
              async: false,
              model_profile: 'fast',
              context_mode: 'isolated',
            },
          },
          async_response_example: {
            model_call_request_id: 'model-call-req-001',
            status: 'running',
            done: false,
            created_at: '2026-05-11T12:00:00.000Z',
            updated_at: '2026-05-11T12:00:12.000Z',
            progress_chars: {
              content: 128,
              reasoning: 42,
              tool_call: 0,
              total: 170,
            },
            await_method: 'model.call.await',
            await_path: '/v1/capabilities/rpc/model.call.await',
          },
        },
      };
    }

    if (method === 'model.call.await') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/model.call.await',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              model_call_request_id: 'string (required)',
              timeout_ms: 'number (optional, default 30000, 0..300000; 0 表示仅轮询不等待)',
            },
          },
          example: {
            request_id: 'req-001-await',
            params: {
              model_call_request_id: 'model-call-req-001',
              timeout_ms: 0,
            },
          },
          response_fields: {
            progress_chars: {
              content: 'number (当前已累计的 content 字符数)',
              reasoning: 'number (当前已累计的 reasoning 字符数)',
              tool_call: 'number (当前已累计的 tool_call 字符数)',
              total: 'number (content + reasoning + tool_call)',
            },
          },
        },
      };
    }

    if (method === 'focus.update') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/focus.update',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              purpose: 'string (required)',
              uri: 'string (required)',
              title: 'string (optional)',
              note: 'string (optional)',
            },
          },
          example: {
            request_id: 'req-002',
            params: {
              purpose: 'focus runtime log',
              uri: '/api/ssh-environments/env-1/files/var/log/app.log',
              title: '应用日志',
            },
          },
        },
      };
    }

    if (method === 'sub_agent.launch') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/sub_agent.launch',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              prompt: 'string (required)',
              agent: 'string (optional, default Explore)',
              context_path: 'string (optional)',
              launch_request_id: 'string (optional, 用于幂等重试)',
            },
          },
          example: {
            request_id: 'req-003',
            params: {
              prompt: '检查最近 200 行错误日志并总结根因',
              agent: 'Explore',
            },
          },
          response_example: {
            launch_request_id: 'subagent-req-001',
            status: 'running',
            await_method: 'sub_agent.await',
            await_path: '/v1/capabilities/rpc/sub_agent.await',
            query_method: 'sub_agent.query',
            query_path: '/v1/capabilities/rpc/sub_agent.query',
            query_context_path: '/sub-agent/capability-task-1',
          },
        },
      };
    }

    if (method === 'sub_agent.await') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/sub_agent.await',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              launch_request_id: 'string (required)',
              timeout_ms: 'number (optional, 默认 30000, 最大 300000)',
            },
          },
          example: {
            request_id: 'req-004',
            params: {
              launch_request_id: 'subagent-req-001',
              timeout_ms: 30000,
            },
          },
        },
      };
    }

    if (method === 'sub_agent.query') {
      return {
        method,
        auth: {
          required: true,
          header: 'Authorization: Bearer <HIGO_CAP_AUTH_KEY>',
        },
        execution_scope: this.getExecutionScopeGuidance(),
        request: {
          path: '/v1/capabilities/rpc/sub_agent.query',
          body_schema: {
            request_id: 'string (optional)',
            params: {
              context_path: 'string (required)',
              section_types: 'string[] (optional, default ["content"], allowed: content|reasoning|tool)',
              message_limit: 'number (optional, default 10, 1..100)',
              section_limit: 'number (optional, default 50, 1..1000, 全局 section 总数上限)',
              summary_stop: 'boolean (optional, default true)',
              include_running: 'boolean (optional, default true)',
            },
          },
          example: {
            request_id: 'req-006',
            params: {
              context_path: '/sub-agent/capability-task-1',
              section_types: ['content'],
              message_limit: 10,
              section_limit: 50,
              summary_stop: true,
              include_running: true,
            },
          },
        },
      };
    }

    return null;
  }

  private getExecutionScopeGuidance() {
    return {
      env_vars: ['HIGO_CAP_AUTH_KEY', 'HIGO_CAP_PROPERTIES_FILE'],
      key_scope: 'HIGO_CAP_AUTH_KEY 绑定到 session + ssh环境 + context_path。',
      lifecycle: '在同一 context_path 下，多次 ssh_execute 会注入并复用同一个 auth key。',
      properties_file_path: '~/.higo/sys/capabilities.properties',
      properties_keys: ['base_url', 'help_url', 'timeout_ms', 'allowed_methods', 'auth_key_env'],
      required_pattern: '可先用一次 ssh_execute 获取 HIGO_CAP_AUTH_KEY 与 HIGO_CAP_PROPERTIES_FILE，再在后续 ssh_execute 复用同 context_path key 调用能力。',
      anti_pattern: '切换到不同 context_path 后继续使用旧 key。',
      correct_example: '在同一 context_path 的后续 ssh_execute 中执行: python3 -c "import os,pathlib,requests; key=os.environ[\'HIGO_CAP_AUTH_KEY\']; props={};\nfor line in pathlib.Path(os.environ[\'HIGO_CAP_PROPERTIES_FILE\'].replace(\'~\', str(pathlib.Path.home()))).read_text().splitlines():\n    line=line.strip();\n    if not line or line.startswith(\'#\') or \"=\" not in line: continue;\n    k,v=line.split(\"=\",1); props[k]=v.replace(\"\\\\:\\",\":\");\nbase=props[\'base_url\']; requests.post(f\"{base}/rpc/model.call\", headers={\"Authorization\":f\"Bearer {key}\"}, json={\"params\":{\"input\":{\"text\":\"hello\"}}})"',
    };
  }

  async invokeRpc(method: string, envelope: unknown, auth: CapabilityExecutionBinding) {
    const { request_id, params } = this.normalizeEnvelope(envelope);

    switch (method) {
      case 'model.call':
        return {
          ok: true,
          request_id,
          result: await this.handleModelCall(params, auth),
        };
      case 'model.call.await':
        return {
          ok: true,
          request_id,
          result: await this.handleModelCallAwait(params, auth),
        };
      case 'focus.update':
        return {
          ok: true,
          request_id,
          result: await this.handleFocusUpdate(params, auth),
        };
      case 'sub_agent.launch':
        return {
          ok: true,
          request_id,
          result: await this.handleSubAgentLaunch(params, auth),
        };
      case 'sub_agent.await':
        return {
          ok: true,
          request_id,
          result: await this.handleSubAgentAwait(params, auth),
        };
      case 'sub_agent.query':
        return {
          ok: true,
          request_id,
          result: await this.handleSubAgentQuery(params, auth),
        };
      default:
        throw new CapabilityHttpError('CAP_METHOD_NOT_ALLOWED', `unsupported method: ${method}`, 404, { method });
    }
  }

  private normalizeEnvelope(envelope: unknown): { request_id?: string; params: Record<string, unknown> } {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', 'request body must be an object', 400);
    }
    const body = envelope as CapabilityRpcEnvelope;
    if (body.request_id !== undefined && typeof body.request_id !== 'string') {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', 'request_id must be a string', 400);
    }
    if (body.params !== undefined && (typeof body.params !== 'object' || body.params === null || Array.isArray(body.params))) {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', 'params must be an object', 400);
    }
    return {
      request_id: body.request_id,
      params: body.params || {},
    };
  }

  private async handleModelCall(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const asyncMode = params.async === true;
    if (!asyncMode) {
      return this.executeModelCall(params);
    }

    const requestId = randomUUID();
    const now = new Date().toISOString();
    const record: ModelCallRequestRecord = {
      requestId,
      sessionId: auth.sessionId,
      contextPath: auth.contextPath,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      progressChars: {
        content: 0,
        reasoning: 0,
        tool_call: 0,
        total: 0,
      },
      completionPromise: Promise.resolve(),
    };

    const completionPromise = this.executeModelCall(params, {
      onContentChars: (count) => {
        if (count <= 0) {
          return;
        }
        record.progressChars.content += count;
        record.progressChars.total += count;
        record.updatedAt = new Date().toISOString();
      },
      onReasoningChars: (count) => {
        if (count <= 0) {
          return;
        }
        record.progressChars.reasoning += count;
        record.progressChars.total += count;
        record.updatedAt = new Date().toISOString();
      },
      onToolCallChars: (count) => {
        if (count <= 0) {
          return;
        }
        record.progressChars.tool_call += count;
        record.progressChars.total += count;
        record.updatedAt = new Date().toISOString();
      },
    })
      .then((result) => {
        record.status = 'success';
        record.result = result;
        record.updatedAt = new Date().toISOString();
      })
      .catch((error) => {
        record.status = 'error';
        record.error = {
          code: 'MODEL_CALL_RUN_FAILED',
          message: error instanceof Error ? error.message : String(error),
        };
        record.updatedAt = new Date().toISOString();
      });
    record.completionPromise = completionPromise;
    this.modelCallRequests.set(requestId, record);

    return {
      model_call_request_id: requestId,
      status: 'running',
      await_method: 'model.call.await',
      await_path: '/v1/capabilities/rpc/model.call.await',
      created_at: record.createdAt,
    };
  }

  private async executeModelCall(
    params: Record<string, unknown>,
    progressCallbacks?: {
      onContentChars?: (count: number) => void;
      onReasoningChars?: (count: number) => void;
      onToolCallChars?: (count: number) => void;
    },
  ) {
    const input = params.input;
    const text = typeof (input as { text?: unknown } | undefined)?.text === 'string'
      ? String((input as { text: string }).text).trim()
      : '';
    if (!text) {
      throw new CapabilityHttpError('MODEL_CALL_SCHEMA_INVALID', 'input.text is required', 400);
    }

    const instructions = typeof params.instructions === 'string' ? params.instructions.trim() : '';
    const requestedProfile = typeof params.model_profile === 'string'
      ? params.model_profile.trim().toLowerCase()
      : 'default';
    const resolvedProfile: 'primary' | 'fast' = requestedProfile === 'fast' ? 'fast' : 'primary';
    let outputText = '';
    let reasoningText = '';
    let toolCallChars = 0;

    await this.aiService.chatCompletion({
      messages: [
        ...(instructions ? [{ role: 'system' as const, content: instructions }] : []),
        { role: 'user' as const, content: text },
      ],
      modelProfile: resolvedProfile,
      onDelta: async (delta) => {
        outputText += delta;
        progressCallbacks?.onContentChars?.(delta.length);
      },
      onReasoning: async (reasoning) => {
        reasoningText += reasoning;
        progressCallbacks?.onReasoningChars?.(reasoning.length);
      },
      onToolCall: async (toolCallDelta) => {
        toolCallChars += toolCallDelta.length;
        progressCallbacks?.onToolCallChars?.(toolCallDelta.length);
      },
      onError: (error) => {
        throw error;
      },
    });

    return {
      output: {
        text: outputText,
      },
      reasoning: reasoningText || undefined,
      meta: {
        model_profile_requested: requestedProfile,
        model_profile_resolved: resolvedProfile,
        chars: {
          content: outputText.length,
          reasoning: reasoningText.length,
          tool_call: toolCallChars,
          total: outputText.length + reasoningText.length + toolCallChars,
        },
      },
    };
  }

  private async handleModelCallAwait(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const modelCallRequestId = typeof params.model_call_request_id === 'string' ? params.model_call_request_id.trim() : '';
    if (!modelCallRequestId) {
      throw new CapabilityHttpError('MODEL_CALL_REQUEST_ID_REQUIRED', 'model_call_request_id is required', 400);
    }

    const record = this.modelCallRequests.get(modelCallRequestId);
    if (!record || record.sessionId !== auth.sessionId || record.contextPath !== auth.contextPath) {
      throw new CapabilityHttpError('MODEL_CALL_REQUEST_NOT_FOUND', 'model_call_request_id not found in current context', 404);
    }

    const timeoutMsRaw = typeof params.timeout_ms === 'number' && Number.isFinite(params.timeout_ms)
      ? Math.trunc(params.timeout_ms)
      : 30000;
    const timeoutMs = Math.min(Math.max(timeoutMsRaw, 0), 300000);

    if (record.status === 'running' && timeoutMs > 0) {
      await Promise.race([
        record.completionPromise,
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    }

    return {
      model_call_request_id: record.requestId,
      status: record.status,
      done: record.status !== 'running',
      created_at: record.createdAt,
      updated_at: record.updatedAt,
      progress_chars: record.progressChars,
      ...(record.status === 'success' ? { result: record.result } : {}),
      ...(record.status === 'error' ? { error: record.error } : {}),
    };
  }

  private async handleFocusUpdate(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const purpose = typeof params.purpose === 'string' ? params.purpose.trim() : '';
    const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
    const title = typeof params.title === 'string' ? params.title.trim() : undefined;
    const note = typeof params.note === 'string' ? params.note.trim() : undefined;

    if (!purpose) {
      throw new CapabilityHttpError('CAP_REQUEST_INVALID', 'purpose is required', 400);
    }
    if (!uri) {
      throw new CapabilityHttpError('FOCUS_URI_REQUIRED', 'uri is required', 400);
    }
    if (!isCompliantFocusUri(uri)) {
      throw new CapabilityHttpError('FOCUS_INVALID_URI', 'uri must be ssh file resource or mapped app domain', 400);
    }

    const effectiveAtSeq = await this.messageService.getLatestSeqByContext(auth.sessionId, auth.contextPath);
    if (!Number.isInteger(effectiveAtSeq) || effectiveAtSeq <= 0) {
      throw new CapabilityHttpError('FOCUS_UPDATE_FAILED', 'no message found for current context', 400);
    }

    const focus = {
      version: 1,
      type: inferFocusType(uri),
      uri: uri.slice(0, 2048),
      title: title?.slice(0, 200),
      note: note?.slice(0, 500),
      createdAt: new Date().toISOString(),
    };

    await this.messageService.updateMessageFocus(
      auth.sessionId,
      auth.contextPath,
      effectiveAtSeq,
      JSON.stringify(focus),
    );

    return {
      focus: {
        updated: true,
        uri: focus.uri,
      },
      effectiveAtSeq,
    };
  }

  private async handleSubAgentLaunch(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
    if (!prompt) {
      throw new CapabilityHttpError('SUB_AGENT_PROMPT_REQUIRED', 'prompt is required', 400);
    }

    const launchRequestId = typeof params.launch_request_id === 'string' && params.launch_request_id.trim().length > 0
      ? params.launch_request_id.trim()
      : randomUUID();

    const existing = this.subAgentLaunches.get(launchRequestId);
    if (existing) {
      if (existing.sessionId !== auth.sessionId || existing.contextPath !== auth.contextPath) {
        throw new CapabilityHttpError('SUB_AGENT_REQUEST_CONFLICT', 'launch_request_id already exists in another context', 409);
      }

      return this.toAwaitPayload(existing, false);
    }

    const targetContextPath = typeof params.context_path === 'string' && params.context_path.trim().length > 0
      ? params.context_path.trim()
      : auth.contextPath;

    const agent = typeof params.agent === 'string' && params.agent.trim() ? params.agent.trim() : 'Explore';

    const toolContext: ToolContext = {
      sessionId: auth.sessionId,
      contextPath: auth.contextPath,
      seq: 0,
      data: {},
    };

    const executor = subAgentExecutor(
      {
        action: 'launch',
        wait_mode: 'all',
        tasks: [
          {
            task_id: 'capability-task-1',
            name: 'capability-sub-agent',
            prompt,
            context_path: targetContextPath,
            agent,
          },
        ],
      },
      toolContext,
    );

    const now = new Date().toISOString();
    const record: SubAgentLaunchRecord = {
      launchRequestId,
      sessionId: auth.sessionId,
      contextPath: auth.contextPath,
      targetContextPath,
      agent,
      prompt,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      completionPromise: Promise.resolve(),
    };

    const completionPromise = Promise.resolve(executor.result)
      .then((result) => {
        record.status = 'success';
        record.result = result;
        record.updatedAt = new Date().toISOString();
      })
      .catch((error) => {
        record.status = 'error';
        record.error = {
          code: 'SUB_AGENT_RUN_FAILED',
          message: error instanceof Error ? error.message : String(error),
        };
        record.updatedAt = new Date().toISOString();
      });
    record.completionPromise = completionPromise;

    this.subAgentLaunches.set(launchRequestId, record);

    return {
      launch_request_id: launchRequestId,
      status: 'running',
      await_method: 'sub_agent.await',
      await_path: '/v1/capabilities/rpc/sub_agent.await',
      query_method: 'sub_agent.query',
      query_path: '/v1/capabilities/rpc/sub_agent.query',
      query_context_path: targetContextPath,
      created_at: record.createdAt,
      target_context_path: targetContextPath,
    };

  }

  private async handleSubAgentAwait(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const launchRequestId = typeof params.launch_request_id === 'string' ? params.launch_request_id.trim() : '';
    if (!launchRequestId) {
      throw new CapabilityHttpError('SUB_AGENT_REQUEST_ID_REQUIRED', 'launch_request_id is required', 400);
    }

    const record = this.subAgentLaunches.get(launchRequestId);
    if (!record || record.sessionId !== auth.sessionId || record.contextPath !== auth.contextPath) {
      throw new CapabilityHttpError('SUB_AGENT_REQUEST_NOT_FOUND', 'launch_request_id not found in current context', 404);
    }

    const timeoutMsRaw = typeof params.timeout_ms === 'number' && Number.isFinite(params.timeout_ms)
      ? Math.trunc(params.timeout_ms)
      : 30000;
    const timeoutMs = Math.min(Math.max(timeoutMsRaw, 1), 300000);

    if (record.status === 'running') {
      await Promise.race([
        record.completionPromise,
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    }

    return this.toAwaitPayload(record, true);

  }
  private toAwaitPayload(record: SubAgentLaunchRecord, includeResult: boolean) {
    return {
      launch_request_id: record.launchRequestId,
      status: record.status,
      done: record.status !== 'running',
      created_at: record.createdAt,
      updated_at: record.updatedAt,
      target_context_path: record.targetContextPath,
      agent: record.agent,
      ...(includeResult && record.status === 'success' ? { result: record.result } : {}),
      ...(includeResult && record.status === 'error' ? { error: record.error } : {}),
    };
  }

  private async handleSubAgentQuery(params: Record<string, unknown>, auth: CapabilityExecutionBinding) {
    const contextPath = typeof params.context_path === 'string' ? params.context_path.trim() : '';
    if (!contextPath) {
      throw new CapabilityHttpError('SUB_AGENT_CONTEXT_PATH_REQUIRED', 'context_path is required', 400);
    }
    if (!this.isContextPathAccessible(auth.contextPath, contextPath)) {
      throw new CapabilityHttpError('SUB_AGENT_CONTEXT_NOT_FOUND', 'context_path is not accessible in current context', 404);
    }

    const messageLimit = this.parseLimit(params.message_limit, 10, 1, 100, 'message_limit');
    const sectionLimit = this.parseLimit(
      params.section_limit,
      50,
      1,
      1000,
      'section_limit',
    );
    const summaryStop = params.summary_stop === undefined ? true : Boolean(params.summary_stop);
    const includeRunning = params.include_running === undefined ? true : Boolean(params.include_running);
    const sectionTypes = this.parseSectionTypes(params.section_types);

    const latestProbe = await this.messageService.getMessagesForContextAssembly(
      auth.sessionId,
      undefined,
      contextPath,
      'after_tail',
      1,
    );
    const latestMessage = latestProbe.messages[latestProbe.messages.length - 1];
    const isRunning = latestMessage ? latestMessage.sections.some((section) => !section.completed) : false;
    if (isRunning && !includeRunning) {
      throw new CapabilityHttpError('SUB_AGENT_NOT_READY', 'context_path is still running', 409);
    }

    const latestContextSeq = await this.messageService.getLatestSeqByContext(auth.sessionId, contextPath);
    if (latestContextSeq <= 0) {
      return {
        query_context_path: contextPath,
        applied_section_types: sectionTypes,
        truncated_by_summary: false,
        summary_stop_anchor: null,
        has_more_before: false,
        messages: [],
      };
    }

    let beforeSeq: number | 'after_tail' = 'after_tail';
    let hasMoreBefore = false;
    let truncatedBySummary = false;
    let summaryHit: QuerySummaryHit | null = null;
    let totalSections = 0;
    let stoppedBySectionLimit = false;
    const collectedNewestFirst: Array<{
      seq: number;
      created_at: string;
      status: 'generating' | 'completed';
      usermsg: string;
      sections: Array<Record<string, unknown>>;
    }> = [];

    while (collectedNewestFirst.length < messageLimit) {
      const remaining = messageLimit - collectedNewestFirst.length;
      const batchSize = Math.min(Math.max(remaining, 1), 20);
      const batch = await this.messageService.getMessagesForContextAssembly(
        auth.sessionId,
        undefined,
        contextPath,
        beforeSeq,
        batchSize,
      );

      if (batch.messages.length === 0) {
        hasMoreBefore = false;
        break;
      }

      for (let i = batch.messages.length - 1; i >= 0; i -= 1) {
        if (collectedNewestFirst.length >= messageLimit || truncatedBySummary) {
          break;
        }

        const message = batch.messages[i];
        const typedSections = message.sections.filter((section) => sectionTypes.includes(section.type));
        const nextTotalSections = totalSections + typedSections.length;
        if (nextTotalSections > sectionLimit && collectedNewestFirst.length > 0) {
          hasMoreBefore = true;
          stoppedBySectionLimit = true;
          break;
        }

        let outputSections = typedSections;
        if (summaryStop) {
          for (let idx = typedSections.length - 1; idx >= 0; idx -= 1) {
            const hit = this.extractSummary(typedSections[idx]);
            if (hit) {
              summaryHit = {
                seq: message.seq,
                subSeq: typedSections[idx].subSeq,
                source: hit.source,
                text: hit.text,
              };
              truncatedBySummary = true;
              break;
            }
          }
        }

        collectedNewestFirst.push({
          seq: message.seq,
          created_at: message.createdAt,
          status: message.sections.some((section) => !section.completed) ? 'generating' : 'completed',
          usermsg: message.usermsg,
          sections: outputSections.map((section) => {
            const summary = this.extractSummary(section);
            return {
              sub_seq: section.subSeq,
              type: section.type,
              completed: section.completed,
              reasoning: section.reasoning ?? null,
              content: section.content ?? null,
              toolname: section.toolname ?? null,
              tool_execution_state: section.toolExecutionState ?? null,
              has_summary: Boolean(summary),
              summary: summary?.text ?? null,
            };
          }),
        });

        totalSections += typedSections.length;
      }

      if (stoppedBySectionLimit) {
        break;
      }

      if (truncatedBySummary) {
        hasMoreBefore = true;
        break;
      }

      if (!batch.hasMore) {
        hasMoreBefore = false;
        break;
      }

      hasMoreBefore = true;
      beforeSeq = batch.messages[0].seq;
    }

    if (!truncatedBySummary && collectedNewestFirst.length >= messageLimit) {
      const oldestReturnedSeq = collectedNewestFirst[collectedNewestFirst.length - 1]?.seq;
      hasMoreBefore = Number.isInteger(oldestReturnedSeq) && Number(oldestReturnedSeq) > 1;
    }

    const messages = [...collectedNewestFirst].reverse();

    return {
      query_context_path: contextPath,
      applied_section_types: sectionTypes,
      truncated_by_summary: truncatedBySummary,
      summary_stop_anchor: summaryHit
        ? {
            seq: summaryHit.seq,
            sub_seq: summaryHit.subSeq,
            summary_source: summaryHit.source,
            summary_preview: summaryHit.text.slice(0, 240),
          }
        : null,
      has_more_before: hasMoreBefore,
      messages,
    };
  }

  private parseLimit(raw: unknown, defaultValue: number, min: number, max: number, field: string): number {
    if (raw === undefined || raw === null) {
      return defaultValue;
    }

    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new CapabilityHttpError('SUB_AGENT_QUERY_INVALID', `${field} must be a finite number`, 400);
    }

    const value = Math.trunc(raw);
    if (value < min || value > max) {
      throw new CapabilityHttpError('SUB_AGENT_QUERY_INVALID', `${field} must be between ${min} and ${max}`, 400);
    }

    return value;
  }

  private parseSectionTypes(raw: unknown): QueryableSectionType[] {
    const allowedTypes: QueryableSectionType[] = ['content', 'reasoning', 'tool'];

    if (raw === undefined) {
      return ['content'];
    }

    if (!Array.isArray(raw)) {
      throw new CapabilityHttpError('SUB_AGENT_QUERY_INVALID', 'section_types must be an array', 400);
    }

    const normalized = raw
      .map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : ''))
      .filter((item): item is QueryableSectionType => allowedTypes.includes(item as QueryableSectionType));

    if (normalized.length !== raw.length) {
      throw new CapabilityHttpError('SUB_AGENT_QUERY_INVALID', 'section_types contains unsupported type', 400);
    }

    const deduped = Array.from(new Set(normalized));
    if (deduped.length === 0) {
      throw new CapabilityHttpError('SUB_AGENT_QUERY_INVALID', 'section_types must contain at least one type', 400);
    }

    return deduped;
  }

  private isContextPathAccessible(boundContextPath: string, requestedContextPath: string): boolean {
    if (boundContextPath === '/') {
      return requestedContextPath.startsWith('/');
    }

    return requestedContextPath === boundContextPath || requestedContextPath.startsWith(`${boundContextPath}/`);
  }

  private extractSummary(section: {
    memorySummaryText?: string | null;
    viewState?: string | null;
    toolrsp?: string | null;
  }): { source: QuerySummaryHit['source']; text: string } | null {
    const memorySummary = typeof section.memorySummaryText === 'string' ? section.memorySummaryText.trim() : '';
    if (memorySummary) {
      return {
        source: 'memory_summary_text',
        text: memorySummary,
      };
    }

    const viewStateSummary = this.extractJsonSummary(section.viewState);
    if (viewStateSummary) {
      return {
        source: 'view_state.summary',
        text: viewStateSummary,
      };
    }

    const toolResponseSummary = this.extractJsonSummary(section.toolrsp);
    if (toolResponseSummary) {
      return {
        source: 'toolrsp.summary',
        text: toolResponseSummary,
      };
    }

    return null;
  }

  private extractJsonSummary(raw: string | null | undefined): string | null {
    if (typeof raw !== 'string' || !raw.trim()) {
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as { summary?: unknown };
      if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
        return parsed.summary.trim();
      }
    } catch {
      return null;
    }

    return null;
  }

}