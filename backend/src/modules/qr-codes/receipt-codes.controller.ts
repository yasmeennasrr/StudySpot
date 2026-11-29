import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { AppError } from '../../common/errors/app-error';
import { AuthGuard, CurrentUser } from '../../common/http/auth.guard';
import {
  RECEIPT_CODES,
  type AuthUser,
  type CrowdAnswer,
  type IReceiptCodes,
  type NoiseAnswer,
  type ReceiptCodeView,
  type StoredSurvey,
  type WifiAnswer,
} from '../../contracts';

/** Same scales as the in-app survey (CON-002..CON-004); every question may be skipped. */
export class ReceiptSurveyDto {
  @IsOptional()
  @IsIn(['not_crowded', 'slightly_crowded', 'moderately_crowded', 'very_crowded'])
  crowd?: CrowdAnswer;

  @IsOptional()
  @IsIn(['quiet', 'moderate', 'noisy'])
  noise?: NoiseAnswer;

  @IsOptional()
  @IsIn(['poor', 'average', 'good', 'not_used'])
  wifi?: WifiAnswer;
}

/**
 * User API, receipt surveys (PB-22, PB-23, UC-09). Owner: M6. The student is always
 * taken from the session (SEC-004): a code is bound to whoever is signed in when it
 * is first opened, and only that account can send its survey. The answers use the
 * same scales and validation as the in-app survey (QR-011, QR-012).
 */
@Controller('receipt-codes')
@UseGuards(AuthGuard)
export class ReceiptCodesController {
  constructor(@Inject(RECEIPT_CODES) private readonly codes: IReceiptCodes) {}

  /** The app calls this when the receipt link opens it. Starts the 10-minute window once. */
  @Post(':token/scan')
  @HttpCode(HttpStatus.OK)
  scan(@CurrentUser() user: AuthUser, @Param('token') token: string): Promise<ReceiptCodeView> {
    assertStudent(user);
    return this.codes.scan(token, user.id);
  }

  @Post(':token/survey')
  @HttpCode(HttpStatus.CREATED)
  submit(
    @CurrentUser() user: AuthUser,
    @Param('token') token: string,
    @Body() body: ReceiptSurveyDto,
  ): Promise<StoredSurvey> {
    assertStudent(user);
    return this.codes.submitSurvey(token, user.id, {
      crowd: body.crowd,
      noise: body.noise,
      wifi: body.wifi,
    });
  }
}

/** Points are for students; staff accounts cannot claim receipt codes. */
function assertStudent(user: AuthUser): void {
  if (user.role !== 'user') {
    throw AppError.notAllowed(
      'Receipt surveys are for student accounts. Sign in with your student account to rate this visit.',
    );
  }
}
