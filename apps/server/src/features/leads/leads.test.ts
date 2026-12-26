import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderEmailHtml } from '../campaigns/email-html.js';

import {
  allowance,
  automationProblems,
  buildLeadBody,
  inSendingWindow,
  secretMatches,
  startOfIstDay,
} from './leads.logic.js';

const ok = {
  from_name: 'MaMo <x>',
  postal_address: '1 Road,\nPune',
  subject: 'Hi {{company}}',
  body: 'Hello {{ first_name }}\nBye',
};

describe('auto leads', () => {
  it('sends only on weekdays between 10:00 and 18:00 India time', () => {
    assert.equal(inSendingWindow(new Date('2026-12-28T04:29:00Z')), false); // Mon 09:59
    assert.equal(inSendingWindow(new Date('2026-12-28T04:30:00Z')), true); // Mon 10:00
    assert.equal(inSendingWindow(new Date('2026-12-28T12:30:00Z')), false); // Mon 18:00
    assert.equal(inSendingWindow(new Date('2026-12-26T06:00:00Z')), false); // Saturday
    assert.equal(
      startOfIstDay(new Date('2026-12-27T19:00:00Z')).toISOString(),
      '2026-12-27T18:30:00.000Z'
    );
  });

  it('spreads the daily limit over the day and never exceeds it', () => {
    assert.equal(allowance(30, 0, 0), 4);
    assert.equal(allowance(30, 10, 4), 0);
    assert.equal(allowance(30, 28, 0), 2);
    assert.equal(allowance(30, 40, 0), 0);
  });

  it('refuses incomplete text and unknown variables', () => {
    assert.deepEqual(automationProblems(ok), []);
    assert.equal(
      automationProblems({ from_name: '', postal_address: ' ', subject: '', body: '' }).length,
      4
    );
    assert.match(automationProblems({ ...ok, body: 'Hi {{nick name}}' })[0]!, /nick name/);
  });

  it('always adds sender identity and an unsubscribe link, also inside full HTML pages', () => {
    const plain = buildLeadBody(ok);
    assert.match(plain, /Hello \{\{first_name\}\}<br\/>Bye/);
    assert.match(plain, /MaMo &lt;x&gt;<br\/>1 Road,, Pune/);
    assert.match(plain, /href="\{\{unsubscribe_url\}\}"/);
    const page = buildLeadBody({ ...ok, body: '<html><body><p>x</p></body></html>' });
    assert.ok(page.indexOf('unsubscribe_url') < page.indexOf('</body>'));
  });

  it('does not count the unsubscribe link as a click', () => {
    const url = 'https://b.in/api/v1/tracking/unsubscribe/c/r';
    const html = renderEmailHtml(
      `<a href="${url}">u</a><a href="https://a.in">a</a>`,
      'https://b.in/click',
      'https://b.in/o.gif'
    );
    assert.ok(html.includes(`href="${url}"`));
    assert.ok(html.includes('https://b.in/click?url='));
  });

  it('accepts only the exact, long enough secret', () => {
    const s = 'a'.repeat(32);
    assert.equal(secretMatches(s, s), true);
    assert.equal(secretMatches('b'.repeat(32), s), false);
    assert.equal(secretMatches('', ''), false);
    assert.equal(secretMatches('short', 'short'), false);
  });
});
