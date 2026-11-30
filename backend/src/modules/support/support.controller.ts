import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OptionalAuthGuard, OptionalUser } from '../../common/http/auth.guard';
import { SUPPORT, type AuthUser, type ISupport, type SupportThreadView } from '../../contracts';
import { CreateTicketDto, RequesterMessageDto } from './dto/support.dto';

/** New requests per client per 10 minutes (SUPPORT_CREATE_LIMIT, default 5). */
const supportCreateLimit = () => Number(process.env.SUPPORT_CREATE_LIMIT ?? 5);

/**
 * User API, public support routes (design 2026-11-29, 4.3). Tag "support". Owner: M1.
 * No sign-in: the by-token routes are protected by the secret in the link only.
 */
@Controller('support')
export class SupportController {
  constructor(@Inject(SUPPORT) private readonly support: ISupport) {}

  @Post('tickets')
  @HttpCode(201)
  @UseGuards(OptionalAuthGuard)
  @Throttle({ default: { limit: supportCreateLimit, ttl: 600_000 } })
  createTicket(
    @Body() dto: CreateTicketDto,
    @OptionalUser() user?: AuthUser,
  ): Promise<{ reference: string }> {
    return this.support.createTicket(dto, user);
  }

  @Get('by-token/:token')
  getThread(@Param('token') token: string): Promise<SupportThreadView> {
    return this.support.getThread(token);
  }

  @Post('by-token/:token/messages')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  addMessage(
    @Param('token') token: string,
    @Body() dto: RequesterMessageDto,
  ): Promise<SupportThreadView> {
    return this.support.addRequesterMessage(token, dto.message);
  }
}
