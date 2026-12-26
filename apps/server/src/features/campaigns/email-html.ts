/** True when the body is a complete HTML page (e.g. an uploaded .html file) rather than a fragment. */
function isFullDocument(html: string): boolean {
  return /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(html);
}

/**
 * Turn a campaign body (merge variables already replaced) into the final email HTML:
 * rewrites links for click tracking and adds the open-tracking pixel.
 * Complete HTML documents keep their own layout; anything else gets a minimal plain wrapper.
 */
export function renderEmailHtml(body: string, clickUrl: string, openUrl: string): string {
  let content = body;
  if (!/<[a-z][\s\S]*>/i.test(content)) {
    content = `<p>${content.replace(/\n/g, '<br/>')}</p>`;
  }

  // Keep every other attribute on the link (style, class...) and decode &amp; so the redirect target stays valid
  content = content.replace(
    /(<a\s+(?:[^>]*?\s+)?href=)(["'])(https?:\/\/[^"']+)\2/gi,
    (match, prefix: string, quote: string, url: string) =>
      // An opt-out is not a click
      url.includes('/tracking/unsubscribe/')
        ? match
        : `${prefix}${quote}${clickUrl}?url=${encodeURIComponent(url.replace(/&amp;/gi, '&'))}${quote}`
  );

  const openPixelTag = `<img src="${openUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;" />`;

  if (isFullDocument(content)) {
    const bodyEnd = content.toLowerCase().lastIndexOf('</body>');
    return bodyEnd === -1
      ? content + openPixelTag
      : content.slice(0, bodyEnd) + openPixelTag + content.slice(bodyEnd);
  }

  // Deliberately plain: no background, card or fixed width, so it reads like a normally typed email
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    p, ul, ol { margin-top: 0; margin-bottom: 14px; }
    img { max-width: 100%; height: auto; }
  </style>
</head>
<body>
  <div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.5; color: #222222; text-align: left;">
    ${content}
  </div>
  ${openPixelTag}
</body>
</html>`;
}
