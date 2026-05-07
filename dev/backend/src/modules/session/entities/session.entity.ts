import { Entity, Column, ManyToOne, OneToMany, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../auth/entities/user.entity';
import { Message } from './message.entity';
import { Section } from './section.entity';

@Index('uk_session_user_embed_key', ['userId', 'embedSource', 'externalSessionKey'], { unique: true })
@Entity('sessions')
export class Session extends BaseEntity {
  @Column({ length: 255 })
  title: string;

  @Column({ name: 'is_favorite', default: false })
  isFavorite: boolean;

  @Column({ name: 'ssh_environment_id', nullable: true, length: 36 })
  sshEnvironmentId: string;

  @Column({ name: 'work_directory', nullable: true, length: 500 })
  workDirectory: string;

  @Column({ name: 'session_type', length: 16, default: 'normal' })
  sessionType: 'normal' | 'embedded';

  @Column({ name: 'embed_source', type: 'varchar', nullable: true, length: 64 })
  embedSource: string;

  @Column({ name: 'external_session_key', type: 'varchar', nullable: true, length: 128 })
  externalSessionKey: string;

  @Column({ name: 'readonly_in_main', default: false })
  readonlyInMain: boolean;

  @Column({ name: 'embed_metadata', type: 'simple-json', nullable: true })
  embedMetadata: Record<string, unknown> | null;

  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, (user) => user.sessions)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @OneToMany(() => Message, (message) => message.session, { cascade: true })
  messages: Message[];

  @OneToMany(() => Section, (section) => section.session, { cascade: true })
  sections: Section[];
}
