import { Injectable, Logger } from '@nestjs/common';
import {
  ToolDefinition,
  ToolExecutor,
  RegisteredTool,
  ToolParameterSchema,
} from './tool.types';

const TOOL_PURPOSE_MAX_LENGTH = 20;

const PURPOSE_PARAMETER_SCHEMA: ToolParameterSchema = {
  type: 'string',
  maxLength: TOOL_PURPOSE_MAX_LENGTH,
  description:
    '必填。本次调用工具的目的摘要，最多20个字。必须最先生成该字段，再生成其他参数。用于前端工具卡片标题展示。',
};

@Injectable()
export class ToolRegistryService {
  private readonly logger = new Logger(ToolRegistryService.name);
  private readonly builtinTools = new Map<string, RegisteredTool>();
  private readonly sessionTools = new Map<string, Map<string, RegisteredTool>>();

  /**
   * 注册工具
   */
  register(definition: ToolDefinition, executor: ToolExecutor): void {
    const normalizedDefinition = this.withPurposeParameter(definition);
    const name = normalizedDefinition.function.name;

    // 验证 group 必填
    if (!normalizedDefinition.function.group) {
      throw new Error(`Tool "${name}" must specify a group`);
    }

    if (this.builtinTools.has(name)) {
      this.logger.warn(`Tool ${name} already registered, overwriting`);
    }

    this.builtinTools.set(name, { definition: normalizedDefinition, executor });
    this.logger.log(`Registered tool: ${name} (group: ${normalizedDefinition.function.group})`);
  }

  registerSessionTool(sessionId: string, definition: ToolDefinition, executor: ToolExecutor): void {
    const normalizedDefinition = this.withPurposeParameter(definition);
    const name = normalizedDefinition.function.name;

    if (!normalizedDefinition.function.group) {
      throw new Error(`Tool "${name}" must specify a group`);
    }

    const scoped = this.sessionTools.get(sessionId) ?? new Map<string, RegisteredTool>();
    scoped.set(name, { definition: normalizedDefinition, executor });
    this.sessionTools.set(sessionId, scoped);
  }

  replaceSessionTools(
    sessionId: string,
    tools: Array<{ definition: ToolDefinition; executor: ToolExecutor }>,
  ): void {
    const scoped = new Map<string, RegisteredTool>();
    for (const { definition, executor } of tools) {
      const normalizedDefinition = this.withPurposeParameter(definition);
      scoped.set(normalizedDefinition.function.name, {
        definition: normalizedDefinition,
        executor,
      });
    }
    this.sessionTools.set(sessionId, scoped);
  }

  clearSessionTools(sessionId: string): void {
    this.sessionTools.delete(sessionId);
  }

  private withPurposeParameter(definition: ToolDefinition): ToolDefinition {
    const parameters = definition.function.parameters;
    const existingProperties = parameters.properties || {};
    const existingRequired = parameters.required || [];
    const hasPurpose = Object.prototype.hasOwnProperty.call(existingProperties, 'purpose');

    return {
      ...definition,
      function: {
        ...definition.function,
        parameters: {
          ...parameters,
          properties: hasPurpose
            ? existingProperties
            : {
                purpose: PURPOSE_PARAMETER_SCHEMA,
                ...existingProperties,
              },
          required: existingRequired.includes('purpose')
            ? existingRequired
            : ['purpose', ...existingRequired],
        },
      },
    };
  }

  /**
   * 批量注册工具
   */
  registerMany(tools: Array<{ definition: ToolDefinition; executor: ToolExecutor }>): void {
    for (const { definition, executor } of tools) {
      this.register(definition, executor);
    }
  }

  /**
   * 获取工具执行器
   */
  getExecutor(name: string, sessionId?: string): ToolExecutor | undefined {
    if (sessionId) {
      const scoped = this.sessionTools.get(sessionId)?.get(name)?.executor;
      if (scoped) {
        return scoped;
      }
    }

    return this.builtinTools.get(name)?.executor;
  }

  /**
   * 获取工具定义
   */
  getDefinition(name: string, sessionId?: string): ToolDefinition | undefined {
    if (sessionId) {
      const scoped = this.sessionTools.get(sessionId)?.get(name)?.definition;
      if (scoped) {
        return scoped;
      }
    }

    return this.builtinTools.get(name)?.definition;
  }

  /**
   * 获取工具定义（用于传给 AI）
   */
  getDefinitions(sessionId?: string): ToolDefinition[] {
    const builtin = Array.from(this.builtinTools.values()).map((t) => t.definition);
    if (!sessionId) {
      return builtin;
    }

    const scoped = Array.from(this.sessionTools.get(sessionId)?.values() ?? []).map((t) => t.definition);
    return [...builtin, ...scoped];
  }

  /**
   * 检查工具是否存在
   */
  has(name: string, sessionId?: string): boolean {
    if (sessionId && this.sessionTools.get(sessionId)?.has(name)) {
      return true;
    }
    return this.builtinTools.has(name);
  }

  /**
   * 获取所有工具名称
   */
  getNames(): string[] {
    return Array.from(this.builtinTools.keys());
  }

  /**
   * 注销工具
   */
  unregister(name: string): boolean {
    return this.builtinTools.delete(name);
  }

  /**
   * 清空所有工具
   */
  clear(): void {
    this.builtinTools.clear();
    this.sessionTools.clear();
  }
}
