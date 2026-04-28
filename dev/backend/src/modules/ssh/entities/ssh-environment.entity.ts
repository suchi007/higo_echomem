import { Entity, Column, OneToMany, BeforeInsert, BeforeUpdate, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { AccessMapping } from './access-mapping.entity';
import { AuthType } from '../enums/auth-type.enum';
import { User } from '../../auth/entities/user.entity';

@Entity('ssh_environments')
export class SshEnvironment extends BaseEntity {
  @Column({ length: 255 })
  name: string;

  @Column({ type: 'varchar', name: 'network_environment_id', length: 36, nullable: true })
  networkEnvironmentId: string | null;

  @Column({ length: 255 })
  host: string;

  @Column({ type: 'int', default: 22 })
  port: number;

  @Column({ length: 100 })
  username: string;

  @Column({ name: 'auth_type', type: 'varchar', length: 20, default: AuthType.PASSWORD })
  authType: AuthType;

  @Column({ name: 'auth_value', type: 'text' })
  authValue: string;

  @Column({ name: 'source_type', type: 'varchar', length: 30, default: 'manual' })
  sourceType: 'manual' | 'auto_provisioned';

  @Column({ name: 'is_default', default: false })
  isDefault: boolean;

  @Column({ name: 'provision_status', type: 'varchar', length: 20, default: 'ready' })
  provisionStatus: 'pending' | 'ready' | 'failed';

  @Column({ name: 'provision_error', type: 'text', nullable: true })
  provisionError: string | null;

  @Column({ type: 'varchar', name: 'remote_home_directory', length: 500, nullable: true })
  remoteHomeDirectory: string | null;

  @Column({ type: 'varchar', name: 'owner_user_id', length: 36, nullable: false })
  ownerUserId: string;

  @ManyToOne(() => User, (user) => user.sshEnvironments, { nullable: false })
  @JoinColumn({ name: 'owner_user_id' })
  owner: User;

  @OneToMany(() => AccessMapping, (mapping) => mapping.sshEnvironment, {
    cascade: true,
  })
  accessMappings: AccessMapping[];

  @BeforeInsert()
  @BeforeUpdate()
  encryptAuthValue() {
    // 加密逻辑将在 EncryptionService 中实现
    // 这里先预留钩子位置
  }
}
