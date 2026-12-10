import { describe, expect, it } from 'vitest';
import { preferredSpaceId } from '../src/ui/copy';

const spaces = [
  { id: '1', key: 'EO', name: 'Employee Onboarding' },
  { id: '2', key: 'RB', name: 'Reading Buddies' },
  { id: '3', key: 'OPS', name: 'Operations' },
];

describe('preferredSpaceId', () => {
  it('picks the space that shares a word with the programme', () => {
    expect(preferredSpaceId(spaces, ['Reading Buddies literacy programme', 'RBC6'])).toBe('2');
  });
  it('skips template-looking spaces when nothing matches', () => {
    expect(preferredSpaceId(spaces, ['Unrelated', 'XYZ'])).toBe('2');
  });
  it('falls back to the first space and handles none', () => {
    expect(preferredSpaceId([spaces[0]!], [])).toBe('1');
    expect(preferredSpaceId([], ['x'])).toBeNull();
  });
});
