import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
  PrimaryColumn,
  Index,
} from 'typeorm';
import { Session } from './session.entity';
import { Message } from './message.entity';

@Entity('sections')
@Index('idx_sections_session_id', ['sessionId'])
@Index('idx_sections_context_path', ['contextPath'])
@Index('idx_sections_parent_seq', ['sessionId', 'parentSeq'])
@Index('idx_sections_message_id', ['messageId'])
@Index('idx_sections_tool_execution_state', ['toolExecutionState'])
export class Section {
  @PrimaryColumn({ name: 'parent_seq', type: 'int' })
  parentSeq: number;                // 父序号（关联 messages.seq）

  @PrimaryColumn({ name: 'sub_seq', type: 'int' })
  subSeq: number;                   // 子序号

  @PrimaryColumn({ name: 'session_id', length: 36 })
  sessionId: string;

  @Column({ name: 'message_id', type: 'bigint', unsigned: true, nullable: true })
  messageId?: string;

  @PrimaryColumn({
    name: 'context_path',
    type: 'varchar',
    length: 255,
  })
  contextPath: string;              // 所属上下文路径

  @ManyToOne(() => Session, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'session_id' })
  session: Session;

  @ManyToOne(() => Message, (message) => message.sections, {
    onDelete: 'CASCADE',
  })
  @JoinColumn([
    { name: 'session_id', referencedColumnName: 'sessionId' },
    { name: 'context_path', referencedColumnName: 'contextPath' },
    { name: 'parent_seq', referencedColumnName: 'seq' },
  ])
  message: Message;

  @Column({ type: 'boolean', default: false })
  completed: boolean;               // 是否已闭合（写入完成）

  @Column({ name: 'last_chunk_index', type: 'int', default: 0 })
  lastChunkIndex: number;  // 当前 section 的最新 chunk 索引

  @Column({ type: 'varchar', length: 20, default: 'content' })
  type: 'reasoning' | 'content' | 'tool';  // section 类型

  @Column({ type: 'text', nullable: true })
  reasoning: string;                // 思考内容片段

  @Column({ type: 'text', nullable: true })
  content: string;                  // 输出内容片段

  @Column({ name: 'toolname', type: 'varchar', length: 100, nullable: true })
  toolname: string;                 // 工具名称

  @Column({ name: 'tool_call_id', type: 'varchar', length: 100, nullable: true })
  toolCallId: string;               // 模型返回的 tool_call_id

  @Column({ type: 'text', nullable: true })
  toolargs: string;                 // 工具参数（JSON 字符串）

  @Column({ name: 'args_ready', type: 'boolean', default: false })
  argsReady: boolean;               // toolargs 是否已完整可用

  @Column({ type: 'text', nullable: true })
  toolrsp: string;                  // 工具响应（JSON 字符串）

  @Column({ name: 'view_state', type: 'text', nullable: true })
  viewState: string;                // 工具视图快照（JSON 字符串）

  @Column({ name: 'view_state_event_id', type: 'int', nullable: true })
  viewStateEventId: number;         // 视图快照对应的 tool-stream 事件索引

  @Column({ name: 'memory_summary_text', type: 'text', nullable: true })
  memorySummaryText?: string;

  @Column({ name: 'memory_range_from_seq', type: 'int', nullable: true })
  memoryRangeFromSeq?: number;

  @Column({ name: 'memory_range_from_sub_seq', type: 'int', nullable: true })
  memoryRangeFromSubSeq?: number;

  @Column({ name: 'memory_range_to_seq', type: 'int', nullable: true })
  memoryRangeToSeq?: number;

  @Column({ name: 'memory_range_to_sub_seq', type: 'int', nullable: true })
  memoryRangeToSubSeq?: number;

  @Column({ name: 'memory_prev_summary_seq', type: 'int', nullable: true })
  memoryPrevSummarySeq?: number;

  @Column({ name: 'memory_prev_summary_sub_seq', type: 'int', nullable: true })
  memoryPrevSummarySubSeq?: number;

  @Column({ name: 'memory_updated_at', type: 'datetime', nullable: true })
  memoryUpdatedAt?: Date;

  @Column({ name: 'memory_revision', type: 'int', default: 1 })
  memoryRevision?: number;

  @Column({ name: 'memory_source', type: 'varchar', length: 16, nullable: true })
  memorySource?: 'auto' | 'manual';

  @Column({ 
    name: 'tool_execution_state', 
    type: 'varchar', 
    length: 20, 
    nullable: true,
    comment: '工具执行状态：wait/running/error/completed'
  })
  toolExecutionState: 'wait' | 'running' | 'error' | 'completed';  // 工具执行状态

  @Column({ type: 'text', nullable: true })
  error: string;                    // 错误信息（异常时记录）

  @Column({ name: 'created_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
