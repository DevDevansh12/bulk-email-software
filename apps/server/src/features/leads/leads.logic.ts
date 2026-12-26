/** Auto Leads rules — pure logic, unit tested. */
import { timingSafeEqual } from 'node:crypto';

import { escapeHtml } from '../../lib/html-escape.js';

/** Every imported lead has these, so a placeholder can never reach an inbox unfilled. */
export const LEAD_VARIABLES = [
  'name',
  'first_name',
  'title',
  'company',
  'industry',
  'country',
  'email',
] as const;

const IST_OFFSET_MS = 5.5 * 60 * 60_000;
export const SEND_FROM_HOUR = 10;
export const SEND_UNTIL_HOUR = 18;

/** Monday to Friday, 10:00-18:00 India time. */
export function inSendingWindow(now: Date): boolean {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  const hour = ist.getUTCHours();
  return day >= 1 && day <= 5 && hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export function startOfIstDay(now: Date): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS
  );
}

/** How many emails may go out now: the daily limit, spread evenly over the sending hours. */
export function allowance(dailyLimit: number, usedToday: number, usedLastHour: number): number {
  const perHour = Math.ceil(dailyLimit / (SEND_UNTIL_HOUR - SEND_FROM_HOUR));
  return Math.max(0, Math.min(dailyLimit - usedToday, perHour - usedLastHour));
}

export interface AutomationText {
  from_name: string;
  postal_address: string;
  subject: string;
  body: string;
}

/** Why this automation cannot be switched on yet; empty when it is ready. */
export function automationProblems(a: AutomationText): string[] {
  const problems: string[] = [];
  if (!a.from_name.trim()) problems.push('Add the sender name.');
  if (!a.postal_address.trim()) problems.push('Add your business postal address.');
  if (!a.subject.trim()) problems.push('Write the email subject.');
  if (!a.body.trim()) problems.push('Write the email text.');
  const used = [...`${a.subject} ${a.body}`.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]!);
  const unknown = [
    ...new Set(
      used.filter((v) => !(LEAD_VARIABLES as readonly string[]).includes(v.toLowerCase()))
    ),
  ];
  if (unknown.length) {
    problems.push(
      `Unknown variable: ${unknown.map((v) => `{{${v}}}`).join(', ')}. Use ${LEAD_VARIABLES.map((v) => `{{${v}}}`).join(', ')}.`
    );
  }
  return problems;
}

/** The email body with the sender's identity and an unsubscribe link, which cannot be left out. */
export function buildLeadBody(a: AutomationText): string {
  const footer = `<p style="margin-top:28px;font-size:12px;color:#777777;">${escapeHtml(a.from_name.trim())}<br/>${escapeHtml(a.postal_address.trim()).replace(/\r?\n/g, ', ')}<br/><a href="{{unsubscribe_url}}" style="color:#777777;">Unsubscribe</a></p>`;
  const isHtml = /<[a-z][\s\S]*>/i.test(a.body);
  const body = (isHtml ? a.body : `<p>${a.body.trim().replace(/\r?\n/g, '<br/>')}</p>`).replace(
    /\{\{\s*(\w+)\s*\}\}/g,
    '{{$1}}'
  );
  const end = body.toLowerCase().lastIndexOf('</body>');
  return end === -1 ? body + footer : body.slice(0, end) + footer + body.slice(end);
}

export function secretMatches(given: string | undefined, expected: string): boolean {
  if (!given || expected.length < 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const DEFAULT_SUBJECT = 'Quick question for {{company}}';
export const DEFAULT_BODY = `Hi {{first_name}},

I came across {{company}} while looking at {{industry}} businesses in {{country}}.

[Write one or two sentences about what you offer and why it helps them.]

Would you be open to a short call this week?`;
