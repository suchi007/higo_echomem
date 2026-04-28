import { Entity, Column, OneToMany } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { Session } from '../../session/entities/session.entity';
import { SshEnvironment } from '../../ssh/entities/ssh-environment.entity';

@Entity('users')
export class User extends BaseEntity {
  @Column({ length: 100, unique: true })
  username: string;

  @Column({ length: 255, unique: true })
  email: string;

  @Column({ length: 255, select: false })
  password: string;

  @Column({ name: 'inviter_user_id', type: 'varchar', length: 36, nullable: true })
  inviterUserId: string | null;

  @Column({ name: 'used_invite_code', type: 'varchar', length: 32, nullable: true })
  usedInviteCode: string | null;

  @Column({ name: 'global_prompt_text', type: 'text', nullable: true })
  globalPromptText: string | null;

  @Column({ name: 'global_prompt_updated_at', type: 'datetime', nullable: true })
  globalPromptUpdatedAt: Date | null;

  @OneToMany(() => Session, (session) => session.user)
  sessions: Session[];

  @OneToMany(() => SshEnvironment, (sshEnvironment) => sshEnvironment.owner)
  sshEnvironments: SshEnvironment[];
}
