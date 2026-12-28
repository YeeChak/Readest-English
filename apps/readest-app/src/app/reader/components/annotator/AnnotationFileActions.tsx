import { memo, useEffect, useState } from 'react';
import type { BooknoteGroup, NoteExportFormat } from '@/types/book';
import { makeSafeFilename } from '@/utils/misc';
import { removeBookNoteOverlays } from '../../utils/annotatorUtil';
import * as CFI from 'foliate-js/epubcfi.js';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useReaderStore } from '@/store/readerStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { findTocItemBS } from '@/services/nav';
import { writeTextToClipboard } from '@/utils/clipboard';
import ExportMarkdownDialog from './ExportMarkdownDialog';
import ImportAnnotationsDialog from './ImportAnnotationsDialog';
import Alert from '@/components/Alert';
import ModalPortal from '@/components/ModalPortal';
import { SelectedFile, useFileSelector } from '@/hooks/useFileSelector';
import { parseMrexpt } from '@/utils/mrexpt';
import { nextBooknoteStamp } from '@/utils/booknoteStamp';
import {
  convertMrexptEntriesToBookNotes,
  mergeImportedBookNotes,
} from '@/services/annotation/providers/mrexpt';
import {
  convertAnnotationExportToBookNotes,
  parseAnnotationExport,
} from '@/services/annotation/providers/readest';

// File dialogs outlive the book menu and do not participate in selection or page gestures.
const AnnotationFileActions = memo(function AnnotationFileActions({
  bookKey,
}: {
  bookKey: string;
}) {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings } = useSettingsStore();
  const { clearBooknotesNav } = useSidebarStore();
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const updateBooknotes = useBookDataStore((s) => s.updateBooknotes);
  const getViewsById = useReaderStore((s) => s.getViewsById);
  const { selectFiles } = useFileSelector(appService, _);
  const bookData = getBookData(bookKey)!;
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importingAnnotations, setImportingAnnotations] = useState(false);
  // "Clear Annotations" confirm dialog. Hosted here (and not in BookMenu)
  // because the menu unmounts the moment the user picks the entry, which
  // would otherwise tear down the dialog state immediately.
  const [clearAnnotationsCount, setClearAnnotationsCount] = useState(0);
  const [exportData, setExportData] = useState<{
    booknoteGroups: { [href: string]: BooknoteGroup };
  } | null>(null);

  const handleImportAnnotations = (event: CustomEvent) => {
    const { bookKey: importBookKey } = event.detail;
    if (bookKey !== importBookKey) return;
    setShowImportDialog(true);
  };

  /** Read the picked file as text on both Web (File) and Tauri (path). */
  const readSelectedFileText = async (selectedFile: SelectedFile): Promise<string> => {
    try {
      if (selectedFile.file) return await selectedFile.file.text();
      if (selectedFile.path) {
        return (await appService?.readFile(selectedFile.path, 'None', 'text')) as string;
      }
    } catch (e) {
      console.warn('Failed to read the selected annotations file:', e);
    }
    return '';
  };

  const importFromMoonReader = async () => {
    setShowImportDialog(false);

    const { bookDoc } = bookData;
    if (!bookDoc) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('Book is not ready yet, please try again.'),
        timeout: 2000,
      });
      return;
    }

    // Pick the .mrexpt file.
    const result = await selectFiles({
      type: 'generic',
      accept: '.mrexpt,text/plain',
      extensions: ['mrexpt', 'txt'],
      multiple: false,
      dialogTitle: _('Select Moon+ Reader Export File'),
    });
    if (result.error || result.files.length === 0) return;

    const content = await readSelectedFileText(result.files[0]!);
    if (!content) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('Failed to read the selected file.'),
        timeout: 2000,
      });
      return;
    }

    const entries = parseMrexpt(content);
    if (entries.length === 0) {
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('No annotations found in the file.'),
        timeout: 2000,
      });
      return;
    }

    setImportingAnnotations(true);
    try {
      let conversion;
      try {
        conversion = await convertMrexptEntriesToBookNotes(entries, bookDoc, {
          highlightStyle: settings.globalReadSettings.highlightStyle,
          highlightColor:
            settings.globalReadSettings.highlightStyles[settings.globalReadSettings.highlightStyle],
        });
      } catch (e) {
        console.warn('Failed to convert mrexpt entries:', e);
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('Failed to import annotations.'),
          timeout: 3000,
        });
        return;
      }

      if (conversion.notes.length === 0) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('No annotations could be located in this book.'),
          timeout: 2500,
        });
        return;
      }

      // Merge into the current book config, deduplicating by note id and
      // preferring the latest updatedAt for any conflicting entries.
      const config = getConfig(bookKey)!;
      const { merged, applied, added, updated } = mergeImportedBookNotes(
        config.booknotes ?? [],
        conversion.notes,
      );
      const updatedConfig = updateBooknotes(bookKey, merged);
      if (updatedConfig) {
        saveConfig(envConfig, bookKey, updatedConfig, settings);
      }

      // Apply imported (or resurrected) annotations to all live views so
      // they appear immediately. We only re-draw the notes that actually
      // changed in this round, otherwise duplicate addAnnotation calls
      // can confuse the overlay layer.
      const views = getViewsById(bookKey.split('-')[0]!);
      for (const note of applied) {
        try {
          views.forEach((v) => v?.addAnnotation(note));
        } catch (err) {
          console.warn('Failed to add imported annotation', { note, err });
        }
      }

      // A single result toast: the count if anything changed, otherwise a
      // plain "nothing new" hint for a repeated import of the same file.
      const imported = added + updated;
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message:
          imported > 0
            ? _('Imported {{count}} annotations', { count: imported })
            : _('No new annotations to import'),
        timeout: 2500,
      });
    } finally {
      setImportingAnnotations(false);
    }
  };

  /** Read the picked file as bytes on both Web (File) and Tauri (path). */
  const readSelectedFileBytes = async (selectedFile: SelectedFile): Promise<ArrayBuffer | null> => {
    try {
      if (selectedFile.file) return await selectedFile.file.arrayBuffer();
      if (selectedFile.path) {
        return (await appService?.readFile(selectedFile.path, 'None', 'binary')) as ArrayBuffer;
      }
    } catch (e) {
      console.warn('Failed to read the selected backup file:', e);
    }
    return null;
  };

  const importFromReadEra = async () => {
    setShowImportDialog(false);

    const { bookDoc, book, file } = bookData;
    if (!bookDoc || !book) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('Book is not ready yet, please try again.'),
        timeout: 2000,
      });
      return;
    }

    const result = await selectFiles({
      type: 'generic',
      accept: '.bak',
      extensions: ['bak'],
      multiple: false,
      dialogTitle: _('Select ReadEra Backup File'),
    });
    if (result.error || result.files.length === 0) return;

    setImportingAnnotations(true);
    try {
      const data = await readSelectedFileBytes(result.files[0]!);
      if (!data) {
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('Failed to read the selected file.'),
          timeout: 2000,
        });
        return;
      }

      const {
        extractReadEraLibrary,
        findReadEraDocByFileMd5,
        findReadEraDocForBook,
        getReadEraFileMd5,
        parseReadEraBackup,
      } = await import('@/utils/readera');
      const { convertReadEraDocToBookNotes } = await import(
        '@/services/annotation/providers/readera'
      );
      const library = await extractReadEraLibrary(data);
      const docs = library ? parseReadEraBackup(library) : null;
      if (!docs) {
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('This is not a ReadEra backup file.'),
          timeout: 3000,
        });
        return;
      }

      // The backup carries no book files, so the entry for this book is found
      // by title/author. When that decides nothing - a renamed file, a title
      // too short to match on - fall back to the md5 of the whole file, which
      // is what ReadEra keys its documents by.
      let readEraDoc = findReadEraDocForBook(docs, book);
      if (!readEraDoc && file) {
        readEraDoc = findReadEraDocByFileMd5(docs, await getReadEraFileMd5(book.hash, file));
      }
      if (!readEraDoc) {
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('This book was not found in the ReadEra backup.'),
          timeout: 3000,
        });
        return;
      }
      let conversion;
      try {
        conversion = await convertReadEraDocToBookNotes(readEraDoc, bookDoc);
      } catch (e) {
        console.warn('Failed to convert ReadEra annotations:', e);
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('Failed to import annotations.'),
          timeout: 3000,
        });
        return;
      }

      // A ReadEra document may carry nothing but a reading position, which is
      // still worth importing.
      if (conversion.notes.length === 0 && !conversion.location) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('No annotations found in the file.'),
          timeout: 2000,
        });
        return;
      }

      const config = getConfig(bookKey)!;
      const { merged, applied, added, updated } = mergeImportedBookNotes(
        config.booknotes ?? [],
        conversion.notes,
      );
      let updatedConfig = updateBooknotes(bookKey, merged);
      // Same rule as the Readest importer: only adopt ReadEra's reading
      // position when this book has none of its own, so importing into a book
      // you are midway through never moves you.
      if (updatedConfig && conversion.location && !config.location) {
        const position = { location: conversion.location };
        setConfig(bookKey, position);
        updatedConfig = { ...updatedConfig, ...position };
      }
      if (updatedConfig) {
        saveConfig(envConfig, bookKey, updatedConfig, settings);
      }

      const views = getViewsById(bookKey.split('-')[0]!);
      for (const note of applied) {
        try {
          views.forEach((v) => v?.addAnnotation(note));
        } catch (err) {
          console.warn('Failed to add imported annotation', { note, err });
        }
      }

      const imported = added + updated;
      const parts: string[] = [
        imported > 0
          ? _('Imported {{count}} annotations', { count: imported })
          : _('No new annotations to import'),
      ];
      if (conversion.unmatched > 0) {
        parts.push(_('{{count}} not found in this book', { count: conversion.unmatched }));
      }
      eventDispatcher.dispatch('toast', {
        type: conversion.unmatched > 0 ? 'warning' : 'info',
        message: parts.join(' · '),
        timeout: 3500,
      });
    } finally {
      setImportingAnnotations(false);
    }
  };

  const importFromReadest = async () => {
    setShowImportDialog(false);

    const { bookDoc, book } = bookData;
    if (!bookDoc || !book) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('Book is not ready yet, please try again.'),
        timeout: 2000,
      });
      return;
    }

    const result = await selectFiles({
      type: 'generic',
      accept: '.json,application/json',
      extensions: ['json'],
      multiple: false,
      dialogTitle: _('Select Readest Annotations File'),
    });
    if (result.error || result.files.length === 0) return;

    const content = await readSelectedFileText(result.files[0]!);
    if (!content) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('Failed to read the selected file.'),
        timeout: 2000,
      });
      return;
    }

    const payload = parseAnnotationExport(content);
    if (!payload) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        message: _('This is not a Readest annotations file.'),
        timeout: 3000,
      });
      return;
    }
    if (payload.annotations.length === 0) {
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('No annotations found in the file.'),
        timeout: 2000,
      });
      return;
    }

    setImportingAnnotations(true);
    try {
      let conversion;
      try {
        conversion = await convertAnnotationExportToBookNotes(payload, bookDoc);
      } catch (e) {
        console.warn('Failed to convert Readest annotations:', e);
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          message: _('Failed to import annotations.'),
          timeout: 3000,
        });
        return;
      }

      const config = getConfig(bookKey)!;
      const { merged, applied, added, updated } = mergeImportedBookNotes(
        config.booknotes ?? [],
        conversion.notes,
      );
      let updatedConfig = updateBooknotes(bookKey, merged);
      // Only adopt the exported reading position when this book has none of
      // its own, so importing into a book you are midway through never moves
      // you. A freshly re-downloaded copy does pick its position back up.
      if (updatedConfig && payload.location && !config.location) {
        const position = {
          location: payload.location,
          ...(payload.progress ? { progress: payload.progress } : {}),
        };
        setConfig(bookKey, position);
        updatedConfig = { ...updatedConfig, ...position };
      }
      if (updatedConfig) {
        saveConfig(envConfig, bookKey, updatedConfig, settings);
      }

      const views = getViewsById(bookKey.split('-')[0]!);
      for (const note of applied) {
        try {
          views.forEach((v) => v?.addAnnotation(note));
        } catch (err) {
          console.warn('Failed to add imported annotation', { note, err });
        }
      }

      const imported = added + updated;
      const parts: string[] = [
        imported > 0
          ? _('Imported {{count}} annotations', { count: imported })
          : _('No new annotations to import'),
      ];
      if (conversion.reanchored > 0) {
        parts.push(_('{{count}} relocated', { count: conversion.reanchored }));
      }
      if (conversion.unmatched > 0) {
        parts.push(_('{{count}} not found in this book', { count: conversion.unmatched }));
      }
      eventDispatcher.dispatch('toast', {
        type: conversion.unmatched > 0 ? 'warning' : 'info',
        message: parts.join(' · '),
        timeout: 3500,
      });
    } finally {
      setImportingAnnotations(false);
    }
  };

  const handleExportMarkdown = async (event: CustomEvent) => {
    const { bookKey: exportBookKey } = event.detail;
    if (bookKey !== exportBookKey) return;

    const { bookDoc, book } = bookData;
    if (!bookDoc || !book) return;

    const config = getConfig(bookKey)!;
    const { booknotes: allNotes = [] } = config;
    const booknotes = allNotes.filter(
      (note) => note.type !== 'notebook' && note.type !== 'form' && !note.deletedAt,
    );
    if (booknotes.length === 0) {
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('No annotations to export'),
        className: 'whitespace-nowrap',
        timeout: 2000,
      });
      return;
    }

    // Organize booknotes into groups by chapter
    const booknoteGroups: { [href: string]: BooknoteGroup } = {};
    for (const booknote of booknotes) {
      const tocItem = findTocItemBS(bookDoc.toc ?? [], booknote.cfi);
      const href = tocItem?.href || '';
      const label = tocItem?.label || '';
      const id = tocItem?.id || 0;
      if (!booknoteGroups[href]) {
        booknoteGroups[href] = { id, href, label, booknotes: [] };
      }
      booknoteGroups[href].booknotes.push(booknote);
    }

    Object.values(booknoteGroups).forEach((group) => {
      group.booknotes.sort((a, b) => {
        return CFI.compare(a.cfi, b.cfi);
      });
    });

    setExportData({ booknoteGroups });
  };

  const handleConfirmExport = async (
    content: string,
    format: NoteExportFormat,
    {
      share,
      sharePosition,
    }: {
      share: boolean;
      sharePosition?: { x: number; y: number; preferredEdge?: 'top' | 'bottom' | 'left' | 'right' };
    },
  ) => {
    const { book } = bookData;
    if (!book) return;

    // The JSON file is meant to be re-imported, not pasted somewhere, so it
    // doesn't hijack the clipboard the way the prose formats do.
    if (format !== 'json') {
      setTimeout(() => {
        // Delay to ensure it won't be overridden by system clipboard actions
        void writeTextToClipboard(content);
      }, 100);
    }

    const ext = format === 'json' ? 'json' : format === 'text' ? 'txt' : 'md';
    const mimeType =
      format === 'json' ? 'application/json' : format === 'text' ? 'text/plain' : 'text/markdown';
    const safeTitle = makeSafeFilename(book.title);
    const filename = format === 'json' ? `${safeTitle}-annotations.json` : `${safeTitle}.${ext}`;
    const saved = await appService?.saveFile(filename, content, {
      mimeType,
      share,
      sharePosition,
    });

    // The macOS share sheet gives its own feedback; the Save panel does not.
    if (share && appService?.isMacOSApp) return;
    // Without the clipboard fallback there is nothing to fall back to, so a
    // failed JSON save has to be reported as a failure.
    const failedJson = format === 'json' && !saved;
    eventDispatcher.dispatch('toast', {
      type: failedJson ? 'warning' : 'info',
      message: failedJson
        ? _('Failed to export annotations.')
        : saved
          ? _('Exported successfully')
          : _('Copied to clipboard'),
      timeout: 2000,
    });
  };

  const handleCancelExport = () => {
    setExportData(null);
  };

  // Show the confirm dialog when the BookMenu fires "clear-annotations"
  // for this book. We snapshot the count up-front so the dialog shows a
  // stable number even if `getConfig` updates underneath us.
  const handleClearAnnotations = (event: CustomEvent) => {
    const { bookKey: targetBookKey } = event.detail;
    if (bookKey !== targetBookKey) return;
    const cfg = getConfig(bookKey);
    const count = (cfg?.booknotes ?? []).filter(
      (n) => n.type === 'annotation' && !n.deletedAt,
    ).length;
    if (count === 0) return;
    setClearAnnotationsCount(count);
  };

  // Soft-delete every type='annotation' booknote on the active book by
  // stamping `deletedAt`. Bookmarks and excerpts are intentionally left
  // alone — they live in distinct sidebar tabs.
  const performClearAnnotations = () => {
    const latestConfig = getConfig(bookKey);
    if (!latestConfig) return;
    const { booknotes: storedNotes = [] } = latestConfig;
    const now = Date.now();
    const views = getViewsById(bookKey.split('-')[0]!);
    let cleared = 0;
    storedNotes.forEach((note) => {
      if (note.type === 'annotation' && !note.deletedAt) {
        note.deletedAt = nextBooknoteStamp(note, now);
        cleared += 1;
        // Drop the rendered overlay so the page reflects the cleared
        // state immediately without waiting for a relocate.
        views.forEach((view) => removeBookNoteOverlays(view, note));
      }
    });
    if (cleared === 0) return;

    const updatedConfig = updateBooknotes(bookKey, storedNotes);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
    // Reset any browse-mode state in the annotations sidebar tab so it
    // doesn't keep paging through stale (now soft-deleted) entries.
    clearBooknotesNav(bookKey);

    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Cleared {{count}} highlights and notes.', { count: cleared }),
      timeout: 2000,
    });
  };

  useEffect(() => {
    eventDispatcher.on('export-annotations', handleExportMarkdown);
    eventDispatcher.on('clear-annotations', handleClearAnnotations);
    eventDispatcher.on('import-annotations', handleImportAnnotations);
    return () => {
      eventDispatcher.off('export-annotations', handleExportMarkdown);
      eventDispatcher.off('clear-annotations', handleClearAnnotations);
      eventDispatcher.off('import-annotations', handleImportAnnotations);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, bookData, getConfig, _]);

  return (
    <>
      {exportData && bookData.book && (
        <ExportMarkdownDialog
          bookKey={bookKey}
          isOpen
          bookHash={bookData.book.hash}
          bookMetaHash={bookData.book.metaHash}
          bookTitle={bookData.book.title}
          bookAuthor={bookData.book.author || ''}
          bookFormat={bookData.book.format}
          progress={getConfig(bookKey)?.progress}
          location={getConfig(bookKey)?.location}
          booknoteGroups={exportData.booknoteGroups}
          onCancel={handleCancelExport}
          onExport={handleConfirmExport}
        />
      )}
      {showImportDialog && (
        <ImportAnnotationsDialog
          isOpen={showImportDialog}
          onClose={() => setShowImportDialog(false)}
          onImportMoonReader={importFromMoonReader}
          onImportReadEra={importFromReadEra}
          onImportReadest={importFromReadest}
        />
      )}
      {clearAnnotationsCount > 0 && (
        <ModalPortal>
          <Alert
            title={_('Clear Annotations')}
            message={_('Are you sure to clear all {{count}} highlights and notes?', {
              count: clearAnnotationsCount,
            })}
            onCancel={() => setClearAnnotationsCount(0)}
            onConfirm={() => {
              setClearAnnotationsCount(0);
              performClearAnnotations();
            }}
          />
        </ModalPortal>
      )}
      {importingAnnotations && (
        <div
          data-capture-blocking-overlay='true'
          className='fixed inset-0 z-50 flex items-center justify-center bg-black/30'
        >
          <div className='modal-box bg-base-100 flex flex-col items-center gap-3 px-8 py-6 shadow-2xl'>
            <svg className='text-primary h-8 w-8 animate-spin' viewBox='0 0 24 24' fill='none'>
              <circle
                className='opacity-25'
                cx='12'
                cy='12'
                r='10'
                stroke='currentColor'
                strokeWidth='4'
              />
              <path
                className='opacity-75'
                fill='currentColor'
                d='M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z'
              />
            </svg>
            <p className='font-size-sm text-base-content'>{_('Importing annotations...')}</p>
          </div>
        </div>
      )}
    </>
  );
});

export default AnnotationFileActions;
