import * as Joi from 'joi';

/**
 * Every setting comes from environment variables (SEC-005, DC-006).
 * Nothing secret is ever committed: copy .env.example to .env locally,
 * and set the same keys in Render for the deployed backend.
 */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().default(3000),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),

  // Database: local Postgres+PostGIS (docker compose) or Supabase.
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgres', 'postgresql'] })
    .required(),
  DATABASE_SSL: Joi.boolean().default(false),
  DATABASE_RUN_MIGRATIONS: Joi.boolean().default(false),

  // Auth (used by M2's AccountsModule).
  JWT_ACCESS_SECRET: Joi.string().min(16).default('dev-only-access-secret-change-me'),
  JWT_ACCESS_TTL_SECONDS: Joi.number().default(900),
  SESSION_INACTIVITY_DAYS: Joi.number().default(14),
  // Staff Console (PB-32, FR-035): staff sessions last this long, then the password is asked again.
  STAFF_SESSION_TTL_SECONDS: Joi.number().integer().min(60).max(3600).default(900),
  // Staff sign-in attempts per client per minute.
  STAFF_SIGNIN_LIMIT: Joi.number().integer().min(1).default(5),
  // New support requests per client per 10 minutes (design 2026-11-29).
  SUPPORT_CREATE_LIMIT: Joi.number().integer().min(1).default(5),

  // API layer.
  CORS_ORIGINS: Joi.string().default('*'),
  THROTTLE_TTL_MS: Joi.number().default(60_000),
  THROTTLE_LIMIT: Joi.number().default(120),

  // External services. Leave empty to use the fake adapters.
  GOOGLE_GEOCODING_API_KEY: Joi.string().allow('').default(''),
  GOOGLE_GEOCODING_TIMEOUT_MS: Joi.number().integer().min(500).max(10000).default(3000),
  GEMINI_API_KEY: Joi.string().allow('').default(''),
  // Noise sampling (PB-19): gemini | loudness | fake. Empty: Gemini with a key, else loudness.
  AUDIO_AI_PROVIDER: Joi.string().valid('', 'gemini', 'loudness', 'fake').default(''),
  GEMINI_AUDIO_MODEL: Joi.string().allow('').default('gemini-3.5-flash-lite'),
  // Thinking for the one-word noise answer: 'minimal' keeps it inside the 8-second limit.
  GEMINI_AUDIO_THINKING: Joi.string()
    .valid('', 'minimal', 'low', 'medium', 'high')
    .default('minimal'),
  GEMINI_LLM_MODEL: Joi.string().allow('').default('gemini-3.5-flash-lite'),
  GEMINI_LLM_THINKING: Joi.string().valid('', 'minimal', 'low', 'medium', 'high').default('minimal'),
  LLM_PROVIDER: Joi.string().valid('', 'gemini', 'fake').default(''),
  LLM_TIMEOUT_MS: Joi.number().integer().min(500).max(9000).default(5000),
  LLM_BREAKER_FAILURES: Joi.number().integer().min(1).default(5),
  LLM_BREAKER_OPEN_MS: Joi.number().integer().min(1000).default(30000),
  BREVO_API_KEY: Joi.string().allow('').default(''),
  BREVO_FROM_EMAIL: Joi.string().allow('').default(''),
  FCM_SERVICE_ACCOUNT_JSON: Joi.string().allow('').default(''),

  // Periodic jobs (expiry, purges, retries). Off in tests.
  SCHEDULER_ENABLED: Joi.boolean().default(true),

  // Public base URL used in receipt-code and coupon links.
  PUBLIC_BASE_URL: Joi.string().uri().default('http://localhost:3000'),
  // Receipt codes (PB-21, PB-22). Where the StudySpot web app runs, for the "Continue in
  // the browser" button on the receipt link page; empty hides it. Codes per venue per minute.
  APP_WEB_URL: Joi.string().uri().allow('').default(''),
  RECEIPT_CODES_PER_MINUTE: Joi.number().integer().min(1).max(600).default(10),
});
