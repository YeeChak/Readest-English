import { useTranslation } from '@/hooks/useTranslation';
import { useMemo, useState } from 'react';
import { analyzeBookVocabulary } from '@/services/vocabulary/bookStats';
import { useLearningUiStore } from '@/store/learningUiStore';
import { useVocabularyStore } from '@/store/vocabularyStore';

const colors = {
  new: 'bg-base-content/20',
  learning: 'bg-amber-500/70',
  familiar: 'bg-sky-500/70',
  mastered: 'bg-emerald-500/70',
};
const stages = Object.keys(colors) as (keyof typeof colors)[];
export function BookVocabAnalytics() {
  const _ = useTranslation();
  const entries = useVocabularyStore((s) => s.entries);
  const stats = useVocabularyStore.getState().getLearningStats();
  const goal = useLearningUiStore((s) => s.dailyReviewGoal);
  const [sample, setSample] = useState('');
  const report = useMemo(
    () => (sample.trim() ? analyzeBookVocabulary(sample, Object.values(entries)) : null),
    [entries, sample],
  );
  return (
    <section className='mx-auto w-full max-w-2xl space-y-5 overflow-y-auto p-3 text-sm'>
      <h2 className='flex items-center gap-2'>
        <span className='badge badge-outline'>FSRS-7</span>{' '}
        {_('S90 ≥ 21d · {{total}} mastered · {{delta}} this week', {
          total: stats.masteredS90,
          delta: (stats.masteredThisWeek > 0 ? '+' : '') + stats.masteredThisWeek,
        })}
      </h2>
      <div className='flex justify-between'>
        {stats.week.map((d, i) => (
          <span
            key={i}
            className={
              'rounded-lg p-2 ' +
              (d.reviewed ? 'bg-base-content text-base-100' : 'eink-bordered') +
              (d.isToday ? ' ring-1' : '') +
              (d.isFuture ? ' opacity-50' : '')
            }
          >
            {_(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]!)}
          </span>
        ))}
      </div>
      <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
        {[
          [_('Due today'), stats.dueCount],
          [_('Reviewed today'), stats.answersToday + ' / ' + goal],
          [_('Retention'), Math.round(stats.retentionEstimate * 100) + '%'],
          [_('Streak'), _('{{days}} days', { days: stats.streakDays })],
        ].map(([label, value]) => (
          <div className='rounded-2xl bg-base-content/[0.045] p-4' key={label}>
            <div className='text-xs opacity-70'>{label}</div>
            <strong className='text-xl tabular-nums'>{value}</strong>
          </div>
        ))}
      </div>
      <h2 className='font-semibold'>{_('Mastery')}</h2>
      <div className='flex h-2 overflow-hidden rounded-full bg-base-content/[0.04]'>
        {stages.map((level) => (
          <div key={level} className={colors[level]} style={{ flex: stats[level] }} />
        ))}
      </div>
      <div className='flex flex-wrap gap-3 text-xs'>
        {stages.map((level) => (
          <span className='capitalize' key={level}>
            <i className={'me-1 inline-block size-2 rounded-full ' + colors[level]} />
            {_(level)} {stats[level]}
          </span>
        ))}
      </div>
      <div className='space-y-3 rounded-2xl bg-base-content/[0.035] p-4'>
        <h2 className='font-semibold'>{_('Analyze Passage / Book Difficulty')}</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSample(String(new FormData(e.currentTarget).get('sample') ?? ''));
          }}
        >
          <textarea
            className='w-full rounded-lg bg-base-100 p-3'
            name='sample'
            rows={5}
            aria-label={_('English passage')}
            placeholder={_('Paste an English passage or chapter…')}
          />
          <button
            type='submit'
            className='mt-2 min-h-10 rounded-xl bg-base-content/[0.09] px-4 hover:bg-base-content/[0.045]'
          >
            {_('Analyze')}
          </button>
        </form>
        {report && (
          <div className='space-y-3'>
            <p>
              {_('{{pct}}% coverage · {{words}} words', {
                pct: report.knownCoveragePct.toFixed(1),
                words: report.totalWords,
              })}{' '}
              ·{' '}
              {Object.values(report.cefrDistribution).some(Boolean)
                ? report.estimatedCefrLevel
                : _('Unclassified')}
            </p>
            <div className='flex flex-wrap gap-2'>
              {Object.entries(report.cefrDistribution).map(([level, n]) => (
                <span key={level} className='rounded-lg bg-base-content/[0.06] p-2'>
                  {level} {n}
                </span>
              ))}
            </div>
            {!!report.topRecommendedWords.length && (
              <h3 className='font-medium'>{_('Recommended words')}</h3>
            )}
            {report.topRecommendedWords.slice(0, 8).map((r) => (
              <div key={r.word} className='flex justify-between'>
                <span>{r.word}</span>
                <span>
                  {r.cefr} · ×{r.count}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
export default BookVocabAnalytics;
