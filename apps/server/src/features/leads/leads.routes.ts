/**
 * Auto Leads routes.
 *
 * POST /leads/sync             — sales.bulkflow.in only (shared secret), every few minutes
 * GET  /leads                  — leads and settings of the signed-in user
 * PUT  /leads/automations/:id  — email text, limit, on/off
 */
import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';

import { env } from '../../config/env.js';
import { createError } from '../../lib/app-error.js';
import { logger } from '../../lib/logger.js';
import { sendSuccess } from '../../lib/response.js';
import { authenticate } from '../../middleware/auth.middleware.js';

import { secretMatches } from './leads.logic.js';
import * as LeadsService from './leads.service.js';

const router = Router();

function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  throw createError.badRequest(
    `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? 'Invalid request'}`
  );
}

router.post('/sync', async (req: Request, res: Response) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!secretMatches(token, env.LEADS_SYNC_SECRET))
    throw createError.unauthorized('Invalid sync secret');
  const body = parse(LeadsService.syncSchema, req.body);
  const userId = await LeadsService.leadsAccountId();
  sendSuccess(res, await LeadsService.syncLeads(userId, body));
  // The sync doubles as the clock for sending, so this works even without an external cron
  LeadsService.processAutoLeads().catch((err) => logger.error({ err }, 'Auto Leads pass failed'));
});

router.get('/', authenticate, async (req: Request, res: Response) => {
  const page = Math.max(1, parseInt(String(req.query['page'] ?? '1'), 10) || 1);
  sendSuccess(res, await LeadsService.getOverview(req.user!.id, page));
});

router.put('/automations/:id', authenticate, async (req: Request, res: Response) => {
  await LeadsService.saveAutomation(
    req.user!.id,
    req.params['id'] as string,
    parse(LeadsService.automationSchema, req.body)
  );
  sendSuccess(res, { saved: true });
});

export { router as leadsRouter };
