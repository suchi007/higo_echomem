import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Index('uk_connected_object_call', ['objectId', 'callId'], { unique: true })
@Entity('connected_object_tool_call_results')
export class ConnectedObjectToolCallResult extends BaseEntity {
  @Column({ name: 'object_id', length: 36 })
  objectId: string;

  @Column({ name: 'call_id', length: 120 })
  callId: string;

  @Column({ name: 'tool_name', length: 120 })
  toolName: string;

  @Column({ name: 'args_payload', type: 'simple-json', nullable: true })
  argsPayload: Record<string, unknown> | null;

  @Column({ type: 'boolean', nullable: true })
  ok: boolean | null;

  @Column({ name: 'result_payload', type: 'simple-json', nullable: true })
  resultPayload: unknown;

  @Column({ name: 'error_message', type: 'varchar', length: 4000, nullable: true })
  errorMessage: string | null;
}
