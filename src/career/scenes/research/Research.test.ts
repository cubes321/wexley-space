import { describe, expect, it } from 'vitest';
import { MIN_TREE_SCALE, treeScale } from './Research';

describe('the research tree fits its panel', () => {
  it('shrinks to fit down to a floor, never grows, and ignores a panel not yet measured', () => {
    expect(treeScale(2000, 1000)).toBe(1);
    expect(treeScale(800, 1000)).toBeCloseTo(0.8);
    expect(treeScale(300, 1000)).toBe(MIN_TREE_SCALE);
    expect(treeScale(0, 1000)).toBe(1);
  });
});
