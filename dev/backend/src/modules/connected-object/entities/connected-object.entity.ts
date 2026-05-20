import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

export type ConnectedObjectState = 'online' | 'stale' | 'offline_pending_cleanup';

@Index('uk_user_object_key', ['userId', 'objectType', 'objectIdempotencyKey'], { unique: true })
@Entity('connected_objects')
export class ConnectedObject extends BaseEntity {
  @Column({ name: 'user_id', length: 36 })
  userId: string;

  @Column({ name: 'object_type', length: 64 })
  objectType: string;

  @Column({ name: 'object_idempotency_key', length: 128 })
  objectIdempotencyKey: string;

  @Column({ name: 'display_name', length: 255, default: '连接对象' })
  displayName: string;

  @Column({ type: 'simple-json', nullable: true })
  metadata: Record<string, unknown> | null;

  @Column({ length: 32, default: 'online' })
  state: ConnectedObjectState;

  @Column({ name: 'last_heartbeat_at', type: 'datetime', nullable: true })
  lastHeartbeatAt: Date | null;

  @Column({ name: 'stale_at', type: 'datetime', nullable: true })
  staleAt: Date | null;

  @Column({ name: 'cleanup_at', type: 'datetime', nullable: true })
  cleanupAt: Date | null;
}
