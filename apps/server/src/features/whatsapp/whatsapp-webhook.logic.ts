/**
 * Pure webhook logic (no I/O) — unit tested.
 *
 * 1. Signature verification: Meta signs every POST with HMAC-SHA256 of the raw
 *    body using the App Secret, sent as `X-Hub-Signature-256: sha256=<hex>`.
 * 2. Status transitions: Meta may deliver callbacks more than once and out of
 *    order. Transitions only move forward (pending → sent → delivered → read),
 *    so replays are no-ops and counters derived from recipient rows can't inflate.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import type { WhatsAppRecipientStatus } from '@saas/shared';

export function verifyMetaSignature(
  rawBody: Buffer | undefined,
  header: string | undefined,
  appSecret: string
): boolean {
  if (!rawBody || !header || !appSecret) return false;
  const [scheme, signature] = header.split('=', 2);
  if (scheme !== 'sha256' || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;

  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const provided = Buffer.from(signature, 'hex');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export interface RecipientDeliveryState {
  status: WhatsAppRecipientStatus | string;
  delivered_at: string | null;
  read_at: string | null;
  error: string | null;
}

export interface MetaStatusError {
  code?: number;
  title?: string;
  message?: string;
  error_data?: { details?: string };
}

export interface MetaStatusEvent {
  id: string; // wamid
  status: string; // sent | delivered | read | failed | (others ignored)
  timestamp?: string; // unix seconds
  recipient_id?: string;
  errors?: MetaStatusError[];
}

const RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3 };

export function eventTimestamp(event: MetaStatusEvent, now: Date = new Date()): string {
  const seconds = Number(event.timestamp);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : now.toISOString();
}

export function describeStatusError(errors: MetaStatusError[] | undefined): {
  error: string;
  errorCode: string | null;
} {
  const first = errors?.[0];
  if (!first) return { error: 'Meta reported the message as failed', errorCode: null };
  const text = [first.title, first.error_data?.details ?? first.message].filter(Boolean).join(': ');
  return {
    error: text || 'Meta reported the message as failed',
    errorCode: first.code !== undefined ? String(first.code) : null,
  };
}

/**
 * Columns to update for this event, or null when the event changes nothing
 * (duplicate, stale, out-of-order regression, simulated row, unknown status).
 */
export function computeStatusUpdate(
  current: RecipientDeliveryState,
  event: MetaStatusEvent,
  now: Date = new Date()
): Record<string, string | null> | null {
  if (current.status === 'simulated') return null;
  const ts = eventTimestamp(event, now);
  const currentRank = RANK[current.status] ?? -1; // failed / unknown = -1

  switch (event.status) {
    case 'sent':
      return current.status === 'pending' ? { status: 'sent' } : null;

    case 'delivered':
      if (currentRank >= 2) {
        // read arrived first: backfill delivered_at once, keep status
        return current.delivered_at ? null : { delivered_at: ts };
      }
      // Positive delivery evidence also supersedes an earlier failure
      return { status: 'delivered', delivered_at: current.delivered_at ?? ts };

    case 'read':
      if (current.status === 'read') return null;
      return { status: 'read', read_at: ts, delivered_at: current.delivered_at ?? ts };

    case 'failed': {
      if (currentRank >= 2) return null; // already delivered — ignore a late/duplicate failure
      const { error, errorCode } = describeStatusError(event.errors);
      if (current.status === 'failed' && current.error === error) return null;
      return { status: 'failed', error, error_code: errorCode };
    }

    default:
      return null;
  }
}

// ── Webhook routing helpers ──────────────────────────────────────────────────

/**
 * Public webhook paths: the canonical `/api/webhooks/whatsapp` (registered in
 * Meta) and the legacy `/api/<version>/whatsapp/webhook`, kept so existing
 * Meta configurations keep working. Query string and trailing slash ignored.
 */
const WEBHOOK_PATH_REGEX = /^\/api\/(?:webhooks\/whatsapp|v\d+\/whatsapp\/webhook)\/?$/;

export function isWhatsAppWebhookPath(url: string | undefined): boolean {
  if (!url) return false;
  return WEBHOOK_PATH_REGEX.test(url.split('?', 1)[0]!);
}

// ── Inbound payload parsing ──────────────────────────────────────────────────

export interface MetaInboundMessage {
  from: string;
  id: string; // wamid
  timestamp?: string;
  type: string; // text | image | audio | video | document | sticker | location | contacts | button | interactive | reaction | order | system | unsupported
  text?: { body?: string };
  image?: { id?: string; caption?: string };
  video?: { id?: string; caption?: string };
  document?: { id?: string; caption?: string; filename?: string };
  audio?: { id?: string };
  sticker?: { id?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  reaction?: { message_id?: string; emoji?: string };
  context?: { id?: string; from?: string };
  errors?: MetaStatusError[];
}

export interface InboundMessage {
  wamid: string;
  phoneNumberId: string;
  from: string;
  contactName: string | null;
  type: string;
  /** Human-readable text for text/button/interactive/caption messages */
  text: string | null;
  mediaId: string | null;
  /** wamid of the message this one replies or reacts to */
  contextWamid: string | null;
  receivedAt: string;
  raw: MetaInboundMessage;
}

export interface WebhookError {
  code?: number;
  title?: string;
  message?: string;
}

export interface ParsedWebhook {
  statuses: MetaStatusEvent[];
  messages: InboundMessage[];
  /** Account-level errors Meta reports in the webhook value itself */
  errors: WebhookError[];
  /** Fields other than `messages` (e.g. message_template_status_update) — logged, not processed */
  ignoredFields: string[];
}

interface WebhookValue {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: { wa_id?: string; profile?: { name?: string } }[];
  messages?: MetaInboundMessage[];
  statuses?: MetaStatusEvent[];
  errors?: WebhookError[];
}

export interface WebhookBody {
  object?: string;
  entry?: { id?: string; changes?: { field?: string; value?: WebhookValue }[] }[];
}

function inboundText(m: MetaInboundMessage): string | null {
  switch (m.type) {
    case 'text':
      return m.text?.body ?? null;
    case 'button':
      return m.button?.text ?? m.button?.payload ?? null;
    case 'interactive':
      return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
    case 'reaction':
      return m.reaction?.emoji ?? null;
    case 'image':
      return m.image?.caption ?? null;
    case 'video':
      return m.video?.caption ?? null;
    case 'document':
      return m.document?.caption ?? m.document?.filename ?? null;
    default:
      return null;
  }
}

function inboundMediaId(m: MetaInboundMessage): string | null {
  return m.image?.id ?? m.video?.id ?? m.document?.id ?? m.audio?.id ?? m.sticker?.id ?? null;
}

/** Split a Meta webhook body into status updates, inbound messages and errors. */
export function parseWebhookPayload(body: unknown, now: Date = new Date()): ParsedWebhook {
  const result: ParsedWebhook = { statuses: [], messages: [], errors: [], ignoredFields: [] };
  const b = body as WebhookBody | null;
  if (!b || b.object !== 'whatsapp_business_account' || !Array.isArray(b.entry)) return result;

  for (const entry of b.entry) {
    for (const change of entry?.changes ?? []) {
      if (change?.field !== 'messages') {
        if (change?.field) result.ignoredFields.push(change.field);
        continue;
      }
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id ?? '';

      for (const s of value.statuses ?? []) {
        if (s?.id && s.status) result.statuses.push(s);
      }

      for (const m of value.messages ?? []) {
        if (!m?.id || !m.from || !m.type) continue;
        const contact = value.contacts?.find((c) => c.wa_id === m.from) ?? value.contacts?.[0];
        result.messages.push({
          wamid: m.id,
          phoneNumberId,
          from: m.from,
          contactName: contact?.profile?.name ?? null,
          type: m.type,
          text: inboundText(m),
          mediaId: inboundMediaId(m),
          contextWamid: m.context?.id ?? m.reaction?.message_id ?? null,
          receivedAt: eventTimestamp(
            { id: m.id, status: '', ...(m.timestamp && { timestamp: m.timestamp }) },
            now
          ),
          raw: m,
        });
      }

      for (const e of value.errors ?? []) result.errors.push(e);
    }
  }
  return result;
}

/** "919876543210" → "91******3210" — phone numbers are personal data; keep them out of logs. */
export function maskPhone(phone: string | undefined): string {
  if (!phone) return '';
  if (phone.length <= 6) return '*'.repeat(phone.length);
  return `${phone.slice(0, 2)}${'*'.repeat(phone.length - 6)}${phone.slice(-4)}`;
}
