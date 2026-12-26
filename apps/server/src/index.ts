import 'dotenv/config'; // Must be first — loads .env before any other module reads process.env
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';

const SHUTDOWN_TIMEOUT_MS = 30_000; // 30 seconds to finish in-flight requests

async function bootstrap(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `Server listening on port ${env.PORT}`);
  });

  let cronInterval: NodeJS.Timeout | undefined;

  // Hosting may stop an idle app, so the external cron ping is still needed to keep it awake
  if (env.ENABLE_SCHEDULER) {
    const { processScheduledCampaigns } = await import('./features/campaigns/campaigns.service.js');
    logger.info('Scheduler started: checking for due campaigns every 30s');

    let checking = false;
    const tick = async (): Promise<void> => {
      if (checking) return;
      checking = true;
      try {
        await processScheduledCampaigns();
      } catch (err) {
        logger.error({ err }, 'Scheduler: failed to process scheduled campaigns');
      } finally {
        checking = false;
      }
    };
    void tick();
    cronInterval = setInterval(() => void tick(), 30_000);
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutdown signal received');
    if (cronInterval) {
      clearInterval(cronInterval);
    }

    const finish = async (err?: Error): Promise<void> => {
      if (err) {
        logger.error({ err }, 'Error during server close');
        process.exit(1);
      }

      try {
        await disconnectDatabase();
        logger.info('Graceful shutdown complete');
        process.exit(0);
      } catch (shutdownErr) {
        logger.error({ err: shutdownErr }, 'Error during graceful shutdown');
        process.exit(1);
      }
    };
    server.close((err) => void finish(err));
    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason, promise) => {
    logger.fatal(
      {
        reason:
          reason instanceof Error
            ? {
                name: reason.name,
                message: reason.message,
                stack: reason.stack,
              }
            : reason,
        promise: String(promise),
      },
      'Unhandled promise rejection — shutting down'
    );
    void shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (err) => {
    logger.fatal(
      {
        err: {
          name: err.name,
          message: err.message,
          stack: err.stack,
        },
      },
      'Uncaught exception — shutting down'
    );
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
