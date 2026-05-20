import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Index('uk_connected_tool_key', ['toolKey'], { unique: true })
@Entity('connected_tool_definitions')
export class ConnectedToolDefinition extends BaseEntity {
  @Column({ name: 'tool_key', length: 160 })
  toolKey: string;

  @Column({ name: 'object_type', length: 64 })
  objectType: string;

  @Column({ name: 'normalized_schema', type: 'simple-json' })
  normalizedSchema: Record<string, unknown>;

  @Column({ name: 'signature_hash', length: 64 })
  signatureHash: string;
}
