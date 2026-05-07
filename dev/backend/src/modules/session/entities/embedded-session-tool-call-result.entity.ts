import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('embedded_session_tool_call_results')
@Index('uk_embedded_session_tool_call', ['sessionId', 'callId'], { unique: true })
export class EmbeddedSessionToolCallResult extends BaseEntity {
  @Column({ name: 'session_id', length: 36 })
  sessionId: string;

  @Column({ name: 'call_id', length: 120 })
  callId: string;

  @Column({ name: 'ok', type: 'boolean' })
  ok: boolean;

  @Column({ name: 'result_payload', type: 'simple-json', nullable: true })
  resultPayload: unknown;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;
}
