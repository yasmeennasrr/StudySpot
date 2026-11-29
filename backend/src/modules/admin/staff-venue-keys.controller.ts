import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/http/auth.guard';
import { StaffOnly } from '../../common/http/staff.guard';
import {
  ADMIN,
  type AuthUser,
  type IAdmin,
  type IssuedVenueKey,
  type VenueKeyView,
} from '../../contracts';

/**
 * Staff API, venues and their receipt-code API keys (PB-35, FR-043, UC-18). Owner: M6.
 * Administrators only; moderators get 403. Every change is a staff action in the
 * security log (FR-044), with the key's prefix and never the key itself.
 */
@Controller('staff/venues')
@StaffOnly('admin')
export class StaffVenueKeysController {
  constructor(@Inject(ADMIN) private readonly admin: IAdmin) {}

  @Get()
  list(): Promise<VenueKeyView[]> {
    return this.admin.listVenueKeys();
  }

  /** Registers the venue for receipt codes. The key in the answer is shown only this once. */
  @Post(':venueId/api-key')
  @HttpCode(201)
  issue(
    @CurrentUser() staff: AuthUser,
    @Param('venueId', new ParseUUIDPipe()) venueId: string,
  ): Promise<IssuedVenueKey> {
    return this.admin.registerVenueKey(staff.id, venueId);
  }

  /** The venue's tills stop being able to create codes at once (SEC-011). */
  @Post(':venueId/api-key/revoke')
  @HttpCode(200)
  revoke(
    @CurrentUser() staff: AuthUser,
    @Param('venueId', new ParseUUIDPipe()) venueId: string,
  ): Promise<{ revoked: number }> {
    return this.admin.revokeVenueKey(staff.id, venueId);
  }
}
