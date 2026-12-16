import { describe, it, expect } from 'vitest';
import { canStartPan, resist, panOutcome } from './dragPan';

// A stand-in element: what it sits in, and its cursor.
const el = (inside = [], cursor = 'auto') => ({
  closest: (sel) => (inside.some((s) => sel.split(',').includes(s)) ? {} : null),
  cursor,
});
const style = (e) => ({ cursor: e.cursor });

describe('canStartPan', () => {
  it('starts on the bare background', () => {
    expect(canStartPan(el([], 'auto'), style)).toBe(true);
    expect(canStartPan(el([], 'default'), style)).toBe(true);
  });
  it('leaves cards, controls, text fields and anything clickable alone', () => {
    expect(canStartPan(el(['[data-join-anchor]']), style)).toBe(false);
    expect(canStartPan(el(['button']), style)).toBe(false);
    expect(canStartPan(el(['input']), style)).toBe(false);
    expect(canStartPan(el(['[role="dialog"]']), style)).toBe(false);
    expect(canStartPan(el([], 'pointer'), style)).toBe(false);
    expect(canStartPan(el([], 'text'), style)).toBe(false);
    expect(canStartPan(null, style)).toBe(false);
  });
});

describe('resist', () => {
  it('follows freely between stages and grudgingly past the ends', () => {
    expect(resist(-100, { atStart: false, atEnd: false })).toBe(-100);
    expect(resist(100, { atStart: true, atEnd: false })).toBe(40);
    expect(resist(-100, { atStart: false, atEnd: true })).toBe(-40);
  });
});

describe('panOutcome', () => {
  it('moves one stage when pulled far enough or flicked, and not past the ends', () => {
    expect(panOutcome(-200, 0, 1000, 1, 3)).toBe(1);
    expect(panOutcome(200, 0, 1000, 1, 3)).toBe(-1);
    expect(panOutcome(-60, 0, 1000, 1, 3)).toBe(0);
    expect(panOutcome(-60, -1, 1000, 1, 3)).toBe(1);
    expect(panOutcome(200, 0, 1000, 0, 3)).toBe(0);
    expect(panOutcome(-200, 0, 1000, 2, 3)).toBe(0);
  });
});
