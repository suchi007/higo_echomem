import { Entity, Column, ManyToOne, OneToMany, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../auth/entities/user.entity';
import { Message } from './message.entity';
import { Section } from './section.entity';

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
