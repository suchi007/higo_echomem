import { SectionStreamCollector } from './section-stream-collector';

describe('SectionStreamCollector', () => {
  it('extracts submitted conclusion from sub_agent report args', () => {
    const collector = new SectionStreamCollector();

    collector.consume('create', {
      subSeq: 1,
      type: 'tool',
      toolname: 'sub_agent',
      toolargs: JSON.stringify({ action: 'report', summary: 'report-summary' }),
    });

    expect(collector.getSubmittedConclusion()).toBe('report-summary');
  });

  it('prioritizes report response conclusion over args summary', () => {
    const collector = new SectionStreamCollector();

    collector.consume('create', {
      subSeq: 1,
      type: 'tool',
      toolname: 'sub_agent',
      toolargs: JSON.stringify({ action: 'report', summary: 'from-args' }),
      toolrsp: JSON.stringify({ action: 'report', conclusion: 'from-rsp' }),
    });

    expect(collector.getSubmittedConclusion()).toBe('from-rsp');
  });

  it('ignores non-report sub_agent tool calls', () => {
    const collector = new SectionStreamCollector();

    collector.consume('create', {
      subSeq: 1,
      type: 'tool',
      toolname: 'sub_agent',
      toolargs: JSON.stringify({ action: 'launch', summary: 'should-not-be-used' }),
    });

    expect(collector.getSubmittedConclusion()).toBeNull();
  });
});
