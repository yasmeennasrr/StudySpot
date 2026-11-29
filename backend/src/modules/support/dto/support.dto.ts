import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { SupportStatus, SupportTopic } from '../../../contracts';
import { REQUESTER_MESSAGE_MAX, STAFF_MESSAGE_MAX } from '../support.rules';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimLower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const TOPICS: SupportTopic[] = ['account_suspended', 'sign_in', 'other'];

/** POST /support/tickets (design 2026-11-29, 4.3). Public: nothing here proves who asks. */
export class CreateTicketDto {
  @IsIn(TOPICS, { message: 'topic must be one of: account_suspended, sign_in, other' })
  topic: SupportTopic;

  @Transform(trimLower)
  @IsEmail({}, { message: 'accountEmail must be a valid e-mail address' })
  @MaxLength(254)
  accountEmail: string;

  @Transform(trimLower)
  @IsEmail({}, { message: 'replyEmail must be a valid e-mail address' })
  @MaxLength(254)
  replyEmail: string;

  @Transform(trim)
  @IsString()
  @Length(1, REQUESTER_MESSAGE_MAX, {
    message: `message must be 1 to ${REQUESTER_MESSAGE_MAX} characters`,
  })
  message: string;
}

/** POST /support/by-token/:token/messages */
export class RequesterMessageDto {
  @Transform(trim)
  @IsString()
  @Length(1, REQUESTER_MESSAGE_MAX, {
    message: `message must be 1 to ${REQUESTER_MESSAGE_MAX} characters`,
  })
  message: string;
}

const STATUSES = ['open', 'answered', 'closed', 'unresolved', 'all'] as const;

/** GET /staff/support/tickets. No status means unresolved; "all" means no status filter. */
export class SupportListQuery {
  @IsOptional()
  @IsIn(STATUSES, { message: 'status must be one of: open, answered, closed, unresolved, all' })
  status?: SupportStatus | 'unresolved' | 'all';

  @IsOptional()
  @IsIn(TOPICS, { message: 'topic must be one of: account_suspended, sign_in, other' })
  topic?: SupportTopic;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** POST /staff/support/tickets/:id/replies */
export class StaffReplyDto {
  @Transform(trim)
  @IsString()
  @Length(1, STAFF_MESSAGE_MAX, {
    message: `message must be 1 to ${STAFF_MESSAGE_MAX} characters`,
  })
  message: string;

  /** Send and close in one step. */
  @IsOptional()
  // Keep the raw value: implicit conversion would turn "false" into true (Boolean("false")).
  @Type(() => String)
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  close?: boolean;
}
