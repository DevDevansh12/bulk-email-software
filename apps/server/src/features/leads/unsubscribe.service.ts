/** Opt-outs. Applies to every campaign of the account, not only Auto Leads. */
import { isValidEmail, normalizeEmail } from '@saas/shared';

import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../lib/logger.js';

const CHUNK = 100;
/** Postgres / PostgREST codes for "table does not exist" (migration not run yet) */
const TABLE_MISSING = ['42P01', 'PGRST205'];

/** Which of these addresses opted out. Throws when unknown, so callers never send on a guess. */
export async function unsubscribedAmong(userId: string, emails: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const list = [...new Set(emails.map((e) => normalizeEmail(e)))];
  for (let i = 0; i < list.length; i += CHUNK) {
    const { data, error } = await supabaseAdmin
      .from('email_unsubscribes')
      .select('email')
      .eq('user_id', userId)
      .in('email', list.slice(i, i + CHUNK));
    if (error && TABLE_MISSING.includes(error.code)) return found;
    if (error) throw new Error(`Could not check unsubscribed addresses: ${error.message}`);
    for (const r of data ?? []) found.add(r.email);
  }
  return found;
}

export async function unsubscribeEmails(
  userId: string,
  emails: string[],
  source: 'link' | 'sales'
): Promise<void> {
  const list = [...new Set(emails.map((e) => normalizeEmail(e)).filter((e) => isValidEmail(e)))];
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK);
    const { error } = await supabaseAdmin.from('email_unsubscribes').upsert(
      chunk.map((email) => ({ user_id: userId, email, source })),
      { onConflict: 'user_id,email', ignoreDuplicates: true }
    );
    if (error) throw new Error(`Could not save unsubscribe: ${error.message}`);
    const { error: leadErr } = await supabaseAdmin
      .from('auto_leads')
      .update({ status: 'unsubscribed', updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .in('email', chunk)
      .neq('status', 'unsubscribed');
    if (leadErr) logger.error({ dbError: leadErr.message }, 'Failed to mark leads unsubscribed');
  }
}

/** From a link in an email. The recipient id is a random UUID known only to that recipient. */
export async function unsubscribeRecipient(
  campaignId: string,
  recipientId: string
): Promise<boolean> {
  const { data: recipient, error } = await supabaseAdmin
    .from('campaign_recipients')
    .select('email')
    .eq('id', recipientId)
    .eq('campaign_id', campaignId)
    .maybeSingle();
  if (error || !recipient) return false;
  const { data: campaign, error: campErr } = await supabaseAdmin
    .from('campaigns')
    .select('user_id')
    .eq('id', campaignId)
    .maybeSingle();
  if (campErr || !campaign) return false;
  await unsubscribeEmails(campaign.user_id, [recipient.email], 'link');
  return true;
}
