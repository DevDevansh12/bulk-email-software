import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderEmailHtml } from './email-html.js';

const render = (body: string) =>
  renderEmailHtml(body, 'https://t.co/click', 'https://t.co/open.gif');

describe('renderEmailHtml', () => {
  it('keeps an uploaded document intact and puts the pixel before </body>', () => {
    const out = render(
      '<!DOCTYPE html><html><head><style>p{color:red}</style></head><body bgcolor="#eee"><p>Hi</p></body></html>'
    );
    assert.equal(out.match(/<html/gi)?.length, 1);
    assert.ok(
      out.startsWith(
        '<!DOCTYPE html><html><head><style>p{color:red}</style></head><body bgcolor="#eee"><p>Hi</p><img src="https://t.co/open.gif"'
      )
    );
    assert.ok(out.endsWith('/></body></html>'));
  });

  it('wraps fragments and plain text', () => {
    assert.match(render('<p>Hi</p>'), /<body>[\s\S]*<p>Hi<\/p>/);
    assert.match(render('a\nb'), /<p>a<br\/>b<\/p>/);
  });

  it('tracks links without losing their attributes or query string', () => {
    const out = render(
      '<a class="btn" style="color:#fff" href="https://x.com/?a=1&amp;b=2" target="_blank">Go</a>'
    );
    assert.ok(
      out.includes(
        '<a class="btn" style="color:#fff" href="https://t.co/click?url=https%3A%2F%2Fx.com%2F%3Fa%3D1%26b%3D2" target="_blank">Go</a>'
      )
    );
  });

  it('leaves mailto links alone', () => {
    assert.ok(render('<a href="mailto:a@b.com">Mail</a>').includes('href="mailto:a@b.com"'));
  });
});
