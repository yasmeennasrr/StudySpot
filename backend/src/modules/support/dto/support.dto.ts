import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, Length, MaxLength } from 'class-validator';
import type { SupportTopic } from '../../../contracts';
import { REQUESTER_MESSAGE_MAX } from '../support.rules';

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
