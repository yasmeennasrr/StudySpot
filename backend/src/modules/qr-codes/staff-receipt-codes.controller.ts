import {
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DomainEvent, type StaffActionEvent } from '../../common/events/domain-events';
import { CurrentUser } from '../../common/http/auth.guard';
import { StaffOnly } from '../../common/http/staff.guard';
import {
  CLOCK,
  RECEIPT_CODES,
  type AuthUser,
  type CreatedReceiptCode,
  type IClock,
  type IReceiptCodes,
} from '../../contracts';

/**
 * Staff API: an administrator creates a receipt code for a venue straight from the
 * Staff Console, without the venue's API key (M1). For a counter without a till, a
 * demo, or a test. Same one-time code, same 10-a-minute limit per venue (SEC-013),
 * and every code is a staff action in the security log (FR-044), without the token.
 */
@Controller('staff/venues/:venueId/receipt-codes')
@StaffOnly('admin')
export class StaffReceiptCodesController {
  constructor(
    @Inject(RECEIPT_CODES) private readonly codes: IReceiptCodes,
    @Inject(CLOCK) private readonly clock: IClock,
    private readonly events: EventEmitter2,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() staff: AuthUser,
    @Param('venueId', new ParseUUIDPipe()) venueId: string,
  ): Promise<CreatedReceiptCode> {
    const code = await this.codes.create(venueId, null);
    const event: StaffActionEvent = {
      staffUserId: staff.id,
      action: 'receipt_code.created',
      target: venueId,
      at: this.clock.now(),
      details: { venueId, expiresAt: code.expiresAt },
    };
    this.events.emit(DomainEvent.StaffAction, event);
    return code;
  }
}
