import { useEffect } from 'react';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';

// This hook allows you to inject custom CSS into the reader UI.
// Note that the book content is rendered in an iframe, so UI CSS won't affect book rendering.
export const useUICSS = (bookKey?: string) => {
  const globalCSS = useSettingsStore((s) => s.settings?.globalViewSettings?.userUIStylesheet);
  const bookCSS = useReaderStore((s) => s.getViewSettings(bookKey || '')?.userUIStylesheet);
  const rawCSS = bookCSS || globalCSS || '';

  useEffect(() => {
    const newStyleEl = document.createElement('style');
    newStyleEl.textContent = rawCSS.replace('foliate-view', `#foliate-view-${bookKey}`);
    document.head.appendChild(newStyleEl);

    return () => {
      newStyleEl.remove();
    };
  }, [rawCSS, bookKey]);
};
