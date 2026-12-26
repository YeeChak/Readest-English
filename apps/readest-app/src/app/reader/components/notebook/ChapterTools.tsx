import { TRANSLATOR_LANGS } from '@/services/constants';
import { useBookProgress } from '@/store/readerProgressStore';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { resolveTaskProfile } from '@/services/ai/unified/router';
import { resolveEffectiveTargetLang } from '@/services/ai/unified/prompts';
import {
  chapterText,
  passageChunks,
  askChapter,
  translateChapter,
} from '@/services/ai/unified/chapter';

export function useChapterTools() {
  return useAIUnifiedStore(
    (s) =>
      (resolveTaskProfile(s, 'chat_rag') ? 1 : 0) |
      (resolveTaskProfile(s, 'full_text_translate') ? 2 : 0),
  );
}

export function ChapterTools({
  bookKey,
  children,
  history,
}: {
  bookKey: string;
  children: ReactNode;
  history: boolean;
}) {
  const _ = useTranslation();
  const tools = useChapterTools();
  const legacy = useSettingsStore((s) => s.settings.aiSettings?.enabled);
  const [classic, setClassic] = useState(history);
  if (!tools) return legacy ? children : null;
  return (
    <>
      {legacy && (
        <button className='btn btn-ghost btn-sm' onClick={() => setClassic(!classic)}>
          {classic ? _('Chapter tools') : _('Indexed book chat')}
        </button>
      )}
      {legacy && classic ? (
        children
      ) : (
        <ChapterSession key={bookKey} bookKey={bookKey} tools={tools} />
      )}
    </>
  );
}

function ChapterSession({ bookKey, tools }: { bookKey: string; tools: number }) {
  const location = useBookProgress(bookKey);
  const [language, setLanguage] = useState(() => {
    const saved = useSettingsStore.getState().settings.globalReadSettings.translateTargetLang;
    return Object.hasOwn(TRANSLATOR_LANGS, saved) ? saved : '';
  });
  const index =
    location?.section?.current ??
    useReaderStore.getState().getView(bookKey)?.renderer?.primaryIndex ??
    -1;
  return (
    <ChapterRequest
      key={index}
      bookKey={bookKey}
      index={index}
      title={location?.sectionLabel}
      tools={tools}
      language={language}
      setLanguage={setLanguage}
    />
  );
}

function ChapterRequest({
  bookKey,
  index,
  title,
  tools,
  language,
  setLanguage,
}: {
  bookKey: string;
  index: number;
  title?: string | null;
  tools: number;
  language: string;
  setLanguage: (value: string) => void;
}) {
  const _ = useTranslation();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [pending, setPending] = useState<string[]>();
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  async function run(translate: boolean) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    setBusy(true);
    setError('');
    setProgress('');
    try {
      const data = useBookDataStore.getState().getBookData(bookKey);
      const section = data?.bookDoc?.sections?.[index];
      const text =
        translate && pending ? '' : section ? chapterText(await section.createDocument()) : '';
      signal.throwIfAborted();
      if (!text && !(translate && pending)) throw Error(_('No readable text in this chapter'));
      const context = {
        signal,
        bookTitle: data?.book?.title,
        sourceLang: data?.book?.primaryLanguage,
        targetLang: resolveEffectiveTargetLang(language),
      };
      const show = (value: string) => {
        if (!signal.aborted) setAnswer(value);
      };
      if (translate) {
        const parts = pending ?? passageChunks(text);
        if (!pending && parts.length > 1) {
          setPending(parts);
          return;
        }
        setPending(undefined);
        await translateChapter(parts, context, (value, index) => {
          if (!signal.aborted) setProgress(index + ' / ' + parts.length);
          show(value);
        });
      } else {
        setAnswer('');
        await askChapter(text, question.trim(), context, show);
      }
    } catch (e) {
      setError(signal.aborted ? _('Cancelled') : e instanceof Error ? e.message : String(e));
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3 p-4'>
      {title && <h3 className='truncate font-medium'>{title}</h3>}
      <label className='flex items-center justify-between gap-2 text-sm'>
        {_('Answer and translation language')}
        <select
          className='select select-sm eink-bordered min-w-0 max-w-[55%]'
          value={language}
          disabled={busy || !!pending}
          onChange={(event) => setLanguage(event.target.value)}
        >
          <option value=''>{_('System Language')}</option>
          {Object.entries(TRANSLATOR_LANGS)
            .filter(([code]) => code)
            .map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
        </select>
      </label>
      {Boolean(tools & 1) && (
        <textarea
          className='textarea textarea-bordered w-full'
          rows={2}
          aria-label={_('Ask about this chapter')}
          placeholder={_('Ask about this chapter')}
          value={question}
          disabled={busy}
          onChange={(e) => setQuestion(e.target.value)}
        />
      )}
      {pending && (
        <p className='text-sm'>
          {_('Send this chapter in {{count}} parts for translation?', {
            count: pending.length,
          })}
        </p>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        {busy ? (
          <>
            <span className='loading loading-spinner loading-sm' />
            {progress}
            <button className='btn btn-sm' onClick={() => controller.current?.abort()}>
              {_('Cancel')}
            </button>
          </>
        ) : pending ? (
          <>
            <button className='btn btn-primary btn-sm' onClick={() => run(true)}>
              {_('Translate')}
            </button>
            <button className='btn btn-sm' onClick={() => setPending(undefined)}>
              {_('Cancel')}
            </button>
          </>
        ) : (
          <>
            {Boolean(tools & 1) && (
              <button
                className='btn btn-primary btn-sm'
                disabled={!question.trim()}
                onClick={() => run(false)}
              >
                {_('Ask question')}
              </button>
            )}
            {Boolean(tools & 2) && (
              <button className='btn btn-sm' onClick={() => run(true)}>
                {_('Translate current chapter')}
              </button>
            )}
          </>
        )}
      </div>
      {error && (
        <p role='alert' className='text-error text-sm break-words'>
          {error}
        </p>
      )}
      <div
        className='min-h-0 flex-1 overflow-y-auto leading-relaxed whitespace-pre-wrap break-words select-text'
        dir='auto'
      >
        {answer}
      </div>
    </div>
  );
}
