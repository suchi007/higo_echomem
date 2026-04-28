import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
  PrimaryColumn,
  Index,
  OneToMany,
} from 'typeorm';
import { Session } from './session.entity';
import { Section } from './section.entity';

@Entity('messages')
@Index('idx_messages_session_id', ['sessionId'])
@Index('idx_messages_context_path', ['contextPath'])
@Index('uk_messages_id', ['id'], { unique: true })
export class Message {
  @Column({ name: 'id', type: 'bigint', unsigned: true, nullable: true })
  id?: string;

  @PrimaryColumn('int')
  seq: number;                      // 消息序号

  @PrimaryColumn({ name: 'session_id', length: 36 })
  sessionId: string;

  @ManyToOne(() => Session, (session) => session.messages, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'session_id' })
  session: Session;

  @PrimaryColumn({
    name: 'context_path',
    type: 'varchar',
    length: 255,
    default: '/',
  })
  contextPath: string;              // 所属上下文路径，默认 "/"

  @Column({ type: 'text' })
  usermsg: string;                  // 用户消息

  @Column({
    name: 'target',
    type: 'varchar',
    length: 1024,
    nullable: true,
    comment: '当前 session + context_path 的主要目标快照',
  })
  target?: string;

  @Column({
    name: 'focus',
    type: 'text',
    nullable: true,
    comment: '当前 session + context_path + message 的聚焦资源快照(JSON)',
  })
  focus?: string;

  @Column({ name: 'created_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;

  @Column({
    name: 'stop_reason',
    type: 'varchar',
    length: 20,
    nullable: true,
    comment: '消息结束原因：stop(正常结束)/length(长度超限)/error(出错)',
  })
  stopReason?: string;

  @Column({ type: 'text', nullable: true, comment: '错误详情（stop_reason=error 时记录具体错误信息）' })
  error?: string;

  @OneToMany(() => Section, (section) => section.message)
  sections: Section[];
}
