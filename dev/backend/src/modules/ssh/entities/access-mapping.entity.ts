import { Entity, Column, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { SshEnvironment } from './ssh-environment.entity';
import { AccessMappingStatus } from '../enums/access-mapping-status.enum';

@Entity('access_mappings')
export class AccessMapping extends BaseEntity {
  // Deprecated legacy display name, kept for backward compatibility.
  @Column({ length: 100 })
  name: string;

  // Deprecated legacy domain field, kept for backward compatibility.
  @Column({ length: 255 })
  subdomain: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  label: string | null;

  @Column({ name: 'env_hash', type: 'varchar', length: 32, nullable: true })
  envHash: string | null;

  @Column({ name: 'domain', type: 'varchar', length: 255, nullable: true })
  domain: string | null;

  @Column({ name: 'owner_user_id', type: 'varchar', length: 36, nullable: true })
  ownerUserId: string | null;

  @Column({ name: 'target_port', type: 'int' })
  targetPort: number;

  @Column({
    type: 'varchar',
    length: 20,
    default: AccessMappingStatus.INACTIVE,
  })
  status: AccessMappingStatus;

  // Deprecated legacy sharing flag, kept for backward compatibility.
  @Column({ name: 'is_shared', default: false })
  isShared: boolean;

  @Column({ name: 'ssh_environment_id' })
  sshEnvironmentId: string;

  @ManyToOne(() => SshEnvironment, (env) => env.accessMappings, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'ssh_environment_id' })
  sshEnvironment: SshEnvironment;
}
