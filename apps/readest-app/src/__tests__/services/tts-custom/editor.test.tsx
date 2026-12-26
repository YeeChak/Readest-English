import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CustomTTSServiceEditor from '@/components/settings/CustomTTSServiceEditor';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => fetchMock }));
vi.mock('@/store/customTTSStore', () => ({ useCustomTTSStore: {} }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => String }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));

const service = {
  id: 's',
  name: 'Voice',
  baseUrl: 'https://proxy.example/v1',
  model: 'm',
  addedAt: 1,
  updatedAt: 1,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it('cancels pending voice discovery when leaving the editor', async () => {
  fetchMock.mockImplementation(
    (_url, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  );
  const { unmount } = render(<CustomTTSServiceEditor service={service} onBack={vi.fn()} />);
  fireEvent.click(screen.getByText('Test'));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  unmount();
  expect(fetchMock.mock.calls[0]![1].signal.aborted).toBe(true);
});

it('releases the preview URL on failed playback', async () => {
  fetchMock.mockResolvedValue(new Response('sample'));
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:preview';
      static override revokeObjectURL = revoke;
    },
  );
  vi.stubGlobal(
    'Audio',
    class {
      play = async () => {
        throw new Error('cannot play');
      };
      pause = vi.fn();
    },
  );
  render(<CustomTTSServiceEditor service={{ ...service, voices: 'a' }} onBack={vi.fn()} />);
  fireEvent.click(screen.getByText('Test'));
  await screen.findByText(/cannot play/);
  expect(revoke).toHaveBeenCalledWith('blob:preview');
});
