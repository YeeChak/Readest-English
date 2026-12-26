import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PairingConfig } from '@/services/vocabulary/readFrogBridge';
import type { ChunkIndex, ServerState } from '@/services/vocabulary/readFrogSync';
interface SyncSettings {
  transport?: PairingConfig['transport'];
  prefix: string;
  url: string;
  user: string;
  region: string;
  secret: string;
  target?: string;
  index?: ChunkIndex;
  server?: ServerState;
  snapshots?: string[];
  last?: number;
  items?: number;
  count?: number;
  busy: boolean;
  error: string;
}
export const useReadFrogSyncStore = create<SyncSettings>()(
  persist(
    (): SyncSettings => ({
      prefix: 'read-frog/',
      url: '',
      user: '',
      secret: '',
      region: 'auto',
      busy: false,
      error: '',
    }),
    {
      name: 'readest-frog-sync-v1',
      partialize: ({ secret: _secret, busy: _busy, error: _error, ...rest }) => rest,
    },
  ),
);
