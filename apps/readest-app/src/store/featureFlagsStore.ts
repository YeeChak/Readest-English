import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface FeatureFlags {
  flags: Record<string, boolean>;
  setFlag: (id: string, enabled: boolean) => void;
}

// Module choices are local to this device, independent of synced service credentials.
export const useFeatureFlagsStore = create<FeatureFlags>()(
  persist(
    (set) => ({
      flags: {},
      setFlag: (id, enabled) => set(({ flags }) => ({ flags: { ...flags, [id]: enabled } })),
    }),
    { name: 'readest.optional-modules', partialize: ({ flags }) => ({ flags }) },
  ),
);
