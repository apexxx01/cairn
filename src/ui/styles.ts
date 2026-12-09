/** Shared UI Kit surfaces: the same cards the Grant card panel uses. */
import { xcss } from '@forge/react';

export const card = xcss({
  padding: 'space.200',
  borderRadius: 'radius.medium',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border',
  backgroundColor: 'elevation.surface',
});
export const softCard = xcss({
  padding: 'space.150',
  borderRadius: 'radius.medium',
  backgroundColor: 'color.background.neutral',
});
export const accentCard = xcss({
  padding: 'space.200',
  borderRadius: 'radius.medium',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border.success',
  backgroundColor: 'color.background.success',
});
