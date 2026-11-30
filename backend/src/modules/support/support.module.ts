import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailAdapterModule } from '../../adapters/email/email-adapter.module';
import { SUPPORT } from '../../contracts';
import { SupportMessageEntity, SupportTicketEntity, UserEntity } from '../../db/entities';
import { AccountsModule } from '../accounts/accounts.module';
import { ClockModule } from '../clock/clock.module';
import { StaffSupportController } from './staff-support.controller';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

/**
 * Support tickets (design 2026-11-29). Provides ISupport. Requests from people who cannot
 * sign in, answered by staff by e-mail. Uses IEmail and IClock; AccountsModule gives the
 * optional-auth guard its IAuth.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SupportTicketEntity, SupportMessageEntity, UserEntity]),
    AccountsModule,
    EmailAdapterModule,
    ClockModule,
  ],
  controllers: [SupportController, StaffSupportController],
  providers: [{ provide: SUPPORT, useClass: SupportService }],
  exports: [SUPPORT],
})
export class SupportModule {}
