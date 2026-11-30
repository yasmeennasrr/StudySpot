import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/http/auth.guard';
import { StaffOnly } from '../../common/http/staff.guard';
import {
  SUPPORT,
  type AuthUser,
  type ISupport,
  type SupportTicketDetail,
  type SupportTicketRow,
} from '../../contracts';
import { StaffReplyDto, SupportListQuery } from './dto/support.dto';

/**
 * Staff API, support requests (design 2026-11-29, 4.3). Tag "staff". Owner: M1.
 * Administrators only. Reply, close, reopen and resend are staff actions in the security log.
 */
@Controller('staff/support/tickets')
@StaffOnly('admin')
export class StaffSupportController {
  constructor(@Inject(SUPPORT) private readonly support: ISupport) {}

  @Get()
  list(@Query() q: SupportListQuery): Promise<SupportTicketRow[]> {
    return this.support.listTickets(q);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<SupportTicketDetail> {
    return this.support.getTicket(id);
  }

  @Post(':id/replies')
  @HttpCode(200)
  reply(
    @CurrentUser() staff: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: StaffReplyDto,
  ): Promise<SupportTicketDetail> {
    return this.support.reply(staff.id, id, dto.message, dto.close === true);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentUser() staff: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SupportTicketDetail> {
    return this.support.close(staff.id, id);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(
    @CurrentUser() staff: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SupportTicketDetail> {
    return this.support.reopen(staff.id, id);
  }

  @Post(':id/resend-email')
  @HttpCode(200)
  resend(
    @CurrentUser() staff: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SupportTicketDetail> {
    return this.support.resendEmail(staff.id, id);
  }
}
