import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
} from 'typeorm';

@Entity('tool_contexts')
@Index('idx_tool_contexts_unique', ['sessionId', 'contextPath', 'groupName'], { unique: true })
export class ToolContext {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'session_id', length: 36 })
  sessionId: string;

  @Column({ name: 'context_path', length: 255 })
  contextPath: string;

  @Column({ name: 'group_name', length: 100 })
  groupName: string;  // 工具组名，同组工具共享上下文

  @Column({ name: 'context_data', type: 'text', nullable: true })
  contextData: string;  // JSON 字符串存储工具上下文数据

  @Column({ name: 'created_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
