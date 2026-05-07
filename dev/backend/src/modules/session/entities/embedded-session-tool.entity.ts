import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('embedded_session_tools')
@Index('uk_embedded_session_tool', ['sessionId', 'toolName'], { unique: true })
export class EmbeddedSessionTool extends BaseEntity {
  @Column({ name: 'session_id', length: 36 })
  sessionId: string;

  @Column({ name: 'tool_name', length: 120 })
  toolName: string;

  @Column({ name: 'description', type: 'text' })
  description: string;

  @Column({ name: 'input_schema', type: 'simple-json', nullable: true })
  inputSchema: Record<string, unknown> | null;
}
