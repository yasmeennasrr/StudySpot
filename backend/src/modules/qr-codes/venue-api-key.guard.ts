import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { IsNull, type Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { hashVenueApiKey, looksLikeVenueApiKey } from '../../common/venue-api-key';
import { VenueApiKeyEntity } from '../../db/entities';

/** The venue that called the venue API, taken from its key and never from the request body. */
export interface VenueCaller {
  venueId: string;
  apiKeyId: string;
}

export const VENUE_API_KEY_HEADER = 'x-venue-api-key';

type VenueRequest = Request & { venueCaller?: VenueCaller };

/**
 * Venue API guard (SEC-011, EIR-012, PB-21). Venues have no user accounts: a till or
 * the code generator page sends "X-Venue-Api-Key: <key>" issued by an administrator
 * (PB-35). The key is hashed and looked up; a revoked key, or the key of a venue that
 * is closed in StudySpot, is refused at once. The key itself is never logged.
 */
@Injectable()
export class VenueApiKeyGuard implements CanActivate {
  constructor(
    @InjectRepository(VenueApiKeyEntity) private readonly keys: Repository<VenueApiKeyEntity>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<VenueRequest>();
    const raw = req.headers[VENUE_API_KEY_HEADER];
    const presented = Array.isArray(raw) ? raw[0] : raw;
    if (!presented) {
      throw AppError.unauthenticated('Send your venue API key in the X-Venue-Api-Key header.');
    }
    const key = looksLikeVenueApiKey(presented.trim())
      ? await this.keys.findOne({
          where: { keyHash: hashVenueApiKey(presented.trim()), revokedAt: IsNull() },
          relations: { venue: true },
        })
      : null;
    if (!key) {
      throw AppError.unauthenticated(
        'This venue API key is not valid or was revoked. Ask the StudySpot administrator for a new key.',
      );
    }
    if (!key.venue?.active) {
      throw AppError.notAllowed('This venue is closed in StudySpot, so it cannot create receipt codes.');
    }
    req.venueCaller = { venueId: key.venueId, apiKeyId: key.id };
    return true;
  }
}

/** In a route guarded by VenueApiKeyGuard: `create(@CurrentVenue() venue: VenueCaller)`. */
export const CurrentVenue = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VenueCaller => {
    const req = ctx.switchToHttp().getRequest<VenueRequest>();
    if (!req.venueCaller) throw AppError.unauthenticated();
    return req.venueCaller;
  },
);
