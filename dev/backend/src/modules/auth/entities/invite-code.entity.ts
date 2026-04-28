import { Column, Entity } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

export const InviteCodeStatus = {
  ACTIVE: 'active',
  USED: 'used',
  EXPIRED: 'expired',
} as const;

export type InviteCodeStatusType =
  (typeof InviteCodeStatus)[keyof typeof InviteCodeStatus];

@Entity('invite_codes')
export class InviteCode extends BaseEntity {
  @Column({ type: 'varchar', length: 32, unique: true })
  code: string;

  @Column({ name: 'created_by_user_id', type: 'varchar', length: 36 })
  createdByUserId: string;

  @Column({ name: 'expires_at', type: 'datetime' })
  expiresAt: Date;

  @Column({
    type: 'varchar',
    length: 16,
    default: InviteCodeStatus.ACTIVE,
  })
  status: InviteCodeStatusType;

  @Column({ name: 'used_by_user_id', type: 'varchar', length: 36, nullable: true })
  usedByUserId: string | null;

  @Column({ name: 'used_at', type: 'datetime', nullable: true })
  usedAt: Date | null;
}
