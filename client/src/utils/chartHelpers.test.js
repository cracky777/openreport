import { describe, test, expect } from 'vitest';
import { alignDualAxes, calcBottomMargin, categoryLabelRoom, axisUnitOf } from './chartHelpers';

describe('alignDualAxes', () => {
  test('both axes get the same number of round steps', () => {
    const { left, right } = alignDualAxes({ leftMax: 1320, rightMax: 87 });
    expect(left).toEqual({ max: 1500, interval: 300 });
    expect(right).toEqual({ max: 100, interval: 20 });
    expect(left.max / left.interval).toBe(right.max / right.interval);
  });

  test('a pinned left interval sets the step count for the right axis', () => {
    const { left, right } = alignDualAxes({ leftMax: 1320, rightMax: 87, leftInterval: 200 });
    expect(left).toEqual({ max: 1400, interval: 200 });
    expect(right.max / right.interval).toBe(7);
  });

  test('two pinned intervals keep both and stretch the shorter side', () => {
    const { left, right } = alignDualAxes({ leftMax: 1320, rightMax: 87, leftInterval: 200, rightInterval: 25 });
    expect(left).toEqual({ max: 1400, interval: 200 });
    expect(right).toEqual({ max: 175, interval: 25 });
  });

  test('a side without data leaves both on the chart defaults', () => {
    const { left, right } = alignDualAxes({ leftMax: 1320, rightMax: undefined });
    expect(left).toEqual({ max: undefined, interval: undefined });
    expect(right).toEqual({ max: undefined, interval: undefined });
  });
});

describe('calcBottomMargin', () => {
  test('a negative tilt takes the same room as a positive one', () => {
    const labels = ['January 2026', 'February 2026'];
    expect(calcBottomMargin(-45, labels)).toBe(calcBottomMargin(45, labels));
  });
});

describe('calcBottomMargin follows the tilt', () => {
  const labels = ['January 2026', 'February 2026'];
  test('a flat axis keeps the default margin', () => {
    expect(calcBottomMargin(0, labels)).toBe(35);
  });
  test('the steeper the tilt and the bigger the font, the more room below', () => {
    expect(calcBottomMargin(45, labels)).toBeGreaterThan(calcBottomMargin(30, labels));
    expect(calcBottomMargin(90, labels)).toBeGreaterThan(calcBottomMargin(45, labels));
    expect(calcBottomMargin(90, labels, 35, 16)).toBeGreaterThan(calcBottomMargin(90, labels, 35, 11));
  });
  test('a very long label at 90 degrees cannot swallow the plot', () => {
    expect(calcBottomMargin(90, ['x'.repeat(200)], 35, 14)).toBe(180);
  });
});

describe('categoryLabelRoom', () => {
  const long = ['06 Other purchases & external charges', '07 Taxes, duties and similar payments'];
  test('cut short by default: a tilted label is bounded and the margin follows the cut', () => {
    const { axisLabel, margin } = categoryLabelRoom({ labels: long, rotate: 45, chartWidth: 400 });
    expect(axisLabel.overflow).toBe('truncate');
    expect(axisLabel.width).toBeLessThan(140);
    expect(margin).toBeLessThan(calcBottomMargin(45, long));
  });
  test('full text: nothing is cut and the margin holds the whole label', () => {
    const { axisLabel, margin } = categoryLabelRoom({ labels: long, rotate: 45, chartWidth: 400, overflow: 'full' });
    expect(axisLabel).toEqual({});
    expect(margin).toBe(calcBottomMargin(45, long));
  });
  test('beside a horizontal bar, the labels keep about a third of the width', () => {
    const cut = categoryLabelRoom({ labels: long, horizontal: true, chartWidth: 400 });
    expect(cut.axisLabel.width).toBe(120);
    expect(cut.margin).toBe(136);
    const full = categoryLabelRoom({ labels: long, horizontal: true, chartWidth: 400, overflow: 'full' });
    expect(full.axisLabel).toEqual({});
    expect(full.margin).toBeGreaterThan(cut.margin);
  });
  test('short labels beside a horizontal bar take only the room they need', () => {
    expect(categoryLabelRoom({ labels: ['A', 'B'], horizontal: true, chartWidth: 400 }).margin).toBeLessThan(40);
  });
});

describe('axisUnitOf', () => {
  test('the unit every measure on the axis shares, none when they differ or have none', () => {
    expect(axisUnitOf({ A: { suffix: ' %' }, B: { suffix: ' %', decimals: 1 } })).toEqual({ prefix: '', suffix: ' %' });
    expect(axisUnitOf({ A: { suffix: ' %' }, B: { prefix: '€' } })).toBeNull();
    expect(axisUnitOf({ A: { decimals: 0 } })).toBeNull();
    expect(axisUnitOf({})).toBeNull();
  });
});

describe('categoryLabelRoom, flat labels', () => {
  test('labels that all fit are all shown, whatever width the chart was first drawn at', () => {
    const { axisLabel } = categoryLabelRoom({ labels: ['France', 'Germany', 'Italy', 'Spain'], chartWidth: 340 });
    expect(axisLabel.interval).toBe(0);
    expect(axisLabel.width).toBeLessThanOrEqual(340 * 0.85 / 4);
  });
  test('labels that cannot all fit are left to the chart to thin out', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Category ${i}`);
    expect(categoryLabelRoom({ labels: many, chartWidth: 340 }).axisLabel.interval).toBeUndefined();
  });
});
