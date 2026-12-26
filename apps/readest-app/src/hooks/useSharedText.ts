import { useEffect } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { ingestFile } from '@/services/ingestService';
import { eventDispatcher } from '@/utils/event';
import { createTextBookFile } from '@/utils/txt';
import { useTranslation } from './useTranslation';

interface PendingShareSave {
  text: string;
  title?: string;
  groupId?: string;
  groupName?: string;
}

export function useSharedText() {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  useEffect(() => {
    if (!appService?.isIOSApp) return;

    const importText = async (save: PendingShareSave) => {
      const fallbackTitle = _('Shared Text');
      const file = createTextBookFile(save.text, save.title ?? '', fallbackTitle);
      const { library } = useLibraryStore.getState();
      const { settings } = useSettingsStore.getState();
      const ingested = await ingestFile(
        { file, books: library, groupId: save.groupId, groupName: save.groupName },
        { appService, settings },
      );
      if (!ingested) throw new Error(_('Import produced no book'));
      await useLibraryStore.getState().updateBooks(envConfig, [ingested]);
      eventDispatcher.dispatch('toast', {
        type: 'success',
        message: _('Saved “{{title}}” to your library.', {
          title: ingested.title || fallbackTitle,
        }),
        timeout: 3000,
      });
    };

    const w = window as unknown as {
      __readestGetGroups?: () => {
        groups: { id: string; name: string }[];
        defaultGroupName: string;
      };
      __readestOnShareExtensionPending?: (saves: PendingShareSave[]) => boolean;
      webkit?: {
        messageHandlers?: {
          readestShareBridge?: { postMessage: (msg: { type: string }) => void };
        };
      };
    };

    // The Share Extension is a native UIKit module and can't read the web
    // app's i18next catalogue. We pass it the user-locale-translated
    // string for "Default" (the no-group entry) alongside the groups —
    // saves maintaining a parallel iOS .strings file just for one phrase.
    w.__readestGetGroups = () => {
      try {
        return {
          groups: useLibraryStore.getState().getGroups(),
          defaultGroupName: _('Default'),
        };
      } catch {
        return { groups: [], defaultGroupName: 'Default' };
      }
    };

    w.__readestOnShareExtensionPending = (saves) => {
      if (!Array.isArray(saves)) return false;
      for (const save of saves) {
        if (!save?.text?.trim()) continue;
        void importText(save).catch((err: unknown) => {
          const message = err instanceof Error ? err.message : _('Import produced no book');
          eventDispatcher.dispatch('toast', { type: 'error', message, timeout: 3500 });
        });
      }
      return true;
    };

    // Tell the plugin we're mounted so it can drain any pending saves
    // queued before the hook was alive (cold-start path).
    try {
      w.webkit?.messageHandlers?.readestShareBridge?.postMessage({ type: 'ready' });
    } catch {
      // Non-iOS or handler not registered — no-op.
    }

    return () => {
      delete w.__readestGetGroups;
      delete w.__readestOnShareExtensionPending;
    };
  }, [_, appService, envConfig]);
}
