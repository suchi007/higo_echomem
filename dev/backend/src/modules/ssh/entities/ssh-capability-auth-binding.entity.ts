import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('ssh_capability_auth_binding')
@Index('idx_cap_auth_binding_scope', ['sessionId', 'sshEnvironmentId', 'contextPath'], { unique: true })
@Index('idx_cap_auth_binding_key_hash', ['authKeyHash'], { unique: true })
export class SshCapabilityAuthBinding extends BaseEntity {
  @Column({ name: 'session_id', type: 'varchar', length: 36 })
  sessionId: string;

  @Column({ name: 'ssh_environment_id', type: 'varchar', length: 36 })
  sshEnvironmentId: string;

  @Column({ name: 'context_path', type: 'varchar', length: 255 })
  contextPath: string;

  @Column({ name: 'execution_id', type: 'varchar', length: 64 })
  executionId: string;

  @Column({ name: 'mapping_id', type: 'varchar', length: 64 })
  mappingId: string;

  @Column({ name: 'auth_key_hash', type: 'varchar', length: 128 })
  authKeyHash: string;

  @Column({ name: 'auth_key_encrypted', type: 'text' })
  authKeyEncrypted: string;

  @Column({ name: 'allowed_methods_json', type: 'text' })
  allowedMethodsJson: string;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'active' })
  status: 'active' | 'revoked';
}
