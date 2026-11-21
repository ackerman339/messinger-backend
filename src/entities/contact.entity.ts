import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { User } from './user.entity';

@Entity('contacts')
@Unique('uq_contacts_owner_contact_user', ['ownerId', 'contactUserId'])
@Check('ck_contacts_distinct_users', '"owner_id" <> "contact_user_id"')
export class Contact {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  ownerId: string;

  @Index('idx_contacts_contact_user_id')
  @Column({ type: 'uuid' })
  contactUserId: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  name: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id', foreignKeyConstraintName: 'fk_contacts_owner' })
  owner: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contact_user_id', foreignKeyConstraintName: 'fk_contacts_contact_user' })
  contactUser: User;
}
