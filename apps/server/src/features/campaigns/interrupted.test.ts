import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { interruptedAction } from './interrupted.js';

const now = Date.parse('2026-12-26T12:00:00Z');
const minutesAgo = (m: number) => now - m * 60_000;

describe('interruptedAction', () => {
  it('leaves a campaign with recent progress alone', () => {
    assert.equal(interruptedAction(minutesAgo(9), now), 'wait');
  });
  it('resumes after a recent restart', () => {
    assert.equal(interruptedAction(minutesAgo(10), now), 'resume');
    assert.equal(interruptedAction(minutesAgo(360), now), 'resume');
  });
  it('never emails anyone for a campaign that stopped long ago', () => {
    assert.equal(interruptedAction(minutesAgo(361), now), 'close');
    assert.equal(interruptedAction(minutesAgo(3 * 24 * 60), now), 'close');
  });
});
