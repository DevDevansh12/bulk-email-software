/**
 * Public Tracking Routes (No Auth Middleware Required).
 *
 * RATE LIMITING:
 * - Tracking events: 1000 events per 15 minutes per IP (very permissive)
 *
 * GET /api/v1/tracking/open/:campaignId/:recipientId.gif -> Pixel image
 * GET /api/v1/tracking/click/:campaignId/:recipientId?url=... -> Link redirect
 *
 * NOTE: These endpoints are public because they're embedded in emails.
 * Rate limiting is permissive to avoid blocking legitimate email opens/clicks.
 */
import { Router, type Request, type Response } from 'express';

import { logger } from '../../lib/logger.js';
import { trackingRateLimiter } from '../../middleware/rate-limiters.middleware.js';
import { unsubscribeRecipient } from '../leads/unsubscribe.service.js';

import { TRANSPARENT_GIF_BUFFER, recordOpen, recordClick } from './tracking.service.js';

const router = Router();

// Apply rate limiting to all tracking routes
router.use(trackingRateLimiter);

// Pixel Open Tracking
router.get('/open/:campaignId/:recipientId.gif', (req: Request, res: Response) => {
  const campaignId = req.params['campaignId'] as string;
  const recipientId = req.params['recipientId'] as string;

  if (campaignId && recipientId) {
    void recordOpen(campaignId, recipientId);
  }

  res.setHeader('Content-Type', 'image/gif');
  // Loaded from inside webmail pages, so it must not inherit the app-wide same-origin policy
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.send(TRANSPARENT_GIF_BUFFER);
});

// Link Click Tracking
router.get('/click/:campaignId/:recipientId', (req: Request, res: Response) => {
  const campaignId = req.params['campaignId'] as string;
  const recipientId = req.params['recipientId'] as string;
  const targetUrl = req.query['url'] as string;

  if (campaignId && recipientId) {
    void recordClick(campaignId, recipientId);
  }

  const destination = targetUrl && targetUrl.startsWith('http') ? targetUrl : '/';
  res.redirect(302, destination);
});

function unsubscribePage(title: string, content: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;max-width:440px;margin:80px auto;padding:0 20px;text-align:center;color:#222"><h1 style="font-size:22px">${title}</h1>${content}</body></html>`;
}

// Opening the link only asks: mail scanners open every link and must not unsubscribe people
router.get('/unsubscribe/:campaignId/:recipientId', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.send(
    unsubscribePage(
      'Unsubscribe',
      '<p>Stop receiving these emails?</p><form method="post"><button type="submit" style="padding:12px 24px;border:0;border-radius:6px;background:#4f46e5;color:#fff;font-size:16px;cursor:pointer">Yes, unsubscribe me</button></form>'
    )
  );
});

// The button above, and the one-click button in Gmail / Yahoo / Outlook
router.post('/unsubscribe/:campaignId/:recipientId', async (req: Request, res: Response) => {
  const done = await unsubscribeRecipient(
    req.params['campaignId'] as string,
    req.params['recipientId'] as string
  ).catch((err) => {
    logger.error({ err }, 'Unsubscribe failed');
    return false;
  });
  res
    .status(done ? 200 : 400)
    .send(
      done
        ? unsubscribePage(
            'You are unsubscribed',
            '<p>You will not receive any more of these emails.</p>'
          )
        : unsubscribePage(
            'Something went wrong',
            '<p>Please try again, or reply to the email and ask to be removed.</p>'
          )
    );
});

export { router as trackingRouter };
