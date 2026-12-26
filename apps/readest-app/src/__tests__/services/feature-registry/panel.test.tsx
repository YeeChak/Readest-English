import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ModulesPanel from '@/components/settings/ModulesPanel';
import { getRegisteredModules, isFeatureEnabled } from '@/services/features/registry';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => String }));
it('makes each built-in switch available and saves the choice locally', () => {
  const { unmount } = render(<ModulesPanel />);
  expect(screen.getByText('Optional Modules')).toBeTruthy();
  for (const module of getRegisteredModules()) {
    const label = screen.getByText(module.title);
    const input = label.closest('label')?.querySelector('input');
    expect(input?.checked).toBe(false);
    fireEvent.click(input!);
    expect(isFeatureEnabled(module.id)).toBe(true);
    expect(
      JSON.parse(localStorage.getItem('readest.optional-modules')!).state.flags[module.id],
    ).toBe(true);
    fireEvent.click(input!);
    expect(isFeatureEnabled(module.id)).toBe(false);
  }
  unmount();
});
