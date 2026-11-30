import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { UserEntity } from './user.entities';

/** Support requests from people who cannot sign in (design 2026-11-29, section 4.1). */
@Entity({ name: 'support_tickets' })
/** (status, last_message_at DESC) for the staff list; the DESC order lives in the migration. */
@Index('ix_support_tickets_status_last', { synchronize: false })
@Index('ix_support_tickets_reply_email', ['replyEmail'])
@Index('ix_support_tickets_account_email', ['accountEmail'])
export class SupportTicketEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** SUP- plus 6 characters from an alphabet without look-alikes; shown to people. */
  @Index('uq_support_tickets_reference', { unique: true })
  @Column({ type: 'varchar', length: 10 })
  reference: string;

  @Column({
    type: 'enum',
    enum: ['account_suspended', 'sign_in', 'other'],
    enumName: 'support_topic',
  })
  topic: 'account_suspended' | 'sign_in' | 'other';

  /** The account the ticket is about, lower-cased, as the requester typed it. */
  @Column({ name: 'account_email', type: 'varchar', length: 254 })
  accountEmail: string;

  /** Set when account_email matched an account at creation time. */
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_support_tickets_user' })
  user?: UserEntity;

  /** Where the e-mails go. */
  @Column({ name: 'reply_email', type: 'varchar', length: 254 })
  replyEmail: string;

  @Column({
    type: 'enum',
    enum: ['open', 'answered', 'closed'],
    enumName: 'support_status',
  })
  status: 'open' | 'answered' | 'closed';

  /** SHA-256 of the link token, the same scheme as coupon activation. */
  @Index('uq_support_tickets_token_hash', { unique: true })
  @Column({ name: 'access_token_hash', type: 'varchar', length: 128 })
  accessTokenHash: string;

  /** True when the request came with a valid access token for the account it names. */
  @Column({ name: 'sent_signed_in', type: 'boolean', default: false })
  sentSignedIn: boolean;

  /** Set on close, cleared on reopen; drives link expiry. */
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  /** Set when the last e-mail failed, cleared when one succeeds. */
  @Column({ name: 'last_email_error', type: 'varchar', length: 255, nullable: true })
  lastEmailError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  /** Sorts the staff list. */
  @Column({ name: 'last_message_at', type: 'timestamptz' })
  lastMessageAt: Date;
}

/** One message in a support conversation. */
@Entity({ name: 'support_messages' })
@Index('ix_support_messages_ticket', ['ticketId', 'createdAt'])
export class SupportMessageEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @ManyToOne(() => SupportTicketEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticket_id', foreignKeyConstraintName: 'fk_support_messages_ticket' })
  ticket?: SupportTicketEntity;

  @Column({
    type: 'enum',
    enum: ['requester', 'staff'],
    enumName: 'support_author',
  })
  author: 'requester' | 'staff';

  /** Who replied, for staff messages. */
  @Column({ name: 'staff_user_id', type: 'uuid', nullable: true })
  staffUserId: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'staff_user_id', foreignKeyConstraintName: 'fk_support_messages_staff' })
  staffUser?: UserEntity;

  /** Requester 1-2000 characters, staff 1-4000, trimmed. */
  @Column({ type: 'text' })
  body: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
