import { Entity, Column } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('network_environments')
export class NetworkEnvironment extends BaseEntity {
  @Column({ length: 255 })
  name: string;

  @Column({ length: 500, nullable: true })
  description: string;

  @Column({ name: 'vpn_config', type: 'text', nullable: true })
  vpnConfig: string;

  @Column({ default: false })
  enabled: boolean;
}
