import { Controller, HttpCode, HttpStatus, Inject, Post, UseGuards } from '@nestjs/common';
import { RECEIPT_CODES, type CreatedReceiptCode, type IReceiptCodes } from '../../contracts';
import { CurrentVenue, VenueApiKeyGuard, type VenueCaller } from './venue-api-key.guard';

/**
 * Venue API (SDS 3: user, venue and staff APIs; EIR-012, SEC-011, PB-21, UC-16).
 * Owner: M6. A till, or the code generator page at /venue/, sends its API key and
 * gets one new one-time code. The venue comes from the key, never from the request,
 * so a venue can only create codes for itself. At most 10 codes a minute per venue
 * (SEC-013); the global per-client limit applies too.
 */
@Controller('venue/receipt-codes')
@UseGuards(VenueApiKeyGuard)
export class VenueReceiptCodesController {
  constructor(@Inject(RECEIPT_CODES) private readonly codes: IReceiptCodes) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentVenue() venue: VenueCaller): Promise<CreatedReceiptCode> {
    return this.codes.create(venue.venueId, venue.apiKeyId);
  }
}
