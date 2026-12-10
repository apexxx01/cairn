import { describe, expect, it } from 'vitest';
import { preferredSpaceId } from '../src/ui/copy';

const spaces = [
  { id: '1', key: 'EO', name: 'Employee Onboarding' },
  { id: '2', key: 'RB', name: 'Reading Buddies' },
  { id: '3', key: 'OPS', name: 'Operations' },
];

describe('preferredSpaceId', () => {
  it('picks the space that shares a word with the program', () => {
    expect(preferredSpaceId(spaces, ['Reading Buddies literacy program', 'RBC6'])).toBe('2');
  });
  it('skips template-looking spaces when nothing matches', () => {
    expect(preferredSpaceId(spaces, ['Unrelated', 'XYZ'])).toBe('2');
  });
  it('falls back to the first space and handles none', () => {
    expect(preferredSpaceId([spaces[0]!], [])).toBe('1');
    expect(preferredSpaceId([], ['x'])).toBeNull();
  });
});

import { unitFor } from '../src/ui/copy';
describe('unitFor', () => {
  it('uses the singular for exactly one, the plural otherwise', () => {
    expect(unitFor(1, 'volunteers')).toBe('volunteer');
    expect(unitFor(1, 'children')).toBe('child');
    expect(unitFor(1, 'book drops')).toBe('book drop');
    expect(unitFor(1, '%')).toBe('%');
    expect(unitFor(2, 'volunteers')).toBe('volunteers');
    expect(unitFor(0, 'children')).toBe('children');
    expect(unitFor(1, null)).toBe('');
  });
});
