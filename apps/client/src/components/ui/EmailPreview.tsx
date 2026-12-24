const PLAIN_STYLE =
  '<style>body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222}p,ul,ol{margin-top:0;margin-bottom:14px}img{max-width:100%;height:auto}</style>';

/** True for complete HTML pages, which the visual editor cannot represent without breaking them. */
export function isFullHtmlDocument(html: string): boolean {
  return /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(html);
}

/** Renders email HTML in a sandboxed frame so its styles and scripts cannot affect the app. */
export function EmailPreview({ html, className = '' }: { html: string; className?: string }) {
  return (
    <iframe
      title="Email preview"
      sandbox=""
      srcDoc={isFullHtmlDocument(html) ? html : PLAIN_STYLE + html}
      className={`w-full border-0 bg-white ${className}`}
    />
  );
}
