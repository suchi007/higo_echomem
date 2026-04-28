import { SessionToolCallArgsService } from './session-tool-call-args.service';

describe('SessionToolCallArgsService', () => {
  it('tracks incremental args without mutating the tool call object', () => {
    const service = new SessionToolCallArgsService();
    const toolCall = {
      id: 'call_1',
      function: {
        name: 'ssh_execute',
        arguments: '{"command":"pwd"}',
      },
    };

    const result = service.analyzeToolCallArgs(
      toolCall,
      {
        index: 0,
        function: {
          arguments: '"pwd"}',
        },
      },
      '{"command":',
    );

    expect(result.incrementalArgs).toBe('"pwd"}');
    expect(result.currentArgsReady).toBe(true);
    expect(result.previousArgsReady).toBe(false);
    expect(toolCall).toEqual({
      id: 'call_1',
      function: {
        name: 'ssh_execute',
        arguments: '{"command":"pwd"}',
      },
    });
  });
});