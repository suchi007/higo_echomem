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
  private readonly tools = new Map<string, RegisteredTool>();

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

    if (this.tools.has(name)) {
      this.logger.warn(`Tool ${name} already registered, overwriting`);
    }

    this.tools.set(name, { definition: normalizedDefinition, executor });
    this.logger.log(`Registered tool: ${name} (group: ${normalizedDefinition.function.group})`);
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
  getExecutor(name: string): ToolExecutor | undefined {
    return this.tools.get(name)?.executor;
  }

  /**
   * 获取工具定义
   */
  getDefinition(name: string): ToolDefinition | undefined {
    return this.tools.get(name)?.definition;
  }

  /**
   * 获取工具定义（用于传给 AI）
   */
  getDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map(t => t.definition);
  }

  /**
   * 检查工具是否存在
   */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /**
   * 获取所有工具名称
   */
  getNames(): string[] {
    return Array.from(this.tools.keys());
  }

  /**
   * 注销工具
   */
  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  /**
   * 清空所有工具
   */
  clear(): void {
    this.tools.clear();
  }
}
