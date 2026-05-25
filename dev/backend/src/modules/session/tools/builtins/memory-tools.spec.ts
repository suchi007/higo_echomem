import {
  memoryQuerySectionExecutor,
  setMemoryQueryMessageService,
} from './memory-query-section.tool';
import {
  memorySummarizeToSectionExecutor,
  setMemorySummarizeMessageService,
} from './memory-summarize-to-section.tool';
import {
  contextTargetUpdateExecutor,
  setContextTargetUpdateMessageService,
} from './context-target-update.tool';
import {
  focusUpdateExecutor,
  setFocusUpdateMessageService,
} from './focus-update.tool';

describe('Memory tools', () => {
  afterEach(() => {
    setMemoryQueryMessageService(null as any);
    setMemorySummarizeMessageService(null as any);
    setContextTargetUpdateMessageService(null as any);
    setFocusUpdateMessageService(null as any);
  });

  it('memory_query_section returns raw section content', async () => {
    const mockService: any = {
      getSection: jest.fn().mockResolvedValue({
        parentSeq: 10,
        subSeq: 2,
        type: 'content',
        completed: true,
        content: 'section body',
        argsReady: false,
        createdAt: new Date('2026-04-12T00:00:00.000Z'),
        updatedAt: new Date('2026-04-12T00:01:00.000Z'),
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { targetSeq: 10, targetSubSeq: 2, queryType: 'section_raw' },
      { sessionId: 's1', contextPath: '/', seq: 11, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.queryType).toBe('section_raw');
    expect(rsp.section.content).toBe('section body');
  });

  it('memory_query_section includes adjacent anchors when target is missing', async () => {
    const mockService: any = {
      getSection: jest.fn().mockResolvedValue(null),
      findAdjacentSectionAnchors: jest.fn().mockResolvedValue({
        previous: { seq: 9, subSeq: 4 },
        next: { seq: 10, subSeq: 1 },
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { targetSeq: 9, targetSubSeq: 99, queryType: 'section_raw' },
      { sessionId: 's1', contextPath: '/', seq: 11, data: {} },
    );

    await expect(result).rejects.toThrow('MEMORY_SECTION_NOT_FOUND');
    await expect(result).rejects.toThrow('prev=9.4');
    await expect(result).rejects.toThrow('next=10.1');
  });

  it('memory_query_section returns seq_page for structured memory navigation', async () => {
    const mockService: any = {
      listSeqPageByContext: jest.fn().mockResolvedValue({
        items: [
          { seq: 10, createdAt: '2026-05-22T10:00:00.000Z', messageStatus: 'completed', sectionCount: 2, summarySectionCount: 1 },
          { seq: 11, createdAt: '2026-05-22T10:01:00.000Z', messageStatus: 'generating', sectionCount: 1, summarySectionCount: 0 },
        ],
        pageSize: 2,
        hasMoreOlder: true,
        hasMoreNewer: false,
        nextCursorOlder: 10,
        latestContextSeq: 11,
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { queryType: 'seq_page', pageSize: 2 },
      { sessionId: 's1', contextPath: '/', seq: 12, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.queryType).toBe('seq_page');
    expect(rsp.page.items[0].seq).toBe(10);
    expect(mockService.listSeqPageByContext).toHaveBeenCalledWith(
      's1',
      '/',
      expect.objectContaining({ pageSize: 2 }),
    );
  });

  it('memory_query_section returns seq_outline and summary flags', async () => {
    const mockService: any = {
      getSeqOutline: jest.fn().mockResolvedValue({
        seq: 12,
        createdAt: '2026-05-22T10:02:00.000Z',
        messageStatus: 'completed',
        hasSummary: true,
        sections: [
          { subSeq: 1, type: 'content', completed: true, hasSummary: true, summaryRevision: 2 },
          { subSeq: 2, type: 'tool', completed: true, hasSummary: false, toolname: 'memory_query_section' },
        ],
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { queryType: 'seq_outline', targetSeq: 12 },
      { sessionId: 's1', contextPath: '/', seq: 13, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.queryType).toBe('seq_outline');
    expect(rsp.outline.seq).toBe(12);
    expect(rsp.outline.sections).toHaveLength(2);
  });

  it('memory_query_section reports adjacent seq anchors when seq_outline target is missing', async () => {
    const mockService: any = {
      getSeqOutline: jest.fn().mockResolvedValue(null),
      findAdjacentMessageSeqAnchors: jest.fn().mockResolvedValue({
        previous: { seq: 11 },
        next: { seq: 13 },
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { queryType: 'seq_outline', targetSeq: 12 },
      { sessionId: 's1', contextPath: '/', seq: 13, data: {} },
    );

    await expect(result).rejects.toThrow('MEMORY_SEQ_NOT_FOUND');
    await expect(result).rejects.toThrow('prev=11');
    await expect(result).rejects.toThrow('next=13');
  });

  it('memory_query_section rejects conflicting seq_page cursors', async () => {
    const mockService: any = {
      listSeqPageByContext: jest.fn(),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { queryType: 'seq_page', cursorBeforeSeq: 10, cursorAfterSeq: 5 },
      { sessionId: 's1', contextPath: '/', seq: 13, data: {} },
    );

    await expect(result).rejects.toThrow('MEMORY_INVALID_CURSOR');
    expect(mockService.listSeqPageByContext).not.toHaveBeenCalled();
  });

  it('memory_summarize_to_section keeps summary body out of TOOLRSP payload', async () => {
    const snapshots: any[] = [];
    const mockService: any = {
      getMessages: jest.fn().mockResolvedValue({
        messages: [
          {
            seq: 10,
            usermsg: '用户提问',
            sections: [
              { subSeq: 1, type: 'content', content: '助手回答', memoryRevision: 1 },
            ],
          },
        ],
      }),
      getSection: jest.fn().mockResolvedValue({
        parentSeq: 10,
        subSeq: 1,
        memoryRevision: 1,
      }),
      findNearestMemorySummaryBefore: jest.fn().mockResolvedValue([]),
      saveSectionMemorySummary: jest.fn().mockResolvedValue(undefined),
    };

    setMemorySummarizeMessageService(mockService);

    const { result } = memorySummarizeToSectionExecutor(
      {
        purpose: '压缩记忆',
        targetSeq: 10,
        targetSubSeq: 1,
        reason: 'periodic',
        summary: '手工摘要：本轮主要讨论接口行为。',
      },
      { sessionId: 's1', contextPath: '/', seq: 11, data: {} },
      undefined,
      (snapshot) => snapshots.push(snapshot),
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.compressionSemantics).toBe('prefix_head_to_target');
    expect(rsp.coverage).toEqual({
      mode: 'prefix',
      from: { seq: 1, subSeq: 0, kind: 'head' },
      to: { seq: 10, subSeq: 1, kind: 'target' },
      inclusiveTarget: true,
      statement: 'summary represents the whole prefix from head to target',
    });
    expect(rsp.operation).toEqual({ type: 'extend_prefix', rewriteOnly: false });
    expect((rsp as any).range).toBeUndefined();
    expect((rsp as any).summary).toBeUndefined();
    expect((rsp as any).memorySummary).toBeUndefined();
    expect(snapshots.length).toBeGreaterThan(0);
  });

  it('memory_summarize_to_section includes adjacent anchors when target section is missing', async () => {
    const mockService: any = {
      getMessages: jest.fn().mockResolvedValue({
        messages: [
          {
            seq: 10,
            usermsg: '用户提问',
            sections: [
              { subSeq: 1, type: 'content', content: '助手回答', memoryRevision: 1 },
            ],
          },
        ],
      }),
      findAdjacentSectionAnchors: jest.fn().mockResolvedValue({
        previous: { seq: 10, subSeq: 1 },
        next: { seq: 11, subSeq: 2 },
      }),
    };

    setMemorySummarizeMessageService(mockService);

    const { result } = memorySummarizeToSectionExecutor(
      {
        purpose: '压缩记忆',
        targetSeq: 10,
        targetSubSeq: 99,
        reason: 'periodic',
        summary: '手工摘要',
      },
      { sessionId: 's1', contextPath: '/', seq: 11, data: {} },
    );

    await expect(result).rejects.toThrow('MEMORY_TARGET_NOT_FOUND');
    await expect(result).rejects.toThrow('prev=10.1');
    await expect(result).rejects.toThrow('next=11.2');
  });

  it('memory_query_section returns summary payload and tolerates legacy null fields', async () => {
    const mockService: any = {
      getSection: jest.fn().mockResolvedValue({
        parentSeq: 3,
        subSeq: 1,
        memoryRangeFromSeq: null,
        memoryRangeFromSubSeq: null,
        memoryRangeToSeq: null,
        memoryRangeToSubSeq: null,
        memoryPrevSummarySeq: null,
        memoryPrevSummarySubSeq: null,
        memoryUpdatedAt: null,
        memorySummaryText: '',
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { targetSeq: 3, targetSubSeq: 1, queryType: 'summary' },
      { sessionId: 's1', contextPath: '/', seq: 4, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.queryType).toBe('summary');
    expect(rsp.summary.text).toBeUndefined();
    expect(rsp.summary.prevSummaryAt).toBeUndefined();
    expect(rsp.summary.updatedAt).toBeUndefined();
  });

  it('memory_query_section rejects reasoning sections', async () => {
    const mockService: any = {
      getSection: jest.fn().mockResolvedValue({
        parentSeq: 8,
        subSeq: 1,
        type: 'reasoning',
        completed: true,
        reasoning: 'internal chain of thought',
      }),
    };

    setMemoryQueryMessageService(mockService);

    const { result } = memoryQuerySectionExecutor(
      { targetSeq: 8, targetSubSeq: 1, queryType: 'section_raw' },
      { sessionId: 's1', contextPath: '/', seq: 9, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(false);
    expect(rsp.rejected).toBe(true);
    expect(rsp.reason).toBe('reasoning_not_in_memory');
    expect(rsp.message).toBe('reasoning不在记忆中');
  });

  it('memory_summarize_to_section rewrites summary when manual summary is provided', async () => {
    const mockService: any = {
      getMessages: jest.fn().mockResolvedValue({
        messages: [
          {
            seq: 12,
            usermsg: '问',
            sections: [
              {
                subSeq: 2,
                type: 'content',
                content: '答',
                memorySummaryText: '旧摘要',
                memoryRevision: 2,
              },
            ],
          },
        ],
      }),
      getSection: jest.fn().mockResolvedValue({
        parentSeq: 12,
        subSeq: 2,
        memoryRevision: 2,
      }),
      findNearestMemorySummaryBefore: jest.fn().mockResolvedValue([]),
      saveSectionMemorySummary: jest.fn().mockResolvedValue(undefined),
    };

    setMemorySummarizeMessageService(mockService);

    const { result } = memorySummarizeToSectionExecutor(
      {
        purpose: '刷新摘要',
        targetSeq: 12,
        targetSubSeq: 2,
        reason: 'manual rewrite',
        summary: '新摘要正文',
      },
      { sessionId: 's1', contextPath: '/', seq: 12, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.revision).toBe(3);
    expect(rsp.summarySource).toBe('manual');
    expect(rsp.operation).toEqual({ type: 'extend_prefix', rewriteOnly: false });
    expect((rsp as any).range).toBeUndefined();
  });

  it('context_target_update updates latest context message target', async () => {
    const mockService: any = {
      getLatestSeqByContext: jest.fn().mockResolvedValue(8),
      updateMessageTarget: jest.fn().mockResolvedValue(undefined),
    };

    setContextTargetUpdateMessageService(mockService);

    const { result } = contextTargetUpdateExecutor(
      { target: '收敛到可交付方案' },
      { sessionId: 's1', contextPath: '/planner', seq: 9, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.effectiveAtSeq).toBe(8);
    expect(mockService.updateMessageTarget).toHaveBeenCalledWith(
      's1',
      '/planner',
      8,
      '收敛到可交付方案',
    );
  });

  it('focus_update updates latest context message focus', async () => {
    const mockService: any = {
      getLatestSeqByContext: jest.fn().mockResolvedValue(8),
      updateMessageFocus: jest.fn().mockResolvedValue(undefined),
    };

    setFocusUpdateMessageService(mockService);

    const { result } = focusUpdateExecutor(
      {
        purpose: '聚焦当前预览地址',
        uri: '/api/ssh-environments/env-1/files/home/user/report.pptx',
        title: 'Demo',
      },
      { sessionId: 's1', contextPath: '/planner', seq: 9, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.effectiveAtSeq).toBe(8);
    expect(rsp.focus.type).toBe('ssh_file');
    expect(mockService.updateMessageFocus).toHaveBeenCalledWith(
      's1',
      '/planner',
      8,
      expect.stringContaining('/api/ssh-environments/env-1/files/home/user/report.pptx'),
    );
  });

  it('focus_update accepts mapped app uri', async () => {
    process.env.BASE_DOMAIN = 'higooffice.ai';

    const mockService: any = {
      getLatestSeqByContext: jest.fn().mockResolvedValue(5),
      updateMessageFocus: jest.fn().mockResolvedValue(undefined),
    };

    setFocusUpdateMessageService(mockService);

    const { result } = focusUpdateExecutor(
      {
        purpose: '聚焦映射应用',
        uri: 'https://preview-abcdef1234.higooffice.ai/dashboard',
      },
      { sessionId: 's1', contextPath: '/planner', seq: 9, data: {} },
    );

    const rsp = await result;
    expect(rsp.success).toBe(true);
    expect(rsp.focus.type).toBe('mapped_app');
    expect(mockService.updateMessageFocus).toHaveBeenCalled();
  });

  it('focus_update rejects non-compliant uri', async () => {
    process.env.BASE_DOMAIN = 'higooffice.ai';

    const mockService: any = {
      getLatestSeqByContext: jest.fn().mockResolvedValue(5),
      updateMessageFocus: jest.fn().mockResolvedValue(undefined),
    };

    setFocusUpdateMessageService(mockService);

    const { result } = focusUpdateExecutor(
      {
        purpose: '聚焦外部网址',
        uri: 'https://example.com/anything',
      },
      { sessionId: 's1', contextPath: '/planner', seq: 9, data: {} },
    );

    await expect(result).rejects.toThrow(
      'FOCUS_INVALID_URI: uri must be ssh file resource or mapped app domain',
    );
    expect(mockService.updateMessageFocus).not.toHaveBeenCalled();
  });
});
