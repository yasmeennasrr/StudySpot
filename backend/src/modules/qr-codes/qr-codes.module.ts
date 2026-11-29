import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RECEIPT_CODES } from '../../contracts';
import { ReceiptCodeEntity, VenueApiKeyEntity, VenueEntity } from '../../db/entities';
import { AccountsModule } from '../accounts/accounts.module';
import { ClockModule } from '../clock/clock.module';
import { PresenceModule } from '../presence/presence.module';
import { SurveysModule } from '../surveys/surveys.module';
import { ReceiptCodesController } from './receipt-codes.controller';
import { ReceiptCodesService } from './receipt-codes.service';
import { ReceiptLandingController } from './receipt-landing.controller';
import { StaffReceiptCodesController } from './staff-receipt-codes.controller';
import { VenueApiKeyGuard } from './venue-api-key.guard';
import { VenueReceiptCodesController } from './venue-receipt-codes.controller';

/**
 * QR Codes (PB-21 to PB-23, PB-38; owner M6). Provides IReceiptCodes.
 * Uses ISurvey (which stores the answers and asks IRewards for the points in the same
 * request), IPresence (a scan is a check-in) and IClock. Serves three entry points:
 * the venue API (API key), the user API (student token) and the receipt link page.
 * AccountsModule is imported for the AuthGuard (API Layer -> IAuth).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ReceiptCodeEntity, VenueApiKeyEntity, VenueEntity]),
    AccountsModule,
    SurveysModule,
    PresenceModule,
    ClockModule,
  ],
  controllers: [
    VenueReceiptCodesController,
    ReceiptCodesController,
    ReceiptLandingController,
    StaffReceiptCodesController,
  ],
  providers: [{ provide: RECEIPT_CODES, useClass: ReceiptCodesService }, VenueApiKeyGuard],
  exports: [RECEIPT_CODES],
})
export class QrCodesModule {}
