import { describe, expect, it } from 'vitest';
import { CAREER_REDRAW_SECONDS, redrawWhileTimeMoves } from './common';

describe('career scenes redraw while time moves', () => {
  it('redraws about twice a second while game time passes, and not while it stands still', () => {
    let draws = 0;
    const r = redrawWhileTimeMoves(() => draws++);
    const step = CAREER_REDRAW_SECONDS / 2;
    r.frame(step, 0);
    r.frame(step, 0); // first look: nothing to compare with yet
    expect(draws).toBe(0);
    r.frame(step, 1);
    r.frame(step, 2);
    expect(draws).toBe(1);
    for (let i = 0; i < 10; i++) r.frame(step, 2); // paused
    expect(draws).toBe(1);
    r.frame(step, 3);
    expect(draws).toBe(2);
  });
});
