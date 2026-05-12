import { Injectable } from '@nestjs/common';

@Injectable()
export class ContextBudgetService {
  getModelWindow(): number {
    const raw = Number(process.env.AI_MODEL_CONTEXT_WINDOW || 0);
    if (Number.isFinite(raw) && raw > 0) {
      return Math.floor(raw);
    }
    return 32000;
  }

  estimateMessagesTokens(messages: any[]): number {
    const messageCost = messages.reduce((sum, msg) => sum + this.estimateMessageTokens(msg), 0);
    // Include conservative safety margin for envelope/header variance.
    return Math.ceil(messageCost * 1.18);
  }

  trimContextPromptForBudget(contextPrompt: string): string {
    const lines = contextPrompt
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const targetLine = lines.find((line) => line.startsWith('当前会话目标：'));
    if (targetLine) {
      return targetLine.slice(0, 300);
    }

    return lines.slice(0, 2).join('\n').slice(0, 300);
  }

  private estimateMessageTokens(message: any): number {
    const roleCost = 8;
    const payloadText = this.toTextForTokenEstimate([
      message?.content,
      message?.reasoning_content,
      message?.tool_calls,
      message?.tool_call_id,
      message?.name,
    ]);
    const contentCost = this.estimateTokensForText(payloadText);
    return roleCost + contentCost;
  }

  private toTextForTokenEstimate(content: any): string {
    if (typeof content === 'string') {
      return content;
    }

    if (Array.isArray(content)) {
      return content
        .map((item) => {
          if (typeof item === 'string') {
            return item;
          }
          if (item?.type === 'text') {
            return item.text || '';
          }
          return '';
        })
        .join('\n');
    }

    if (content === null || content === undefined) {
      return '';
    }

    return JSON.stringify(content);
  }

  private estimateTokensForText(text: string): number {
    let singleByteChars = 0;
    let multiByteChars = 0;

    for (const ch of text) {
      if (Buffer.byteLength(ch, 'utf8') === 1) {
        singleByteChars += 1;
      } else {
        multiByteChars += 1;
      }
    }

    const single = Math.ceil(singleByteChars / 3.2);
    const multi = Math.ceil(multiByteChars / 1.15);
    return single + multi;
  }
}
