/**
 * Cron job endpoints for scheduled bulk email processing.
 *
 * WHY: Allows external cron services (like cron-job.org) to trigger
 * scheduled email campaigns securely using a secret key.
 *
 * SECURITY: All endpoints require the X-Cron-Secret header to match
 * the CRON_SECRET environment variable.
 *
 * RATE LIMITING: 100 requests per hour per IP (allows ~2 per minute)
 *
 * FLOW (every minute via cron-job.org):
 *   1. cron-job.org hits POST /api/v1/cron/process with X-Cron-Secret
 *   2. We query campaigns WHERE status='scheduled' AND scheduled_at <= now()
 *   3. Due campaigns are started in the background (progress is in the database)
 *   4. An audit record is written to cron_job_runs
 *   5. Response includes { processed, started[] } within a second or two
 */
import { HttpStatus } from '@saas/shared';
import type { Request, Response } from 'express';
import { Router } from 'express';

import { env } from '../config/env.js';
import { supabaseAdmin } from '../config/supabase.js';
import { processScheduledCampaigns } from '../features/campaigns/campaigns.service.js';
import { processAutoLeads } from '../features/leads/leads.service.js';
import { AppError } from '../lib/app-error.js';
import { logger } from '../lib/logger.js';
import { sendSuccess } from '../lib/response.js';
import { cronRateLimiter } from '../middleware/rate-limiters.middleware.js';

export const cronRouter = Router();

/**
 * Middleware: Validate cron secret from header
 *
 * Expected header: X-Cron-Secret: YOUR_CRON_SECRET
 * Returns 401 if secret is missing or incorrect.
 */
function validateCronSecret(req: Request, res: Response, next: Function): void {
  const providedSecret = req.headers['x-cron-secret'];

  // Check if secret is configured
  if (!env.CRON_SECRET) {
    throw new AppError('Cron secret not configured on server', HttpStatus.INTERNAL_SERVER_ERROR);
  }

  // Check if secret was provided
  if (!providedSecret) {
    throw new AppError('Missing X-Cron-Secret header', HttpStatus.UNAUTHORIZED);
  }

  // Validate secret matches
  if (providedSecret !== env.CRON_SECRET) {
    throw new AppError('Invalid cron secret', HttpStatus.UNAUTHORIZED);
  }

  next();
}

/**
 * POST /api/v1/cron/process
 *
 * Triggered by cron-job.org every minute. Finds all scheduled campaigns
 * whose scheduled_at has passed and sends them via the headless sender.
 *
 * Rate limited: 100 requests per hour per IP (~2 per minute)
 *
 * Optional request body: { "source": "cron-job.org" }
 */
cronRouter.post(
  '/process',
  cronRateLimiter,
  validateCronSecret,
  async (req: Request, res: Response) => {
    const source = req.body?.source || 'unknown';
    const startedAt = Date.now();

    logger.info({ source }, 'Cron: /process triggered');

    let processed = 0;
    let started: string[] = [];
    let cronError: string | undefined;

    try {
      const outcome = await processScheduledCampaigns();
      started = outcome.started;
      processed = started.length;
      // Not awaited: it sends emails, and cron services give up after ~30s
      processAutoLeads().catch((err: unknown) => logger.error({ err }, 'Cron: auto leads failed'));
    } catch (err) {
      cronError = err instanceof Error ? err.message : 'Unknown error';
      logger.error({ err, source }, 'Cron: processScheduledCampaigns threw an error');
    }

    const durationMs = Date.now() - startedAt;

    // Write audit record to DB (fire-and-forget — don't block the response)
    supabaseAdmin
      .from('cron_job_runs')
      .insert({
        source,
        campaigns_processed: processed,
        duration_ms: durationMs,
        results: started.length > 0 ? started : null,
        error: cronError ?? null,
      })
      .then(({ error }) => {
        if (error) {
          logger.warn({ error }, 'Cron: failed to write audit record');
        }
      });

    if (cronError) {
      // Still respond 200 so cron-job.org doesn't disable the job on transient errors
      sendSuccess(res, {
        success: false,
        processed: 0,
        durationMs,
        error: cronError,
        source,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    logger.info({ source, processed, durationMs }, 'Cron: /process complete');

    sendSuccess(res, {
      success: true,
      processed,
      durationMs,
      started,
      source,
      timestamp: new Date().toISOString(),
    });
  }
);
