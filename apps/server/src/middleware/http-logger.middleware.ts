import type { IncomingMessage, ServerResponse } from 'http';

import pinoHttpModule, { type HttpLogger, type Options } from 'pino-http';

import { logger } from '../lib/logger.js';
import { redactQuery, redactUrl } from '../lib/redact-url.js';

// pino-http is CommonJS: depending on the loader the default export may arrive wrapped in { default }
type PinoHttpFactory = (opts: Options) => HttpLogger;
const pinoHttpExport = pinoHttpModule as unknown as PinoHttpFactory | { default: PinoHttpFactory };
const pinoHttp: PinoHttpFactory =
  typeof pinoHttpExport === 'function' ? pinoHttpExport : pinoHttpExport.default;

export const httpLogger = pinoHttp({
  logger,
  genReqId: (req) => req.id ?? Math.random().toString(36).slice(2),
  customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customSuccessMessage: (req: IncomingMessage, res: ServerResponse) =>
    `${req.method} ${redactUrl(req.url)} ${res.statusCode}`,
  serializers: {
    // Keep secrets that arrive in query strings (e.g. Meta's hub.verify_token) out of logs
    req: (req: { url?: string | undefined; query?: unknown }) => {
      req.url = redactUrl(req.url);
      if (req.query) req.query = redactQuery(req.query);
      return req;
    },
  },
  customErrorMessage: (_req: IncomingMessage, res: ServerResponse, err: Error) =>
    `Request failed: ${err.message} (${res.statusCode})`,
  autoLogging: {
    ignore: (req: IncomingMessage) => req.url === '/health' || req.url === '/favicon.ico',
  },
  redact: ['req.headers.authorization', 'req.headers.cookie'],
});
