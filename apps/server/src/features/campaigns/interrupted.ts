/** What to do with a campaign that says 'sending' but is not being sent by this process. */

const QUIET_MS = 10 * 60_000;
const RESUME_WITHIN_MS = 6 * 60 * 60_000;

/**
 * wait   — there was recent progress, another process may still be sending it
 * resume — the server restarted recently: send to the recipients not attempted yet
 * close  — stopped long ago. The owner may have re-sent it since, so nobody is emailed now
 */
export function interruptedAction(
  lastActivityMs: number,
  nowMs: number
): 'wait' | 'resume' | 'close' {
  const quiet = nowMs - lastActivityMs;
  if (quiet < QUIET_MS) return 'wait';
  return quiet <= RESUME_WITHIN_MS ? 'resume' : 'close';
}
