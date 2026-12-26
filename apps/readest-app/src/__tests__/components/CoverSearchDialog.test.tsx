// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CoverSearchDialog from '@/components/metadata/CoverSearchDialog';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

const { saveSettings, appService, openExternalUrl } = vi.hoisted(() => ({
  saveSettings: vi.fn(),
  appService: { appPlatform: 'tauri' },
  openExternalUrl: vi.fn(),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (text: string, options?: { name: string }) =>
    text.replace('{{name}}', options?.name ?? ''),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService }),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/services/environment', () => ({}));
vi.mock('@/utils/settingsSync', () => ({ broadcastGlobalSettings: vi.fn() }));
vi.mock('@/utils/open', () => ({ openExternalUrl }));

beforeEach(() => {
  vi.clearAllMocks();
  appService.appPlatform = 'tauri';
  saveSettings.mockResolvedValue(undefined);
  useSettingsStore.setState({ settings: {} as SystemSettings, saveSettings });
});
afterEach(cleanup);

const show = () =>
  render(<CoverSearchDialog title='雪 & Sea' author='An Author' onClose={vi.fn()} />);

const launch = async (name: string, calls: number) => {
  const button = screen.getByRole('button', { name }) as HTMLButtonElement;
  fireEvent.click(button);
  await waitFor(() => expect(openExternalUrl).toHaveBeenCalledTimes(calls));
  await waitFor(() => expect(button.disabled).toBe(false));
};

describe('cover search dialog', () => {
  it('launches each built-in image engine with the book title and author', async () => {
    show();
    expect(screen.queryByRole('textbox', { name: 'Search' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    for (const name of ['Google', 'Bing', 'DuckDuckGo', 'Add Search Engine']) {
      expect(screen.getByRole('button', { name }).querySelector('svg')).toBeTruthy();
    }
    await launch('Google', 1);
    expect(new URL(openExternalUrl.mock.calls[0]![0]).searchParams.get('q')).toBe(
      '雪 & Sea An Author',
    );
    await launch('Bing', 2);
    expect(new URL(openExternalUrl.mock.calls[1]![0]).hostname).toBe('www.bing.com');
    await launch('DuckDuckGo', 3);
    const duckduckgo = new URL(openExternalUrl.mock.calls[2]![0]);
    expect(duckduckgo.hostname).toBe('duckduckgo.com');
    expect(duckduckgo.searchParams.get('q')).toBe('雪 & Sea An Author');
    expect(duckduckgo.searchParams.get('ia')).toBe('images');
  });

  it('offers search engines without a pasted image URL action', () => {
    show();
    expect(screen.queryByRole('textbox', { name: 'Image URL' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use Image' })).toBeNull();
  });

  it('persists a custom engine, uses it, and removes it', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Add Search Engine' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'My Images' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'URL Template' }), {
      target: { value: 'https://example.com/images?q=%WORD%' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalled());
    expect(useSettingsStore.getState().settings.coverSearchEngines?.[0]?.name).toBe('My Images');
    await launch('My Images', 1);
    expect(new URL(openExternalUrl.mock.calls[0]![0]).hostname).toBe('example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Remove My Images' }));
    await waitFor(() =>
      expect(useSettingsStore.getState().settings.coverSearchEngines).toEqual([]),
    );
  });

  it('opens web searches externally without invoking a native browser', () => {
    appService.appPlatform = 'web';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Bing' }));
    expect(openExternalUrl).toHaveBeenCalledOnce();
  });

  it('rejects templates without a query placeholder before saving', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Add Search Engine' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Images' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'URL Template' }), {
      target: { value: 'https://example.com/' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('%WORD%');
    expect(saveSettings).not.toHaveBeenCalled();
  });
});
