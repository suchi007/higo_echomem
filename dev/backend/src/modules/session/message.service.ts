import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Session } from './entities/session.entity';
import { Message } from './entities/message.entity';
import { Section } from './entities/section.entity';
import { AiHandlerService } from './ai-handler.service';

export interface MessageResponse {
  seq: number;
  contextPath: string;
  usermsg: string;
  target?: string;
  focus?: string;
  status: 'generating' | 'completed';  // 由 sections 计算得出
  stopReason?: 'stop' | 'length' | 'error';
  error?: string;
  createdAt: string;
  sections: SectionResponse[];
  lastStreamingChunkIndex: number;      // 由 sections 计算得出
}

export interface SectionResponse {
  subSeq: number;
  type: 'reasoning' | 'content' | 'tool';
  completed: boolean;
  reasoning?: string;
  content?: string;
  toolname?: string;
  toolCallId?: string;  // 模型返回的 tool_call_id
  toolargs?: string;    // JSON 字符串
  argsReady?: boolean;
  toolrsp?: string;     // JSON 字符串
  viewState?: string;   // JSON 字符串
  viewStateEventId?: number;
  toolExecutionState?: 'wait' | 'running' | 'completed' | 'error';
  error?: string;  // 错误信息
  // 注意：lastStreamingChunkIndex 在 API 返回时隐藏
}

export interface SendMessageResult {
  success: boolean;
  latestSeq: number;
  latestContextSeq?: number;
  latestFocus?: LatestFocusSnapshot;
  title?: string;
  messages?: MessageResponse[];
  hasMore?: boolean;
  error?: string;
  message?: string;
}

export interface SectionAnchor {
  seq: number;
  subSeq: number;
}

export interface LatestTargetSnapshot {
  target?: string;
  seq?: number;
  subSeq?: number;
}

export interface LatestFocusSnapshot {
  focus?: string;
  seq?: number;
}

export interface SessionContextPathItem {
  contextPath: string;
  parentContextPath?: string;
  latestSeq?: number;
  latestMessageCreatedAt?: string;
  latestStopReason?: 'stop' | 'length' | 'error';
  latestError?: string;
}

export interface AssemblyMessage {
  seq: number;
  contextPath: string;
  usermsg: string;
  target?: string;
  focus?: string;
  stopReason?: 'stop' | 'length' | 'error';
  error?: string;
  createdAt: string;
  sections: Section[];
}

export interface MessageSeqAnchor {
  seq: number;
}

export interface MessageSeqPageItem {
  seq: number;
  createdAt: string;
  messageStatus: 'generating' | 'completed';
  sectionCount?: number;
  summarySectionCount?: number;
  firstSubSeq?: number;
  lastSubSeq?: number;
}

export interface MessageSeqPageResult {
  items: MessageSeqPageItem[];
  pageSize: number;
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  nextCursorOlder?: number;
  nextCursorNewer?: number;
  latestContextSeq: number;
}

export interface MessageSeqOutlineSection {
  subSeq: number;
  type: 'reasoning' | 'content' | 'tool';
  completed: boolean;
  hasSummary: boolean;
  summaryRevision?: number;
  summaryUpdatedAt?: string;
  toolname?: string;
  toolExecutionState?: 'wait' | 'running' | 'completed' | 'error';
  contentLength?: number;
}

export interface MessageSeqOutlineResult {
  seq: number;
  createdAt: string;
  messageStatus: 'generating' | 'completed';
  hasSummary: boolean;
  sections: MessageSeqOutlineSection[];
}

/**
 * 计算消息状态
 * 只要存在未闭合的 section，消息就是 generating 状态
 */
export function computeMessageStatus(sections: Section[]): 'generating' | 'completed' {
  if (sections.length === 0) return 'generating';
  return sections.some(s => !s.completed) ? 'generating' : 'completed';
}

/**
 * 计算最后 chunk 索引
 */
export function computeLastChunkIndex(sections: Section[]): number {
  if (sections.length === 0) return 0;
  return sections[sections.length - 1].lastChunkIndex;
}

@Injectable()
export class MessageService implements OnModuleInit {
  private readonly logger = new Logger(MessageService.name);
  private aiHandlerService?: AiHandlerService;

  constructor(
    private readonly moduleRef: ModuleRef,
    @InjectRepository(Session)
    private sessionRepository: Repository<Session>,
    @InjectRepository(Message)
    private messageRepository: Repository<Message>,
    @InjectRepository(Section)
    private sectionRepository: Repository<Section>,
  ) {}

  onModuleInit(): void {
    this.aiHandlerService = this.moduleRef.get(AiHandlerService, { strict: false });
  }

  /**
   * 获取 session 内最新的消息序号
   */
  async getLatestSeq(sessionId: string): Promise<number> {
    const result = await this.messageRepository
      .createQueryBuilder('message')
      .select('MAX(message.seq)', 'maxSeq')
      .where('message.sessionId = :sessionId', { sessionId })
      .getRawOne();
    
    return result?.maxSeq || 0;
  }

  async getLatestSeqByContext(sessionId: string, contextPath: string): Promise<number> {
    const result = await this.messageRepository
      .createQueryBuilder('message')
      .select('MAX(message.seq)', 'maxSeq')
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .getRawOne();

    return result?.maxSeq || 0;
  }

  async getSessionContextPathItems(sessionId: string): Promise<SessionContextPathItem[]> {
    const rows = await this.messageRepository
      .createQueryBuilder('message')
      .select('message.contextPath', 'contextPath')
      .addSelect('MAX(message.seq)', 'latestSeq')
      .addSelect('MAX(message.createdAt)', 'latestMessageCreatedAt')
      .addSelect((subQuery) =>
        subQuery
          .select('latest.stopReason')
          .from(Message, 'latest')
          .where('latest.sessionId = message.sessionId')
          .andWhere('latest.contextPath = message.contextPath')
          .orderBy('latest.seq', 'DESC')
          .limit(1),
      'latestStopReason')
      .addSelect((subQuery) =>
        subQuery
          .select('latest.error')
          .from(Message, 'latest')
          .where('latest.sessionId = message.sessionId')
          .andWhere('latest.contextPath = message.contextPath')
          .orderBy('latest.seq', 'DESC')
          .limit(1),
      'latestError')
      .where('message.sessionId = :sessionId', { sessionId })
      .groupBy('message.contextPath')
      .orderBy('message.contextPath', 'ASC')
      .getRawMany<{
        contextPath: string;
        latestSeq: string | number | null;
        latestMessageCreatedAt: Date | string | null;
        latestStopReason: string | null;
        latestError: string | null;
      }>();

    const items: SessionContextPathItem[] = rows
      .map((row) => {
        const contextPath = row.contextPath || '/';
        const latestSeq = row.latestSeq == null ? undefined : Number(row.latestSeq);
        const latestMessageCreatedAt = row.latestMessageCreatedAt
          ? new Date(row.latestMessageCreatedAt).toISOString()
          : undefined;
        const stopReasonRaw = row.latestStopReason;
        const latestStopReason: SessionContextPathItem['latestStopReason'] =
          stopReasonRaw === 'stop' || stopReasonRaw === 'length' || stopReasonRaw === 'error'
            ? stopReasonRaw
            : undefined;
        const latestError = row.latestError || undefined;
        const parentContextPath = this.getParentContextPath(contextPath);
        return {
          contextPath,
          parentContextPath,
          latestSeq: Number.isFinite(latestSeq) ? latestSeq : undefined,
          latestMessageCreatedAt,
          latestStopReason,
          latestError,
        };
      })
      .filter((item, index, arr) => arr.findIndex((x) => x.contextPath === item.contextPath) === index);

    if (!items.some((item) => item.contextPath === '/')) {
      items.unshift({
        contextPath: '/',
        parentContextPath: undefined,
        latestSeq: undefined,
        latestMessageCreatedAt: undefined,
        latestStopReason: undefined,
        latestError: undefined,
      });
    }

    return items.sort((a, b) => a.contextPath.localeCompare(b.contextPath));
  }

  private getParentContextPath(contextPath: string): string | undefined {
    if (contextPath === '/') {
      return undefined;
    }

    const lastSlashIndex = contextPath.lastIndexOf('/');
    if (lastSlashIndex <= 0) {
      return '/';
    }

    const parent = contextPath.slice(0, lastSlashIndex);
    return parent || '/';
  }

  async getLatestTarget(
    sessionId: string,
    contextPath: string,
    upToSeq?: number,
  ): Promise<string | undefined> {
    const query = this.messageRepository
      .createQueryBuilder('message')
      .select(['message.target'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .andWhere('message.target IS NOT NULL')
      .andWhere("message.target <> ''")
      .orderBy('message.seq', 'DESC')
      .take(1);

    if (upToSeq !== undefined) {
      query.andWhere('message.seq <= :upToSeq', { upToSeq });
    }

    const row = await query.getOne();
    return row?.target || undefined;
  }

  async getSessionOwnerId(sessionId: string): Promise<string | undefined> {
    const row = await this.sessionRepository
      .createQueryBuilder('session')
      .select(['session.userId'])
      .where('session.id = :sessionId', { sessionId })
      .getOne();

    return row?.userId;
  }

  async getLatestAssistantContentMessage(
    sessionId: string,
    contextPath: string,
    beforeSeq: number,
  ): Promise<{ role: 'assistant'; content: string } | null> {
    const section = await this.sectionRepository
      .createQueryBuilder('section')
      .select(['section.content'])
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere('section.parentSeq < :beforeSeq', { beforeSeq })
      .andWhere('section.type = :type', { type: 'content' })
      .andWhere('section.completed = :completed', { completed: true })
      .andWhere('section.content IS NOT NULL')
      .andWhere("section.content <> ''")
      .orderBy('section.parentSeq', 'DESC')
      .addOrderBy('section.subSeq', 'DESC')
      .take(1)
      .getOne();

    if (!section?.content) {
      return null;
    }

    return {
      role: 'assistant',
      content: section.content,
    };
  }

  async getLatestTargetSnapshot(
    sessionId: string,
    contextPath: string,
    upToSeq?: number,
  ): Promise<LatestTargetSnapshot> {
    const query = this.messageRepository
      .createQueryBuilder('message')
      .select(['message.seq', 'message.target'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .andWhere('message.target IS NOT NULL')
      .andWhere("message.target <> ''")
      .orderBy('message.seq', 'DESC')
      .take(1);

    if (upToSeq !== undefined) {
      query.andWhere('message.seq <= :upToSeq', { upToSeq });
    }

    const latestMessage = await query.getOne();
    if (!latestMessage || !latestMessage.target) {
      return {};
    }

    const latestTarget = latestMessage.target;
    const latestSeq = latestMessage.seq;

    const latestTargetToolSection = await this.sectionRepository
      .createQueryBuilder('section')
      .select(['section.subSeq'])
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere('section.parentSeq = :parentSeq', { parentSeq: latestSeq })
      .andWhere('section.type = :sectionType', { sectionType: 'tool' })
      .andWhere('section.toolname = :toolName', { toolName: 'context_target_update' })
      .orderBy('section.subSeq', 'DESC')
      .take(1)
      .getOne();

    return {
      target: latestTarget,
      seq: latestSeq,
      subSeq: latestTargetToolSection?.subSeq,
    };
  }

  async updateMessageTarget(
    sessionId: string,
    contextPath: string,
    seq: number,
    target: string,
  ): Promise<void> {
    await this.messageRepository
      .createQueryBuilder()
      .update(Message)
      .set({ target: target.slice(0, 1024) })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('seq = :seq', { seq })
      .execute();
  }

  /**
   * 解析 contextPath 通配符，返回匹配条件
   */
  private parseContextPath(contextPath: string): { condition: string; params: any } {
    if (contextPath === '/*') {
      // 匹配所有上下文
      return { condition: '1=1', params: {} };
    } else if (contextPath.endsWith('/*')) {
      // 匹配指定路径及其子路径
      const prefix = contextPath.slice(0, -2); // 去掉 /*
      return { 
        condition: '(message.contextPath = :path OR message.contextPath LIKE :prefix)',
        params: { path: prefix, prefix: `${prefix}/%` }
      };
    } else {
      // 精确匹配
      return { 
        condition: 'message.contextPath = :path',
        params: { path: contextPath }
      };
    }
  }

/**
 * 获取历史消息
 * @param afterSeq 左边界（不包含），用于向下翻页，查询 seq > afterSeq 的消息
 * @param beforeSeq 右边界（不包含），用于向上翻页，查询 seq < beforeSeq 的消息
 * @param limit 返回消息数量限制
 */
  async getMessages(
    sessionId: string,
    afterSeq?: number | 'before_head',
    contextPath: string = '/',
    beforeSeq?: number | 'after_tail',
    limit: number = 20,
  ): Promise<{ messages: MessageResponse[]; latestSeq: number; latestContextSeq: number; hasMore: boolean }> {
    const contextCondition = this.parseContextPath(contextPath);
    
    // 处理特殊值
    let effectiveAfterSeq: number | undefined;
    if (afterSeq === 'before_head') {
      effectiveAfterSeq = 0;  // 从最开始查询，seq > 0
    } else {
      effectiveAfterSeq = afterSeq;
    }

    let effectiveBeforeSeq: number | undefined;
    if (beforeSeq === 'after_tail') {
      effectiveBeforeSeq = undefined;  // 查询最新消息，不限制左边界
    } else {
      effectiveBeforeSeq = beforeSeq;
    }

    let messages: Message[];
    let hasMore: boolean;

    // 判断使用哪个参数：afterSeq 优先，否则使用 beforeSeq
    const useAfterSeq = effectiveAfterSeq !== undefined;

    if (useAfterSeq) {
      // afterSeq 场景：查询 seq >= afterSeq 的最早 limit+1 条（向新翻页）
      // 注意：使用 >= 包含边界，发送消息后 afterSeq+1 才能查到新消息
      const query = this.messageRepository
        .createQueryBuilder('message')
        .where('message.sessionId = :sessionId', { sessionId })
        .andWhere(contextCondition.condition, contextCondition.params)
        .andWhere('message.seq >= :afterSeq', { afterSeq: effectiveAfterSeq })
        .orderBy('message.seq', 'ASC')  // 升序取最早
        .take(limit + 1);  // 多取一条用于判断 hasMore

      messages = await query.getMany();
      hasMore = messages.length > limit;
      messages = messages.slice(0, limit);  // 取前 limit 条（已按升序排列）
    } else {
      // beforeSeq 场景：查询 seq < beforeSeq 的最新 limit+1 条（向旧翻页）
      // beforeSeq='after_tail' 时 effectiveBeforeSeq 为 undefined，表示不限制上限
      const query = this.messageRepository
        .createQueryBuilder('message')
        .where('message.sessionId = :sessionId', { sessionId })
        .andWhere(contextCondition.condition, contextCondition.params);

      // 只有 effectiveBeforeSeq 有值时才添加条件
      // beforeSeq 语义为“右边界不包含”，所以必须使用 <
      if (effectiveBeforeSeq !== undefined) {
        query.andWhere('message.seq < :beforeSeq', { beforeSeq: effectiveBeforeSeq });
      }

      query.orderBy('message.seq', 'DESC')  // 降序取最新
        .take(limit + 1);  // 多取一条用于判断 hasMore

      messages = await query.getMany();
      hasMore = messages.length > limit;
      messages = messages.slice(0, limit).reverse();  // 转为升序返回
    }

    if (messages.length === 0) {
      const latestSeq = await this.getLatestSeq(sessionId);
      const latestContextSeq = contextPath.includes('*')
        ? latestSeq
        : await this.getLatestSeqByContext(sessionId, contextPath);
      return { messages: [], latestSeq, latestContextSeq, hasMore: false };
    }

    // 获取这些消息的 sections
    const seqs = messages.map(m => m.seq);
    const contextPaths = [...new Set(messages.map((m) => m.contextPath))];
    const sections = await this.sectionRepository
      .createQueryBuilder('section')
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.parentSeq IN (:...seqs)', { seqs })
      .andWhere('section.contextPath IN (:...contextPaths)', { contextPaths })
      .orderBy('section.parentSeq', 'ASC')
      .addOrderBy('section.subSeq', 'ASC')
      .getMany();

    await this.compensateStaleRunningToolSections(sections);

    // 按 contextPath + parentSeq 分组，支持 context 内独享 seq。
    const sectionsByParent = new Map<string, Section[]>();
    for (const section of sections) {
      const key = `${section.contextPath}:${section.parentSeq}`;
      if (!sectionsByParent.has(key)) {
        sectionsByParent.set(key, []);
      }
      sectionsByParent.get(key)!.push(section);
    }

    // 构建响应
    const messageResponses: MessageResponse[] = messages.map(msg => {
      const key = `${msg.contextPath}:${msg.seq}`;
      const msgSections = sectionsByParent.get(key) || [];
      return this.toMessageResponse(msg, msgSections);
    });

    // 获取 session 级别的最新序号
    const latestSeq = await this.getLatestSeq(sessionId);
    const latestContextSeq = contextPath.includes('*')
      ? latestSeq
      : await this.getLatestSeqByContext(sessionId, contextPath);

    return { messages: messageResponses, latestSeq, latestContextSeq, hasMore };
  }

  /**
   * 获取用于上下文组装的历史消息。
   * 与 getMessages 不同：返回完整 Section 实体（含 memory_* 字段），避免 DTO 裁剪。
   */
  async getMessagesForContextAssembly(
    sessionId: string,
    afterSeq?: number | 'before_head',
    contextPath: string = '/',
    beforeSeq?: number | 'after_tail',
    limit: number = 20,
  ): Promise<{ messages: AssemblyMessage[]; latestSeq: number; latestContextSeq: number; hasMore: boolean }> {
    const contextCondition = this.parseContextPath(contextPath);

    let effectiveAfterSeq: number | undefined;
    if (afterSeq === 'before_head') {
      effectiveAfterSeq = 0;
    } else {
      effectiveAfterSeq = afterSeq;
    }

    let effectiveBeforeSeq: number | undefined;
    if (beforeSeq === 'after_tail') {
      effectiveBeforeSeq = undefined;
    } else {
      effectiveBeforeSeq = beforeSeq;
    }

    let messages: Message[];
    let hasMore: boolean;
    const useAfterSeq = effectiveAfterSeq !== undefined;

    if (useAfterSeq) {
      const query = this.messageRepository
        .createQueryBuilder('message')
        .where('message.sessionId = :sessionId', { sessionId })
        .andWhere(contextCondition.condition, contextCondition.params)
        .andWhere('message.seq >= :afterSeq', { afterSeq: effectiveAfterSeq })
        .orderBy('message.seq', 'ASC')
        .take(limit + 1);

      messages = await query.getMany();
      hasMore = messages.length > limit;
      messages = messages.slice(0, limit);
    } else {
      const query = this.messageRepository
        .createQueryBuilder('message')
        .where('message.sessionId = :sessionId', { sessionId })
        .andWhere(contextCondition.condition, contextCondition.params);

      if (effectiveBeforeSeq !== undefined) {
        query.andWhere('message.seq < :beforeSeq', { beforeSeq: effectiveBeforeSeq });
      }

      query.orderBy('message.seq', 'DESC')
        .take(limit + 1);

      messages = await query.getMany();
      hasMore = messages.length > limit;
      messages = messages.slice(0, limit).reverse();
    }

    if (messages.length === 0) {
      const latestSeq = await this.getLatestSeq(sessionId);
      const latestContextSeq = contextPath.includes('*')
        ? latestSeq
        : await this.getLatestSeqByContext(sessionId, contextPath);
      return { messages: [], latestSeq, latestContextSeq, hasMore: false };
    }

    const seqs = messages.map((m) => m.seq);
    const contextPaths = [...new Set(messages.map((m) => m.contextPath))];
    const sections = await this.sectionRepository
      .createQueryBuilder('section')
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.parentSeq IN (:...seqs)', { seqs })
      .andWhere('section.contextPath IN (:...contextPaths)', { contextPaths })
      .orderBy('section.parentSeq', 'ASC')
      .addOrderBy('section.subSeq', 'ASC')
      .getMany();

    await this.compensateStaleRunningToolSections(sections);

    const sectionsByParent = new Map<string, Section[]>();
    for (const section of sections) {
      const key = `${section.contextPath}:${section.parentSeq}`;
      if (!sectionsByParent.has(key)) {
        sectionsByParent.set(key, []);
      }
      sectionsByParent.get(key)!.push(section);
    }

    const assemblyMessages: AssemblyMessage[] = messages.map((msg) => {
      const key = `${msg.contextPath}:${msg.seq}`;
      return {
        seq: msg.seq,
        contextPath: msg.contextPath,
        usermsg: msg.usermsg,
        target: msg.target || undefined,
        focus: msg.focus || undefined,
        stopReason: msg.stopReason as 'stop' | 'length' | 'error' | undefined,
        error: msg.error,
        createdAt: msg.createdAt.toISOString(),
        sections: sectionsByParent.get(key) || [],
      };
    });

    const latestSeq = await this.getLatestSeq(sessionId);
    const latestContextSeq = contextPath.includes('*')
      ? latestSeq
      : await this.getLatestSeqByContext(sessionId, contextPath);

    return { messages: assemblyMessages, latestSeq, latestContextSeq, hasMore };
  }

  private async compensateStaleRunningToolSections(sections: Section[]): Promise<void> {
    if (!this.aiHandlerService) {
      return;
    }

    const staleSections = sections.filter((section) => {
      if (section.type !== 'tool' || section.toolExecutionState !== 'running') {
        return false;
      }

      return !this.aiHandlerService!.hasHandler(section.sessionId, section.contextPath, section.parentSeq);
    });

    if (staleSections.length === 0) {
      return;
    }

    const staleMessage = 'Tool execution was interrupted because the backend restarted unexpectedly.';

    await Promise.all(staleSections.map(async (section) => {
      await this.updateSectionContent(section.sessionId, section.parentSeq, section.contextPath, section.subSeq, {
        toolExecutionState: 'error',
        error: section.error || staleMessage,
        completed: true,
      });

      section.toolExecutionState = 'error';
      section.completed = true;
      if (!section.error) {
        section.error = staleMessage;
      }
    }));

    this.logger.warn(
      `[getMessages] Compensated ${staleSections.length} stale running tool sections after handler loss`,
    );
  }

  /**
   * 创建对话轮次（用户消息 + 助手响应占位）
   */
  async createMessage(
    sessionId: string,
    usermsg: string,
    contextPath: string = '/',
    images?: string[],
  ): Promise<Message> {
    const maxAttempts = 5;

    // 无显式事务：避免 SQLite 在并发下出现 transaction within transaction。
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // 获取当前 context_path 下最大序号（context 内独享偏序）
      const maxSeqRaw = await this.messageRepository
        .createQueryBuilder('message')
        .select('MAX(message.seq)', 'maxSeq')
        .where('message.sessionId = :sessionId', { sessionId })
        .andWhere('message.contextPath = :contextPath', { contextPath })
        .getRawOne<{ maxSeq?: number | string | null }>();

      const nextSeq = Number(maxSeqRaw?.maxSeq ?? 0) + 1;

      // 用户消息内容（可能包含图片）
      const usermsgContent = images && images.length > 0
        ? JSON.stringify({ content: usermsg, images })
        : usermsg;

      try {
        const message = this.messageRepository.create({
          seq: nextSeq,
          sessionId,
          contextPath,
          usermsg: usermsgContent,
        });
        return await this.messageRepository.save(message);
      } catch (error) {
        if (attempt < maxAttempts && this.isMessageSeqConflictError(error)) {
          this.logger.warn(
            `[createMessage] Sequence conflict for ${sessionId}:${contextPath} at seq=${nextSeq}, retry ${attempt}/${maxAttempts}`,
          );
          continue;
        }
        throw error;
      }
    }

    throw new Error('Failed to create message after retrying sequence allocation');
  }

  private isMessageSeqConflictError(error: unknown): boolean {
    const err = error as { code?: string; message?: string } | undefined;
    const code = (err?.code || '').toUpperCase();
    const message = (err?.message || '').toLowerCase();

    if (code === 'SQLITE_CONSTRAINT' || code === 'ER_DUP_ENTRY') {
      return true;
    }

    return message.includes('unique constraint failed')
      || message.includes('duplicate entry')
      || message.includes('primary');
  }

  /**
   * 创建 section
   */
  async createSection(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    data: {
      type: 'reasoning' | 'content' | 'tool';
      reasoning?: string;
      content?: string;
      toolname?: string;
      toolCallId?: string;
      toolargs?: string;
      argsReady?: boolean;
      toolrsp?: string;
      viewState?: string;
      viewStateEventId?: number;
      toolExecutionState?: 'wait' | 'running' | 'error' | 'completed';
      error?: string;
      completed?: boolean;
      lastChunkIndex?: number;
    },
  ): Promise<Section> {
    const messageId = await this.getMessageIdBySeq(sessionId, parentSeq, contextPath);

    // 获取下一个 subSeq
    const maxSubSeq = await this.sectionRepository
      .createQueryBuilder('section')
      .select('MAX(section.subSeq)', 'maxSubSeq')
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.parentSeq = :parentSeq', { parentSeq })
      .getRawOne();

    const nextSubSeq = (maxSubSeq?.maxSubSeq || 0) + 1;

    // 直接插入
    await this.sectionRepository
      .createQueryBuilder()
      .insert()
      .into(Section)
      .values({
        parentSeq,
        subSeq: nextSubSeq,
        sessionId,
        messageId,
        contextPath,
        type: data.type,
        completed: data.completed ?? false,
        lastChunkIndex: data.lastChunkIndex ?? 0,
        reasoning: data.reasoning ?? undefined,
        content: data.content ?? undefined,
        toolname: data.toolname ?? undefined,
        toolCallId: data.toolCallId ?? undefined,
        toolargs: data.toolargs ?? undefined,  // 保留空字符串，避免参数被吞
        argsReady: data.argsReady ?? false,
        toolrsp: data.toolrsp ?? undefined,
        viewState: data.viewState ?? undefined,
        viewStateEventId: data.viewStateEventId ?? undefined,
        toolExecutionState: data.toolExecutionState ?? undefined,
        error: data.error ?? undefined,
      })
      .execute();

    // 返回创建的 section
    return this.sectionRepository.findOneOrFail({
      where: { sessionId, contextPath, parentSeq, subSeq: nextSubSeq },
    });
  }

  private async getMessageIdBySeq(
    sessionId: string,
    seq: number,
    contextPath: string,
  ): Promise<string | undefined> {
    const row = await this.messageRepository
      .createQueryBuilder('message')
      .select(['message.id'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.seq = :seq', { seq })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .getOne();

    return row?.id;
  }

  /**
   * 获取消息的所有 sections
   */
  async getSections(sessionId: string, parentSeq: number, contextPath?: string): Promise<Section[]> {
    const where = contextPath
      ? { sessionId, parentSeq, contextPath }
      : { sessionId, parentSeq };

    return this.sectionRepository.find({
      where,
      order: { subSeq: 'ASC' },
    });
  }

  async getMessageBySeq(
    sessionId: string,
    contextPath: string,
    seq: number,
  ): Promise<Message | null> {
    return this.messageRepository.findOne({
      where: {
        sessionId,
        contextPath,
        seq,
      },
    });
  }

  async getSection(
    sessionId: string,
    contextPath: string,
    parentSeq: number,
    subSeq: number,
  ): Promise<Section | null> {
    return this.sectionRepository.findOne({
      where: { sessionId, contextPath, parentSeq, subSeq },
    });
  }

  async findAdjacentSectionAnchors(
    sessionId: string,
    contextPath: string,
    targetSeq: number,
    targetSubSeq: number,
  ): Promise<{ previous?: SectionAnchor; next?: SectionAnchor }> {
    const previous = await this.sectionRepository
      .createQueryBuilder('section')
      .select(['section.parentSeq AS parentSeq', 'section.subSeq AS subSeq'])
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere(
        '(section.parentSeq < :targetSeq OR (section.parentSeq = :targetSeq AND section.subSeq < :targetSubSeq))',
        { targetSeq, targetSubSeq },
      )
      .orderBy('section.parentSeq', 'DESC')
      .addOrderBy('section.subSeq', 'DESC')
      .limit(1)
      .getRawOne<{ parentSeq?: string | number; subSeq?: string | number }>();

    const next = await this.sectionRepository
      .createQueryBuilder('section')
      .select(['section.parentSeq AS parentSeq', 'section.subSeq AS subSeq'])
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere(
        '(section.parentSeq > :targetSeq OR (section.parentSeq = :targetSeq AND section.subSeq > :targetSubSeq))',
        { targetSeq, targetSubSeq },
      )
      .orderBy('section.parentSeq', 'ASC')
      .addOrderBy('section.subSeq', 'ASC')
      .limit(1)
      .getRawOne<{ parentSeq?: string | number; subSeq?: string | number }>();

    const toAnchor = (row?: { parentSeq?: string | number; subSeq?: string | number }): SectionAnchor | undefined => {
      if (!row) {
        return undefined;
      }
      const seq = Number(row.parentSeq);
      const subSeq = Number(row.subSeq);
      if (!Number.isInteger(seq) || !Number.isInteger(subSeq)) {
        return undefined;
      }
      return { seq, subSeq };
    };

    return {
      previous: toAnchor(previous),
      next: toAnchor(next),
    };
  }

  async findAdjacentMessageSeqAnchors(
    sessionId: string,
    contextPath: string,
    targetSeq: number,
  ): Promise<{ previous?: MessageSeqAnchor; next?: MessageSeqAnchor }> {
    const previous = await this.messageRepository
      .createQueryBuilder('message')
      .select(['message.seq AS seq'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .andWhere('message.seq < :targetSeq', { targetSeq })
      .orderBy('message.seq', 'DESC')
      .limit(1)
      .getRawOne<{ seq?: string | number }>();

    const next = await this.messageRepository
      .createQueryBuilder('message')
      .select(['message.seq AS seq'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .andWhere('message.seq > :targetSeq', { targetSeq })
      .orderBy('message.seq', 'ASC')
      .limit(1)
      .getRawOne<{ seq?: string | number }>();

    const toAnchor = (row?: { seq?: string | number }): MessageSeqAnchor | undefined => {
      if (!row) {
        return undefined;
      }
      const seq = Number(row.seq);
      if (!Number.isInteger(seq)) {
        return undefined;
      }
      return { seq };
    };

    return {
      previous: toAnchor(previous),
      next: toAnchor(next),
    };
  }

  async listSeqPageByContext(
    sessionId: string,
    contextPath: string,
    options: {
      pageSize: number;
      cursorBeforeSeq?: number;
      cursorAfterSeq?: number;
      includeStats?: boolean;
    },
  ): Promise<MessageSeqPageResult> {
    const includeStats = options.includeStats !== false;
    let query = this.messageRepository
      .createQueryBuilder('message')
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath });

    let mode: 'latest' | 'before' | 'after' = 'latest';
    if (options.cursorBeforeSeq !== undefined) {
      mode = 'before';
      query = query
        .andWhere('message.seq < :cursorBeforeSeq', { cursorBeforeSeq: options.cursorBeforeSeq })
        .orderBy('message.seq', 'DESC');
    } else if (options.cursorAfterSeq !== undefined) {
      mode = 'after';
      query = query
        .andWhere('message.seq > :cursorAfterSeq', { cursorAfterSeq: options.cursorAfterSeq })
        .orderBy('message.seq', 'ASC');
    } else {
      query = query.orderBy('message.seq', 'DESC');
    }

    const rows = await query.take(options.pageSize + 1).getMany();
    const hasDirectionalMore = rows.length > options.pageSize;
    const pageRows = rows.slice(0, options.pageSize);
    const orderedRows = mode === 'after' ? pageRows : pageRows.reverse();

    const seqs = orderedRows.map((m) => m.seq);
    let statsBySeq = new Map<number, {
      sectionCount: number;
      summarySectionCount: number;
      firstSubSeq?: number;
      lastSubSeq?: number;
      status: 'generating' | 'completed';
    }>();

    if (seqs.length > 0 && includeStats) {
      const sections = await this.sectionRepository
        .createQueryBuilder('section')
        .where('section.sessionId = :sessionId', { sessionId })
        .andWhere('section.contextPath = :contextPath', { contextPath })
        .andWhere('section.parentSeq IN (:...seqs)', { seqs })
        .orderBy('section.parentSeq', 'ASC')
        .addOrderBy('section.subSeq', 'ASC')
        .getMany();

      const grouped = new Map<number, Section[]>();
      for (const section of sections) {
        if (!grouped.has(section.parentSeq)) {
          grouped.set(section.parentSeq, []);
        }
        grouped.get(section.parentSeq)!.push(section);
      }

      for (const seq of seqs) {
        const seqSections = grouped.get(seq) || [];
        const summarySectionCount = seqSections.filter((section) => this.hasSectionSummary(section)).length;
        const firstSubSeq = seqSections.length > 0 ? seqSections[0].subSeq : undefined;
        const lastSubSeq = seqSections.length > 0 ? seqSections[seqSections.length - 1].subSeq : undefined;
        statsBySeq.set(seq, {
          sectionCount: seqSections.length,
          summarySectionCount,
          firstSubSeq,
          lastSubSeq,
          status: computeMessageStatus(seqSections),
        });
      }
    }

    const items: MessageSeqPageItem[] = orderedRows.map((row) => {
      const stats = statsBySeq.get(row.seq);
      return {
        seq: row.seq,
        createdAt: row.createdAt.toISOString(),
        messageStatus: stats?.status ?? 'generating',
        sectionCount: stats?.sectionCount,
        summarySectionCount: stats?.summarySectionCount,
        firstSubSeq: stats?.firstSubSeq,
        lastSubSeq: stats?.lastSubSeq,
      };
    });

    const latestContextSeq = await this.getLatestSeqByContext(sessionId, contextPath);

    let hasMoreOlder = false;
    let hasMoreNewer = false;
    if (mode === 'latest') {
      hasMoreOlder = hasDirectionalMore;
      hasMoreNewer = false;
    } else if (mode === 'before') {
      hasMoreOlder = hasDirectionalMore;
      hasMoreNewer = true;
    } else {
      hasMoreNewer = hasDirectionalMore;
      hasMoreOlder = items.length > 0;
    }

    const firstSeq = items.length > 0 ? items[0].seq : undefined;
    const lastSeq = items.length > 0 ? items[items.length - 1].seq : undefined;

    return {
      items,
      pageSize: options.pageSize,
      hasMoreOlder,
      hasMoreNewer,
      nextCursorOlder: hasMoreOlder && firstSeq !== undefined ? firstSeq : undefined,
      nextCursorNewer: hasMoreNewer && lastSeq !== undefined ? lastSeq : undefined,
      latestContextSeq,
    };
  }

  async getSeqOutline(
    sessionId: string,
    contextPath: string,
    targetSeq: number,
    options?: {
      includeSummaryMeta?: boolean;
      includeToolMeta?: boolean;
    },
  ): Promise<MessageSeqOutlineResult | null> {
    const message = await this.messageRepository.findOne({
      where: { sessionId, contextPath, seq: targetSeq },
    });

    if (!message) {
      return null;
    }

    const sections = await this.sectionRepository
      .createQueryBuilder('section')
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere('section.parentSeq = :targetSeq', { targetSeq })
      .orderBy('section.subSeq', 'ASC')
      .getMany();

    const includeSummaryMeta = options?.includeSummaryMeta !== false;
    const includeToolMeta = options?.includeToolMeta !== false;

    const outlineSections: MessageSeqOutlineSection[] = sections.map((section) => {
      const hasSummary = this.hasSectionSummary(section);
      const isTool = section.type === 'tool';
      return {
        subSeq: section.subSeq,
        type: section.type,
        completed: section.completed,
        hasSummary,
        summaryRevision: includeSummaryMeta && hasSummary ? section.memoryRevision : undefined,
        summaryUpdatedAt: includeSummaryMeta && section.memoryUpdatedAt
          ? section.memoryUpdatedAt.toISOString()
          : undefined,
        toolname: includeToolMeta && isTool ? section.toolname || undefined : undefined,
        toolExecutionState: includeToolMeta && isTool ? section.toolExecutionState || undefined : undefined,
        contentLength: section.type === 'content' && section.content
          ? section.content.length
          : undefined,
      };
    });

    return {
      seq: message.seq,
      createdAt: message.createdAt.toISOString(),
      messageStatus: computeMessageStatus(sections),
      hasSummary: outlineSections.some((section) => section.hasSummary),
      sections: outlineSections,
    };
  }

  private hasSectionSummary(section: Section): boolean {
    if (typeof section.memorySummaryText === 'string' && section.memorySummaryText.trim() !== '') {
      return true;
    }

    const viewStateSummary = this.readSummaryFieldFromJson(section.viewState);
    if (viewStateSummary) {
      return true;
    }

    const toolRspSummary = this.readSummaryFieldFromJson(section.toolrsp);
    return Boolean(toolRspSummary);
  }

  private readSummaryFieldFromJson(raw?: string | null): string | undefined {
    if (!raw || raw.trim() === '') {
      return undefined;
    }

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const summary = (parsed as Record<string, unknown>).summary;
        if (typeof summary === 'string' && summary.trim() !== '') {
          return summary;
        }
      }
    } catch {
      return undefined;
    }

    return undefined;
  }

  /**
   * 转换为响应格式
   * 每条 message 记录代表一个对话轮次，包含用户消息和助手响应（sections）
   * status 和 lastStreamingChunkIndex 由 sections 计算得出
   */
  private toMessageResponse(message: Message, sections: Section[]): MessageResponse {
    return {
      seq: message.seq,
      contextPath: message.contextPath,
      usermsg: message.usermsg,
      target: message.target || undefined,
      focus: message.focus || undefined,
      status: computeMessageStatus(sections),
      stopReason: message.stopReason as 'stop' | 'length' | 'error' | undefined,
      error: message.error,
      createdAt: message.createdAt.toISOString(),
      sections: sections.map(s => this.toSectionResponse(s)),
      lastStreamingChunkIndex: computeLastChunkIndex(sections),
    };
  }

  /**
   * 更新消息的 stopReason 和 error
   * 在消息完成或出错时调用
   */
  async updateMessageStopReason(
    sessionId: string,
    seq: number,
    contextPath: string,
    stopReason: 'stop' | 'length' | 'error',
    error?: string,
  ): Promise<void> {
    const updateData: any = { stopReason };
    if (error !== undefined) {
      updateData.error = error;
    }

    await this.messageRepository
      .createQueryBuilder()
      .update(Message)
      .set(updateData)
      .where('session_id = :sessionId', { sessionId })
      .andWhere('seq = :seq', { seq })
      .andWhere('context_path = :contextPath', { contextPath })
      .execute();
  }

  async getLatestFocusSnapshot(
    sessionId: string,
    contextPath: string,
    upToSeq?: number,
  ): Promise<LatestFocusSnapshot> {
    const query = this.messageRepository
      .createQueryBuilder('message')
      .select(['message.seq', 'message.focus'])
      .where('message.sessionId = :sessionId', { sessionId })
      .andWhere('message.contextPath = :contextPath', { contextPath })
      .andWhere('message.focus IS NOT NULL')
      .andWhere("message.focus <> ''")
      .orderBy('message.seq', 'DESC')
      .take(1);

    if (upToSeq !== undefined) {
      query.andWhere('message.seq <= :upToSeq', { upToSeq });
    }

    const latestMessage = await query.getOne();
    if (!latestMessage?.focus) {
      return {};
    }

    return {
      focus: latestMessage.focus,
      seq: latestMessage.seq,
    };
  }

  async updateMessageFocus(
    sessionId: string,
    contextPath: string,
    seq: number,
    focus: string,
  ): Promise<void> {
    await this.messageRepository
      .createQueryBuilder()
      .update(Message)
      .set({ focus })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('seq = :seq', { seq })
      .execute();
  }

  private toSectionResponse(section: Section): SectionResponse {
    return {
      subSeq: section.subSeq,
      type: section.type,
      completed: section.completed,
      reasoning: section.type === 'reasoning' ? section.reasoning || undefined : undefined,
      content: section.type === 'content' ? section.content || undefined : undefined,
      toolname: section.type === 'tool' ? section.toolname || undefined : undefined,
      toolCallId: section.type === 'tool' ? section.toolCallId || undefined : undefined,
      toolargs: section.type === 'tool' ? section.toolargs || undefined : undefined,
      argsReady: section.type === 'tool' ? section.argsReady : undefined,
      toolrsp: section.type === 'tool' ? section.toolrsp || undefined : undefined,
      viewState: section.type === 'tool' ? section.viewState || undefined : undefined,
      viewStateEventId: section.type === 'tool' ? section.viewStateEventId ?? undefined : undefined,
      toolExecutionState: section.type === 'tool' ? section.toolExecutionState || undefined : undefined,
      error: section.type === 'tool' ? section.error || undefined : undefined,
    };
  }

  async saveSectionMemorySummary(
    sessionId: string,
    contextPath: string,
    parentSeq: number,
    subSeq: number,
    data: {
      summaryText: string;
      rangeFromSeq: number;
      rangeFromSubSeq: number;
      rangeToSeq: number;
      rangeToSubSeq: number;
      prevSummarySeq?: number;
      prevSummarySubSeq?: number;
      revision?: number;
      source?: 'auto' | 'manual';
    },
  ): Promise<void> {
    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set({
        memorySummaryText: data.summaryText,
        memoryRangeFromSeq: data.rangeFromSeq,
        memoryRangeFromSubSeq: data.rangeFromSubSeq,
        memoryRangeToSeq: data.rangeToSeq,
        memoryRangeToSubSeq: data.rangeToSubSeq,
        memoryPrevSummarySeq: data.prevSummarySeq,
        memoryPrevSummarySubSeq: data.prevSummarySubSeq,
        memoryUpdatedAt: new Date(),
        memoryRevision: data.revision ?? 1,
        memorySource: data.source,
      })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
      .andWhere('sub_seq = :subSeq', { subSeq })
      .execute();
  }

  async findNearestMemorySummaryBefore(
    sessionId: string,
    contextPath: string,
    startSeq: number,
    startSubSeq: number = Number.MAX_SAFE_INTEGER,
    maxItems: number = 20,
  ): Promise<Section[]> {
    return this.sectionRepository
      .createQueryBuilder('section')
      .where('section.sessionId = :sessionId', { sessionId })
      .andWhere('section.contextPath = :contextPath', { contextPath })
      .andWhere('section.memorySummaryText IS NOT NULL')
      .andWhere("section.memorySummaryText <> ''")
      .andWhere(
        '(section.parentSeq < :startSeq OR (section.parentSeq = :startSeq AND section.subSeq <= :startSubSeq))',
        { startSeq, startSubSeq },
      )
      .orderBy('section.parentSeq', 'DESC')
      .addOrderBy('section.subSeq', 'DESC')
      .take(maxItems)
      .getMany();
  }

  /**
   * 更新 section 的 completed 状态
   */
  async updateSectionCompletedStatus(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    subSeq: number,
    completed: boolean,
    lastChunkIndex: number,
  ): Promise<void> {
    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set({
        completed,
        lastChunkIndex,
      })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('sub_seq = :subSeq', { subSeq })
      .execute();
  }

  /**
   * 更新 section 内容（流式更新）
   */
  async updateSectionContent(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    subSeq: number,
    data: {
      reasoning?: string;
      content?: string;
      toolCallId?: string;
      toolargs?: string;
      argsReady?: boolean;
      toolrsp?: string;
      viewState?: string;
      viewStateEventId?: number;
      toolExecutionState?: 'wait' | 'running' | 'error' | 'completed';
      error?: string;
      completed?: boolean;
      lastChunkIndex?: number;
    },
  ): Promise<void> {
    const updateData: any = {};

    if (data.reasoning !== undefined) {
      updateData.reasoning = data.reasoning;
    }
    if (data.content !== undefined) {
      updateData.content = data.content;
    }
    if (data.toolCallId !== undefined) {
      updateData.toolCallId = data.toolCallId;
    }
    if (data.toolargs !== undefined) {
      updateData.toolargs = data.toolargs;  // 已经是字符串
    }
    if (data.argsReady !== undefined) {
      updateData.argsReady = data.argsReady;
    }
    if (data.toolrsp !== undefined) {
      updateData.toolrsp = data.toolrsp;  // 已经是字符串
    }
    if (data.viewState !== undefined) {
      updateData.viewState = data.viewState;
    }
    if (data.viewStateEventId !== undefined) {
      updateData.viewStateEventId = data.viewStateEventId;
    }
    if (data.toolExecutionState !== undefined) {
      updateData.toolExecutionState = data.toolExecutionState;
    }
    if (data.error !== undefined) {
      updateData.error = data.error;
    }
    if (data.completed !== undefined) {
      updateData.completed = data.completed;
    }
    if (data.lastChunkIndex !== undefined) {
      updateData.lastChunkIndex = data.lastChunkIndex;
    }

    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set(updateData)
      .where('session_id = :sessionId', { sessionId })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
        .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('sub_seq = :subSeq', { subSeq })
      .execute();
  }

  /**
   * 关闭消息的所有未闭合 section
   * 在开始写入新 section 前调用
   */
  async closeAllUncompletedSections(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    lastChunkIndex: number,
  ): Promise<void> {
    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set({
        completed: true,
        lastChunkIndex,
      })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('completed = :completed', { completed: false })
      .execute();
  }

  /**
   * 标记 section 为异常状态
   * 用于异常处理时标记未完成的 toolcall
   * @param completed - 是否标记为已完成（默认 true，流中断时应为 false）
   */
  async markSectionError(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    subSeq: number,
    errorMessage: string,
    lastChunkIndex: number,
    completed: boolean = true,
  ): Promise<void> {
    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set({
        toolExecutionState: 'error',
        completed,
        error: errorMessage,
        lastChunkIndex,
      })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere('sub_seq = :subSeq', { subSeq })
      .execute();
  }

  async markActiveToolSectionsStoppedAsError(
    sessionId: string,
    parentSeq: number,
    contextPath: string,
    errorMessage: string,
  ): Promise<void> {
    await this.sectionRepository
      .createQueryBuilder()
      .update(Section)
      .set({
        toolExecutionState: 'error',
        error: errorMessage,
        completed: true,
      })
      .where('session_id = :sessionId', { sessionId })
      .andWhere('parent_seq = :parentSeq', { parentSeq })
      .andWhere('context_path = :contextPath', { contextPath })
      .andWhere("type = 'tool'")
      .andWhere('(completed = :completed OR tool_execution_state IN (:...states))', {
        completed: false,
        states: ['wait', 'running'],
      })
      .execute();
  }
}
