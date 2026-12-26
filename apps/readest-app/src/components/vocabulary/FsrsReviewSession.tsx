import { useTranslation } from '@/hooks/useTranslation';
import { getUnifiedAIService } from '@/services/ai/unified';
import { getDueQueue } from '@/services/vocabulary/fsrs';
import { vocabularyKind } from '@/services/vocabulary/filter';
import { useEffect, useState, useRef } from 'react';
import { PiSpeakerHigh } from 'react-icons/pi';
import { useEnv } from '@/context/EnvContext';
import { englishIndex } from '@/data/englishCoreLexicon';
import { pronounceWord, cancelWordPronounce } from '@/services/tts/wordPronouncer';
import { previewRatings, createEmptyFsrsCard, type FsrsRating } from '@/services/vocabulary/fsrs';
import { getMasteryLevel } from '@/services/vocabulary/mastery';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { useLearningUiStore } from '@/store/learningUiStore';

const ratings = ['Again', 'Hard', 'Good', 'Easy'];
const stages = ['new', 'learning', 'familiar', 'mastered'];
const button =
  'min-h-10 rounded-xl px-3 hover:bg-base-content/[0.045] active:bg-base-content/[0.09] motion-safe:transition-colors motion-safe:duration-[80ms]';
export function FsrsReviewSession({ kind = '' }: { kind?: string }) {
  const _ = useTranslation();
  const { appService } = useEnv();
  const goal = useLearningUiStore((s) => s.dailyReviewGoal);
  const [queue] = useState(() =>
    getDueQueue(
      Object.values(useVocabularyStore.getState().entries).filter(
        (e) => !kind || vocabularyKind(e) === kind,
      ),
      Date.now(),
      { maxNew: 20, maxReview: goal },
    ).map((e) => e.id),
  );
  const entries = useVocabularyStore((s) => s.entries);
  const [done, setDone] = useState(0);
  const [promotions, setPromotions] = useState(0);
  const [revealed, reveal] = useState(false);
  const [full, setFull] = useState(false);
  const entry = entries[queue[done] ?? ''];

  const [answer, setAnswer] = useState('');
  const [correction, setCorrection] = useState<{ id: string; answer: string; text: string } | null>(
    null,
  );
  const feedback =
    correction && correction.id === entry?.id && correction.answer === answer
      ? correction.text
      : '';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [entry?.id]);
  const ask = async () => {
    if (!entry) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await getUnifiedAIService().router.complete({
        task: 'chat_rag',
        targetLang: 'zh',
        signal: controller.signal,
        mode: answer.trim() ? 'coach-correct' : 'coach-explain',
        text: JSON.stringify({
          term: entry.word,
          context: entry.context ?? entry.occurrences[0]?.sentence ?? '',
          answer: answer.trim() || undefined,
        }),
      });
      if (!controller.signal.aborted && request.current === controller) {
        setCorrection({ id: entry.id, answer, text: result.result.slice(0, 32000) });
      }
    } catch {
      if (!controller.signal.aborted)
        setError(_('AI Coach unavailable. Check your AI chat settings.'));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const rate = (rating: FsrsRating) => {
    if (!entry || !revealed) return;
    const store = useVocabularyStore.getState();
    request.current?.abort();
    store.recordReview(entry.id, rating, Date.now(), answer, feedback);
    setAnswer('');
    setCorrection(null);
    setError('');
    setBusy(false);
    const updated = useVocabularyStore.getState().entries[entry.id];
    if (
      updated &&
      stages.indexOf(getMasteryLevel(updated)) > stages.indexOf(getMasteryLevel(entry))
    )
      setPromotions((p) => p + 1);
    reveal(false);
    setFull(false);
    setDone((n) => n + 1);
  };
  useEffect(() => () => cancelWordPronounce(), [entry?.id]);
  useEffect(() => {
    if (!entry) return;
    const keydown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        (e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable]')
      )
        return;
      if (e.key === ' ' && !revealed) reveal(true);
      else if (revealed && /^[1-4]$/.test(e.key)) rate(Number(e.key) as FsrsRating);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
  if (!entry) {
    const stats = useVocabularyStore.getState().getLearningStats();
    return (
      <section className='m-auto rounded-2xl bg-base-content/[0.045] p-8 text-center'>
        <span className='badge badge-outline'>FSRS-7</span>
        <h2 className='text-xl font-semibold'>{_('Session complete')}</h2>
        <p className='my-3'>
          {_('{{done}} reviewed · {{promotions}} mastery promotions', { done, promotions })}
        </p>
        <p>
          {_('{{rate}}% retention · {{days}} day streak', {
            rate: Math.round(stats.retentionEstimate * 100),
            days: stats.streakDays,
          })}
        </p>
      </section>
    );
  }
  const meta = /^(en|und)(-|$)/.test(entry.lang) ? englishIndex.get(entry.key) : undefined;
  const source = entry.occurrences[0];
  const sentence = entry.context ?? source?.sentence ?? '';
  const index = sentence.toLowerCase().indexOf(entry.word.toLowerCase());
  const intervals = previewRatings(entry.fsrs ?? createEmptyFsrsCard());
  return (
    <section className='mx-auto w-full max-w-xl overflow-y-auto p-3 text-center'>
      <div className='flex items-center gap-3 text-xs tabular-nums'>
        <span className='badge badge-outline'>FSRS-7</span>
        <progress
          aria-label={_('Review progress')}
          className='progress h-1 flex-1'
          value={done}
          max={queue.length}
        />
        {done} / {queue.length}
      </div>
      <article
        key={entry.id}
        className='my-4 rounded-2xl bg-base-content/[0.035] px-4 py-6 motion-safe:starting:opacity-0 motion-safe:transition-opacity motion-safe:duration-[160ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'
      >
        <p className='text-xs opacity-70'>{source?.bookTitle || entry.source}</p>
        <div className='mt-4 flex items-center justify-center gap-2'>
          <h2 className='break-words text-3xl font-semibold'>{entry.word}</h2>
          <button
            type='button'
            aria-label={_('Pronounce')}
            className={button}
            onClick={() => void pronounceWord(entry.word, entry.lang, { appService })}
          >
            <PiSpeakerHigh />
          </button>
        </div>
        <p className='my-2 text-xs'>
          {[entry.cefr ?? meta?.cefr, ...(entry.tags ?? meta?.tags ?? [])]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {sentence && (
          <p className='my-4 leading-relaxed'>
            {index < 0 ? (
              sentence
            ) : (
              <>
                {sentence.slice(0, index)}
                <mark className='rounded bg-base-content/10 px-1 text-inherit'>
                  {full || revealed ? sentence.slice(index, index + entry.word.length) : '____'}
                </mark>
                {sentence.slice(index + entry.word.length)}
              </>
            )}
          </p>
        )}
        {!revealed && index >= 0 && (
          <button type='button' className={button + ' text-xs'} onClick={() => setFull(!full)}>
            {full ? _('Mask word') : _('Show full sentence')}
          </button>
        )}
        {entry.prompt && <p>{entry.prompt}</p>}
        <textarea
          className='textarea eink-bordered mt-3 w-full'
          aria-label={_('Practice sentence')}
          maxLength={32000}
          value={answer}
          placeholder={_('Optional · Write a sentence')}
          onChange={(e) => {
            request.current?.abort();
            request.current = null;
            setBusy(false);
            setError('');
            setAnswer(e.target.value);
            setCorrection(null);
          }}
        />
        <button type='button' disabled={busy} className={button} onClick={() => void ask()}>
          {busy ? '…' : _('AI Coach (批改/讲解)')}
        </button>
        <p aria-live='polite' className='whitespace-pre-wrap text-start text-sm'>
          {error || feedback}
        </p>
        {revealed && (
          <div className='mt-4 motion-safe:starting:opacity-0 motion-safe:transition-opacity motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'>
            <p>{entry.collocations}</p>
            <p>{entry.phonetic ?? meta?.ipa}</p>
            <p className='my-3 font-medium'>
              {entry.meaning ||
                entry.hint ||
                meta?.defs[0]?.en ||
                entry.contextTranslation ||
                _('No saved definition')}
            </p>
            <span className='rounded-full bg-base-content/[0.09] px-3 py-1 text-xs capitalize'>
              {getMasteryLevel(entry)}
            </span>
          </div>
        )}
      </article>
      {revealed ? (
        <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
          {ratings.map((label, i) => {
            const rating = (i + 1) as FsrsRating;
            return (
              <button
                type='button'
                key={label}
                className={button + ' bg-base-content/[0.035] py-3 text-sm'}
                onClick={() => rate(rating)}
              >
                <kbd>{rating}</kbd> {_(label)}
                <span className='block text-xs opacity-70'>{intervals[rating].label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <button
          type='button'
          className={button + ' w-full bg-base-content/[0.07]'}
          onClick={() => reveal(true)}
        >
          {_('Show answer')} <kbd className='hidden text-xs opacity-60 sm:inline'>{_('Space')}</kbd>
        </button>
      )}
    </section>
  );
}
export default FsrsReviewSession;
