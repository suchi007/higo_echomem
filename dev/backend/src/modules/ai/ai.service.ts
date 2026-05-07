import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

type ReasoningContentFeedbackMode = 'NONE' | 'EMPTY' | 'RAW';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private openai: OpenAI;
  private fastOpenai: OpenAI;

  private getConfigString(key: string): string | undefined {
    const value = this.configService.get<string>(key);
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    return undefined;
  }

  private getPrimaryApiKey(): string | undefined {
    return this.getConfigString('AI_PRIMARY_API_KEY');
  }

  private getPrimaryApiUrl(): string | undefined {
    return this.getConfigString('AI_PRIMARY_API_URL');
  }

  private getPrimaryModel(): string {
    return this.getConfigString('AI_PRIMARY_MODEL') || 'qwen-plus';
  }

  private getFastApiKey(): string | undefined {
    return this.getConfigString('AI_FAST_API_KEY');
  }

  private getFastApiUrl(): string | undefined {
    return this.getConfigString('AI_FAST_API_URL');
  }

  private getFastModel(): string {
    return this.getConfigString('AI_FAST_MODEL') || this.getPrimaryModel();
  }

  constructor(private configService: ConfigService) {
    // Primary 模型客户端
    this.openai = new OpenAI({
      apiKey: this.getPrimaryApiKey(),
      baseURL: this.getPrimaryApiUrl(),
    });

    // Fast 模型客户端（支持独立配置）
    const fastApiKey = this.getFastApiKey();
    const fastApiUrl = this.getFastApiUrl();
    if (fastApiKey && fastApiUrl) {
      this.fastOpenai = new OpenAI({
        apiKey: fastApiKey,
        baseURL: fastApiUrl,
      });
    } else {
      // 未配置独立 Fast 模型时，使用 Primary 模型
      this.fastOpenai = this.openai;
    }
  }

  private getReasoningContentFeedbackMode(): ReasoningContentFeedbackMode {
    const raw = String(this.configService.get('AI_MODEL_REASONING_CONTENT_FEEDBACK') || 'NONE').toUpperCase();
    if (raw === 'EMPTY' || raw === 'RAW') {
      return raw;
    }
    return 'NONE';
  }

  private normalizeAssistantReasoningContent(
    messages: any[],
  ): any[] {
    const mode = this.getReasoningContentFeedbackMode();

    if (mode === 'RAW') {
      return messages;
    }

    return messages.map((message) => {
      if (message?.role !== 'assistant') {
        return message;
      }

      if (mode === 'EMPTY') {
        return {
          ...message,
          reasoning_content: ' ',
        };
      }

      const { reasoning_content, ...rest } = message;
      return rest;
    });
  }

  /**
   * 流式聊天完成 - 返回流对象
   */
  async chatCompletionStream(
    messages: any[],
    signal?: AbortSignal,
    tools?: any[],
  ): Promise<Stream<OpenAI.Chat.Completions.ChatCompletionChunk>> {
    const normalizedMessages = this.normalizeAssistantReasoningContent(messages);

    this.logger.debug('Calling AI API with messages:', JSON.stringify(normalizedMessages, null, 2));
    if (tools) {
      this.logger.debug('With tools:', JSON.stringify(tools, null, 2));
    }

    const streamParams: any = {
      model: this.getPrimaryModel(),
      messages: normalizedMessages,
      temperature: parseFloat(this.configService.get('AI_TEMPERATURE') || '0.7'),
      max_tokens: parseInt(this.configService.get('AI_MAX_TOKENS') || '2048'),
      stream: true,
    };

    if (tools && tools.length > 0) {
      streamParams.tools = tools;
      streamParams.tool_choice = 'auto';
    }

    return this.openai.chat.completions.create(
      streamParams,
      { signal },
    ) as unknown as Promise<Stream<OpenAI.Chat.Completions.ChatCompletionChunk>>;
  }

  /**
   * 流式聊天完成
   */
  async chatCompletion(params: {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    onReasoning?: (reasoning: string) => void | Promise<void>;
    onDelta?: (content: string) => void | Promise<void>;
    onComplete?: (content: string, reasoning: string) => void | Promise<void>;
    onError?: (error: Error) => void;
  }): Promise<void> {
    const { messages, onReasoning, onDelta, onComplete, onError } = params;

    try {
      this.logger.debug('Calling AI API with messages:', JSON.stringify(messages, null, 2));

      const stream = await this.openai.chat.completions.create({
        model: this.getPrimaryModel(),
        messages,
        temperature: parseFloat(this.configService.get('AI_TEMPERATURE') || '0.7'),
        max_tokens: parseInt(this.configService.get('AI_MAX_TOKENS') || '2048'),
        stream: true,
      });

      let fullContent = '';
      let fullReasoning = '';

      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta;

        if (delta?.content) {
          const content = delta.content;
          fullContent += content;
          await onDelta?.(content);
        }

        // Qwen 可能在 reasoning_content 字段中返回推理过程
        if ((delta as any)?.reasoning_content) {
          const reasoning = (delta as any).reasoning_content;
          fullReasoning += reasoning;
          await onReasoning?.(reasoning);
        }
      }

      this.logger.debug('AI response completed');

      // 等待 onComplete 完成
      await onComplete?.(fullContent, fullReasoning);
    } catch (error) {
      this.logger.error('AI chat completion error:', error);
      onError?.(error);
      throw error;
    }
  }

  /**
   * 生成会话标题
   * 使用 Fast 模型配置；若未配置则回退到 Primary 模型。
   * 支持独立配置 Fast API Key/URL 使用不同供应商。
   */
  async generateTitle(userMessage: string): Promise<string> {
    const startTime = Date.now();
    try {
      const titleModel = this.getFastModel();

      // 记录使用的模型和客户端配置
      const fastApiKey = this.getFastApiKey();
      const fastApiUrl = this.getFastApiUrl();
      const isIndependentClient = !!(fastApiKey && fastApiUrl);
      this.logger.log(`[标题生成] 使用模型: ${titleModel}, 独立客户端: ${isIndependentClient ? '是' : '否(使用Primary模型客户端)'}`);

      const response = await this.fastOpenai.chat.completions.create({
        model: titleModel,
        messages: [
          {
            role: 'system',
            content:
              '根据用户的对话内容生成一个简短的标题（不超过20个字），只返回标题文本，不要包含其他内容。',
          },
          {
            role: 'user',
            content: userMessage,
          },
        ],
        max_tokens: 50,
        temperature: 0.7,
      });

      const title = response.choices[0]?.message?.content || '新会话';
      const duration = Date.now() - startTime;
      this.logger.log(`[标题生成] 成功，耗时: ${duration}ms, 标题: ${title}`);

      return title;
    } catch (error) {
      const duration = Date.now() - startTime;
      this.logger.error(`[标题生成] 失败，耗时: ${duration}ms, 错误:`, error);
      return '新会话';
    }
  }
}
