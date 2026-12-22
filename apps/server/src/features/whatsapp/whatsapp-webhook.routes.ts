/**
 * Meta WhatsApp Cloud API webhook.
 *
 * Mounted at:
 *   /api/webhooks/whatsapp          — canonical callback URL registered in Meta
 *   /api/v1/whatsapp/webhook        — legacy path, kept for existing setups
 *
 * GET  -> Verification handshake. Returns hub.challenge (text/plain, 200) when
 *         hub.mode=subscribe and hub.verify_token matches WHATSAPP_VERIFY_TOKEN
 *         (falls back to the legacy WHATSAPP_WEBHOOK_VERIFY_TOKEN); 403 otherwise.
 * POST -> Inbound messages and delivery statuses (sent, delivered, read, failed).
 *
 * Authenticity: POSTs must carry a valid X-Hub-Signature-256 (HMAC-SHA256 of the
 * raw body with WHATSAPP_APP_SECRET). Without an app secret, POSTs are rejected
 * in production and accepted with a warning in development.
 *
 * Meta expects a 200 within a few seconds and retries otherwise, so the request
 * is acknowledged first and events are processed afterwards. Processing is
 * idempotent: statuses only move forward, inbound messages are unique by wamid.
 *
 * Never logged: the verify token, the app secret, message text, full phone numbers.
 */
import { timingSafeEqual } from 'node:crypto';

import { Router, type Request, type Response } from 'express';

import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { whatsappWebhookRateLimiter } from '../../middleware/rate-limiters.middleware.js';

import { maskPhone, parseWebhookPayload, verifyMetaSignature } from './whatsapp-webhook.logic.js';
import { processStatusEvent, recordInboundMessage } from './whatsapp.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Raw request body, captured only for the WhatsApp webhook (see app.ts) */
      rawBody?: Buffer;
    }
  }
}

const log = logger.child({ component: 'whatsapp-webhook' });
const router = Router();

router.use(whatsappWebhookRateLimiter);

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function verifyToken(): string {
  return env.WHATSAPP_VERIFY_TOKEN || env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
}

// ── GET: verification handshake ─────────────────────────────────────────────
router.get('/', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expected = verifyToken();

  if (!expected) {
    log.error('Verification attempted but WHATSAPP_VERIFY_TOKEN is not set');
    res.sendStatus(403);
    return;
  }

  if (mode !== 'subscribe') {
    log.warn(
      { mode: typeof mode === 'string' ? mode.slice(0, 32) : typeof mode },
      'Verification failed: hub.mode is not "subscribe"'
    );
    res.sendStatus(403);
    return;
  }

  if (typeof token !== 'string' || !safeEqual(token, expected)) {
    log.warn('Verification failed: hub.verify_token does not match');
    res.sendStatus(403);
    return;
  }

  if (typeof challenge !== 'string' || challenge.length === 0) {
    log.warn('Verification failed: hub.challenge missing');
    res.sendStatus(400);
    return;
  }

  log.info('Webhook verified by Meta');
  res.status(200).type('text/plain').send(challenge);
});

// ── POST: event notifications ───────────────────────────────────────────────
router.post('/', (req: Request, res: Response) => {
  if (env.WHATSAPP_APP_SECRET) {
    if (!req.rawBody) {
      // Body wasn't JSON (or was empty) so it was never captured — can't be a Meta event
      log.warn({ contentType: req.get('content-type') }, 'Rejected: missing or non-JSON body');
      res.sendStatus(400);
      return;
    }
    if (
      !verifyMetaSignature(req.rawBody, req.get('x-hub-signature-256'), env.WHATSAPP_APP_SECRET)
    ) {
      log.warn(
        { hasSignature: Boolean(req.get('x-hub-signature-256')) },
        'Rejected: invalid X-Hub-Signature-256 (check WHATSAPP_APP_SECRET matches the Meta app that owns this webhook)'
      );
      res.sendStatus(401);
      return;
    }
  } else if (env.NODE_ENV === 'production') {
    log.error('Rejected: WHATSAPP_APP_SECRET is not configured');
    res.sendStatus(503);
    return;
  } else {
    log.warn('WHATSAPP_APP_SECRET not set — accepting UNSIGNED webhook (development only)');
  }

  // Acknowledge before processing: Meta retries slow or failed deliveries
  res.sendStatus(200);

  if (req.body?.object !== 'whatsapp_business_account') {
    log.warn(
      { object: typeof req.body?.object === 'string' ? req.body.object.slice(0, 64) : undefined },
      'Ignored: not a WhatsApp Business Account event'
    );
    return;
  }
  const parsed = parseWebhookPayload(req.body);

  for (const e of parsed.errors) {
    log.error({ code: e.code, title: e.title }, 'Meta reported a webhook-level error');
  }
  if (parsed.ignoredFields.length > 0) {
    log.info(
      { fields: parsed.ignoredFields },
      'Ignored webhook fields (subscribe only to "messages" if unused)'
    );
  }

  void processEvents(parsed).catch((err) =>
    log.error({ err }, 'Unexpected webhook processing error')
  );
});

async function processEvents(parsed: ReturnType<typeof parseWebhookPayload>): Promise<void> {
  for (const message of parsed.messages) {
    try {
      await recordInboundMessage(message);
    } catch (err) {
      log.error(
        { err, wamid: message.wamid, from: maskPhone(message.from), type: message.type },
        'Failed to process inbound message'
      );
    }
  }

  for (const status of parsed.statuses) {
    const context = {
      wamid: status.id,
      status: status.status,
      recipient: maskPhone(status.recipient_id),
    };
    if (status.status === 'failed') {
      const first = status.errors?.[0];
      log.warn(
        { ...context, code: first?.code, title: first?.title },
        'Meta reported message delivery failure'
      );
    }
    try {
      const changed = await processStatusEvent(status);
      log.info({ ...context, changed }, 'Status update processed');
    } catch (err) {
      log.error({ err, ...context }, 'Failed to process status update');
    }
  }
}

export { router as whatsappWebhookRouter };
