import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Status } from './status.entity';
import { User } from './user.entity';

@Entity('status_views')
export class StatusView {
  @PrimaryColumn({ type: 'uuid' })
  statusId: string;

  @ManyToOne(() => Status, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'status_id' })
  status: Status;

  @PrimaryColumn({ type: 'uuid' })
  viewerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'viewer_id' })
  viewer: User;

  @CreateDateColumn({ type: 'timestamptz' })
  viewedAt: Date;
}
