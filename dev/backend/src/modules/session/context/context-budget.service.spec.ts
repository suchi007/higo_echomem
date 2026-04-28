import { ContextBudgetService } from './context-budget.service';

describe('ContextBudgetService', () => {
  let service: ContextBudgetService;

  beforeEach(() => {
    service = new ContextBudgetService();
  });

  it('estimates mixed UTF-8 text conservatively', () => {
    const tokens = service.estimateMessagesTokens([
      { role: 'user', content: 'hello world 你好世界' },
    ]);

    expect(tokens).toBeGreaterThan(0);
    expect(tokens).toBeGreaterThanOrEqual(8);
  });

  it('trims context prompt while keeping target line first', () => {
    const prompt = [
      '当前会话目标：修复支付回调超时',
      '客户端环境信息（仅用于理解用户上下文）：',
      '- 时区: Asia/Shanghai',
      '- 语言: zh-CN',
    ].join('\n');

    const trimmed = service.trimContextPromptForBudget(prompt);

    expect(trimmed.startsWith('当前会话目标：')).toBe(true);
    expect(trimmed.length).toBeLessThanOrEqual(300);
  });
});
