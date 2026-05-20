import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Index('uk_object_tool_name', ['objectId', 'toolName'], { unique: true })
@Entity('connected_object_tool_bindings')
export class ConnectedObjectToolBinding extends BaseEntity {
  @Column({ name: 'object_id', length: 36 })
  objectId: string;

  @Column({ name: 'tool_key', length: 160 })
  toolKey: string;

  @Column({ name: 'tool_name', length: 120 })
  toolName: string;

  @Column({ length: 2000 })
  description: string;

  @Column({ name: 'input_schema', type: 'simple-json', nullable: true })
  inputSchema: Record<string, unknown> | null;

  @Column({ default: true })
  enabled: boolean;
}
