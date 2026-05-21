import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Session } from './session.entity';

export type SessionMemoryEngineTestStatus = 'unknown' | 'success' | 'error';

@Entity('session_memory_engines')
export class SessionMemoryEngine {
  @PrimaryColumn({ name: 'session_id', type: 'varchar', length: 36 })
  sessionId: string;

  @ManyToOne(() => Session, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'session_id' })
  session: Session;

  @Column({ name: 'enabled', type: 'boolean', default: false })
  enabled: boolean;

  @Column({ name: 'endpoint', type: 'varchar', length: 1000, nullable: true })
  endpoint: string | null;

  @Column({
    name: 'last_test_status',
    type: 'varchar',
    length: 16,
    default: 'unknown',
  })
  lastTestStatus: SessionMemoryEngineTestStatus;

  @Column({ name: 'last_test_message', type: 'text', nullable: true })
  lastTestMessage: string | null;

  @Column({ name: 'last_tested_at', type: 'datetime', nullable: true })
  lastTestedAt: Date | null;

  @Column({ name: 'updated_by_user_id', type: 'varchar', length: 36, nullable: true })
  updatedByUserId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
