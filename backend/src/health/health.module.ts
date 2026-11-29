import { Controller, Get, Module, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { DataSource } from 'typeorm';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { version } = require('../../package.json') as { version: string };

export interface HealthBody {
  status: 'ok' | 'degraded';
  version: string;
  uptimeSeconds: number;
  database: 'up' | 'down';
}

/** GET /api/v1/health. Render's health check; 503 when the database is down. */
@Controller('health')
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  @SkipThrottle()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthBody> {
    let database: HealthBody['database'] = 'down';
    try {
      await this.dataSource.query('SELECT 1');
      database = 'up';
    } catch {
      database = 'down';
    }
    const body: HealthBody = {
      status: database === 'up' ? 'ok' : 'degraded',
      version,
      uptimeSeconds: Math.round(process.uptime()),
      database,
    };
    res.status(database === 'up' ? 200 : 503);
    return body;
  }
}

/**
 * GET /api/v1/app-link. Public. Where the StudySpot web app runs (APP_WEB_URL), or null.
 * The Staff Console uses it for its "Back to the StudySpot app" link (M1).
 */
@Controller('app-link')
export class AppLinkController {
  constructor(private readonly env: ConfigService) {}

  @Get()
  @SkipThrottle()
  get(): { appWebUrl: string | null } {
    const url = String(this.env.get('APP_WEB_URL', '') ?? '').replace(/\/+$/, '');
    return { appWebUrl: url || null };
  }
}

@Module({ controllers: [HealthController, AppLinkController] })
export class HealthModule {}
