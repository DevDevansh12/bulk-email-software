/**
 * Auto Leads — receives leads from sales.bulkflow.in and emails them through
 * the normal campaign sender.
 *
 * new → queued (claimed for one campaign) → sent | failed
 *   ↘ unsubscribed (any time)
 */
import { isValidEmail, normalizeEmail } from '@saas/shared';
import { z } from 'zod';

import { env } from '../../config/env.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { createError } from '../../lib/app-error.js';
import { logger } from '../../lib/logger.js';
import { createCampaign, sendCampaignHeadless } from '../campaigns/campaigns.service.js';

import {
  allowance,
  automationProblems,
  buildLeadBody,
  DEFAULT_BODY,
  DEFAULT_SUBJECT,
  inSendingWindow,
  startOfIstDay,
} from './leads.logic.js';
import { unsubscribeEmails, unsubscribedAmong } from './unsubscribe.service.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max).default('');

const leadSchema = z.object({
  externalId: text(64),
  business: text(120),
  email: z
    .string()
    .transform((v) => normalizeEmail(v))
    .refine((v) => isValidEmail(v), 'Invalid email'),
  name: text(200),
  title: text(200),
  company: text(200),
  industry: text(200),
  country: text(100),
  phone: optional(60),
  linkedinUrl: optional(500),
  website: optional(500),
});

export const syncSchema = z.object({
  leads: z.array(leadSchema).max(100).default([]),
  /** Do-not-contact addresses on the sales side */
  suppressed: z.array(z.string()).max(500).default([]),
  /** Leads whose result the sales side wants back */
  track: z.array(z.string().max(64)).max(200).default([]),
});
export type SyncBody = z.infer<typeof syncSchema>;

interface AutomationRow {
  id: string;
  user_id: string;
  business: string;
  enabled: boolean;
  from_name: string;
  postal_address: string;
  subject: string;
  body: string;
  daily_limit: number;
  last_error: string | null;
}

interface LeadRow {
  id: string;
  external_id: string;
  business: string;
  email: string;
  name: string;
  title: string;
  company: string;
  industry: string;
  country: string;
  phone: string;
  linkedin_url: string;
  website: string;
  status: string;
  campaign_id: string | null;
  queued_at: string | null;
  created_at: string;
  updated_at: string;
}

const now = () => new Date().toISOString();

function check(error: { message: string } | null, what: string): void {
  if (!error) return;
  logger.error({ dbError: error.message }, `Auto Leads: ${what} failed`);
  throw createError.internal(
    `Auto Leads: ${what} failed. Make sure supabase/auto_leads_migration.sql has been run.`
  );
}

// ── Account ───────────────────────────────────────────────────────────────────

let account: { email: string; id: string } | null = null;

/** The one BulkFlow account that receives leads. Chosen on this server, never by the caller. */
export async function leadsAccountId(): Promise<string> {
  const email = env.LEADS_ACCOUNT_EMAIL.trim().toLowerCase();
  if (!email) throw createError.internal('LEADS_ACCOUNT_EMAIL is not set');
  if (account?.email === email) return account.id;
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw createError.internal('Could not look up the leads account');
    const user = data.users.find((u) => u.email?.toLowerCase() === email);
    if (user) {
      account = { email, id: user.id };
      return user.id;
    }
    if (data.users.length < 200)
      throw createError.notFound('BulkFlow account for LEADS_ACCOUNT_EMAIL');
  }
}

// ── Sync with sales.bulkflow.in ───────────────────────────────────────────────

export async function syncLeads(userId: string, body: SyncBody) {
  if (body.suppressed.length) await unsubscribeEmails(userId, body.suppressed, 'sales');

  if (body.leads.length) {
    const businesses = [...new Set(body.leads.map((l) => l.business))];
    const { error: autoErr } = await supabaseAdmin.from('lead_automations').upsert(
      businesses.map((business) => ({
        user_id: userId,
        business,
        from_name: business,
        subject: DEFAULT_SUBJECT,
        body: DEFAULT_BODY,
      })),
      { onConflict: 'user_id,business', ignoreDuplicates: true }
    );
    check(autoErr, 'saving businesses');

    const optedOut = await unsubscribedAmong(
      userId,
      body.leads.map((l) => l.email)
    );
    const unique = [...new Map(body.leads.map((l) => [l.email, l])).values()];
    const { error } = await supabaseAdmin.from('auto_leads').upsert(
      unique.map((l) => ({
        user_id: userId,
        business: l.business,
        external_id: l.externalId,
        email: l.email,
        name: l.name,
        title: l.title,
        company: l.company,
        industry: l.industry,
        country: l.country,
        phone: l.phone,
        linkedin_url: l.linkedinUrl,
        website: l.website,
        status: optedOut.has(l.email) ? 'unsubscribed' : 'new',
      })),
      { onConflict: 'user_id,email', ignoreDuplicates: true }
    );
    check(error, 'saving leads');
  }

  const ids = [...new Set([...body.leads.map((l) => l.externalId), ...body.track])];
  const statuses: { externalId: string; status: string; at: string }[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin
      .from('auto_leads')
      .select('external_id, status, updated_at')
      .eq('user_id', userId)
      .in('external_id', ids.slice(i, i + 100));
    check(error, 'reading results');
    for (const r of data ?? [])
      statuses.push({ externalId: r.external_id, status: r.status, at: r.updated_at });
  }
  return { received: body.leads.length, statuses };
}

// ── Automatic sending ─────────────────────────────────────────────────────────

async function countQueuedSince(a: AutomationRow, since: Date): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('auto_leads')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', a.user_id)
    .eq('business', a.business)
    .gte('queued_at', since.toISOString());
  check(error, 'counting sent emails');
  return count ?? 0;
}

/** Copy delivery results from the campaign onto its leads. */
async function settleCampaign(a: AutomationRow, campaignId: string): Promise<void> {
  const { data: campaign, error } = await supabaseAdmin
    .from('campaigns')
    .select('id, status, error_message')
    .eq('id', campaignId)
    .maybeSingle();
  check(error, 'reading campaign');
  if (!campaign || !['completed', 'failed'].includes(campaign.status)) return;

  const { data: recipients, error: recErr } = await supabaseAdmin
    .from('campaign_recipients')
    .select('email, status')
    .eq('campaign_id', campaignId);
  check(recErr, 'reading campaign results');
  const rows = recipients ?? [];

  // Nothing was accepted and the campaign itself failed (e.g. wrong SMTP password): keep the
  // leads for later and pause, instead of using up every lead on a broken mail server.
  if (campaign.error_message && rows.length > 0 && rows.every((r) => r.status === 'failed')) {
    const { error: backErr } = await supabaseAdmin
      .from('auto_leads')
      .update({ status: 'new', campaign_id: null, queued_at: null, updated_at: now() })
      .eq('campaign_id', campaignId)
      .eq('status', 'queued');
    check(backErr, 'returning leads');
    await pause(a, campaign.error_message);
    return;
  }

  for (const [status, match] of [
    ['sent', (s: string) => s === 'sent'],
    // 'pending' here means the result could not be saved: never retried, so nobody is emailed twice
    ['failed', (s: string) => s !== 'sent'],
  ] as const) {
    const emails = rows.filter((r) => match(r.status)).map((r) => r.email);
    if (!emails.length) continue;
    const { error: updErr } = await supabaseAdmin
      .from('auto_leads')
      .update({ status, updated_at: now() })
      .eq('campaign_id', campaignId)
      .eq('status', 'queued')
      .in('email', emails);
    check(updErr, 'saving results');
  }
}

async function pause(a: AutomationRow, reason: string): Promise<void> {
  logger.warn({ business: a.business, reason }, 'Auto Leads: paused');
  await supabaseAdmin
    .from('lead_automations')
    .update({ enabled: false, last_error: reason, updated_at: now() })
    .eq('id', a.id);
}

/** Finish what an earlier pass or a server restart left behind. */
async function settleOpen(a: AutomationRow): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('auto_leads')
    .select('id, campaign_id, queued_at')
    .eq('user_id', a.user_id)
    .eq('business', a.business)
    .eq('status', 'queued')
    .limit(500);
  check(error, 'reading open leads');
  for (const id of new Set((data ?? []).map((l) => l.campaign_id as string | null))) {
    if (id) await settleCampaign(a, id);
  }
  // Interrupted before its campaign was recorded. It may have been sent, so it is not tried again.
  const cutoff = Date.now() - 30 * 60_000;
  const lost = (data ?? [])
    .filter((l) => !l.campaign_id && Date.parse(l.queued_at) < cutoff)
    .map((l) => l.id);
  if (lost.length) {
    await supabaseAdmin
      .from('auto_leads')
      .update({ status: 'failed', updated_at: now() })
      .in('id', lost)
      .eq('status', 'queued');
  }
}

async function sendFor(a: AutomationRow, at: Date): Promise<number> {
  const today = await countQueuedSince(a, startOfIstDay(at));
  const lastHour = await countQueuedSince(a, new Date(at.getTime() - 60 * 60_000));
  const limit = allowance(a.daily_limit, today, lastHour);
  if (!limit) return 0;

  const { data: next, error } = await supabaseAdmin
    .from('auto_leads')
    .select('id')
    .eq('user_id', a.user_id)
    .eq('business', a.business)
    .eq('status', 'new')
    .order('created_at', { ascending: true })
    .limit(limit);
  check(error, 'choosing leads');
  if (!next?.length) return 0;

  // Claim atomically: a second pass running at the same time gets nothing for these rows
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from('auto_leads')
    .update({ status: 'queued', queued_at: at.toISOString(), updated_at: now() })
    .in(
      'id',
      next.map((l) => l.id)
    )
    .eq('status', 'new')
    .select('*');
  check(claimErr, 'claiming leads');
  const leads = (claimed ?? []) as LeadRow[];
  if (!leads.length) return 0;

  // If creating the campaign throws, the leads stay claimed and are closed as failed, never emailed twice.
  const { campaignId } = await createCampaign(
    a.user_id,
    { subject: a.subject, fromName: a.from_name, body: buildLeadBody(a) },
    leads.map((l, i) => ({
      email: l.email,
      name: l.name,
      rowNumber: i + 1,
      mergeData: {
        first_name: l.name.split(/\s+/)[0]!,
        title: l.title,
        company: l.company,
        industry: l.industry,
        country: l.country,
      },
    })),
    // Sent right below. The later time only makes the cron a backup if this process stops now.
    new Date(at.getTime() + 5 * 60_000).toISOString()
  );
  const { error: linkErr } = await supabaseAdmin
    .from('auto_leads')
    .update({ campaign_id: campaignId })
    .in(
      'id',
      leads.map((l) => l.id)
    );
  check(linkErr, 'linking campaign');

  await sendCampaignHeadless(campaignId, a.user_id);
  await settleCampaign(a, campaignId);
  return leads.length;
}

let running = false;

/** Called after every sync and by the cron. Does nothing outside the sending hours. */
export async function processAutoLeads(at = new Date()): Promise<{ emailed: number }> {
  if (running) return { emailed: 0 };
  running = true;
  let emailed = 0;
  try {
    const { data, error } = await supabaseAdmin.from('lead_automations').select('*');
    if (error) return { emailed }; // migration not run yet: the feature is simply off
    for (const a of (data ?? []) as AutomationRow[]) {
      try {
        await settleOpen(a);
        if (!a.enabled || !inSendingWindow(at)) continue;
        const problems = automationProblems(a);
        if (problems.length) await pause(a, problems.join(' '));
        else emailed += await sendFor(a, at);
      } catch (err) {
        logger.error({ err, business: a.business }, 'Auto Leads: sending failed');
      }
    }
  } finally {
    running = false;
  }
  return { emailed };
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

export async function getOverview(userId: string, page: number) {
  const size = 50;
  const [automations, leads, ...counts] = await Promise.all([
    supabaseAdmin.from('lead_automations').select('*').eq('user_id', userId).order('business'),
    supabaseAdmin
      .from('auto_leads')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range((page - 1) * size, page * size - 1),
    ...(['new', 'queued', 'sent', 'failed', 'unsubscribed'] as const).map(async (status) => {
      const r = await supabaseAdmin
        .from('auto_leads')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('status', status);
      return [status, r.count ?? 0] as const;
    }),
  ]);
  check(automations.error, 'reading settings');
  check(leads.error, 'reading leads');
  return {
    automations: ((automations.data ?? []) as AutomationRow[]).map((a) => ({
      id: a.id,
      business: a.business,
      enabled: a.enabled,
      fromName: a.from_name,
      postalAddress: a.postal_address,
      subject: a.subject,
      body: a.body,
      dailyLimit: a.daily_limit,
      lastError: a.last_error,
    })),
    counts: Object.fromEntries(counts),
    leads: ((leads.data ?? []) as LeadRow[]).map((l) => ({
      id: l.id,
      business: l.business,
      name: l.name,
      title: l.title,
      company: l.company,
      industry: l.industry,
      country: l.country,
      email: l.email,
      phone: l.phone,
      linkedinUrl: l.linkedin_url,
      status: l.status,
      campaignId: l.campaign_id,
      createdAt: l.created_at,
    })),
    total: leads.count ?? 0,
    page,
    pageSize: size,
  };
}

export const automationSchema = z.object({
  enabled: z.boolean(),
  fromName: z
    .string()
    .trim()
    .max(120)
    .regex(/^[^\r\n]*$/),
  postalAddress: z.string().trim().max(300),
  subject: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n]*$/),
  body: z.string().max(100_000),
  dailyLimit: z.number().int().min(1).max(200),
});

export async function saveAutomation(
  userId: string,
  id: string,
  b: z.infer<typeof automationSchema>
): Promise<void> {
  const row = {
    from_name: b.fromName,
    postal_address: b.postalAddress,
    subject: b.subject,
    body: b.body,
  };
  if (b.enabled) {
    const problems = automationProblems(row);
    if (/\[Write [^\]]*\]/.test(b.body))
      problems.push('Replace the text in [square brackets] with your own.');
    if (env.NODE_ENV === 'production' && !env.SERVER_URL)
      problems.push('SERVER_URL is not set on the server, so unsubscribe links would not work.');
    if (problems.length) throw createError.badRequest(problems.join(' '));
  }
  const { data, error } = await supabaseAdmin
    .from('lead_automations')
    .update({
      ...row,
      enabled: b.enabled,
      daily_limit: b.dailyLimit,
      updated_at: now(),
      ...(b.enabled && { last_error: null }),
    })
    .eq('id', id)
    .eq('user_id', userId)
    .select('id');
  check(error, 'saving settings');
  if (!data?.length) throw createError.notFound('Automation');
}
