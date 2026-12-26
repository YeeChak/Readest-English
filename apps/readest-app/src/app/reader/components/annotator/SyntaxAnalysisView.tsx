import { useVocabularyStore } from '@/store/vocabularyStore';
import { AIRequestError, missingPrimary } from '@/services/ai/unified/providerError';
import '@/styles/fluid-motion.css';
import type { CSSProperties, ReactNode } from 'react';
import { useState, useEffect, useId, useMemo, useRef } from 'react';
import { LuBookmark, LuBookmarkCheck, LuChevronDown } from 'react-icons/lu';
import { useShallow } from 'zustand/react/shallow';
import {
  getUnifiedAIService,
  ProviderError,
  resolveTaskProfile,
  isLocalProvider,
  type AIRequest,
  type SentenceAnalysisResult as Analysis,
  type ReadingContext,
} from '@/services/ai/unified';
import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { useTranslation } from '@/hooks/useTranslation';
import ThinkingSelect from '@/components/ThinkingSelect';
import AnnotatedSentenceCanvas, {
  classifyRole,
  findGrammarMatches,
  type Role,
} from './AnnotatedSentenceCanvas';
import ThinkingDisclosure from './ThinkingDisclosure';

const stagger = (index: number) => ({ '--rf-stagger': index }) as CSSProperties;
const section = 'rf-fluid-enter rf-sa-section';
const cefrPills: Record<string, string> = {
  A1: 'rf-pill-clause',
  A2: 'rf-pill-clause',
  B1: 'rf-pill-adverbial',
  B2: 'rf-pill-adverbial',
  C1: 'rf-pill-complement',
  C2: 'rf-pill-connector',
};
function StudyEntry({
  term,
  meta,
  meaning,
  note,
  saveLabel,
  saved,
  onSave,
}: {
  term: string;
  meta?: ReactNode;
  meaning: string;
  note?: string;
  saveLabel: string;
  saved: boolean;
  onSave?: () => void;
}) {
  const _ = useTranslation();
  if (!term?.trim()) return null;
  const label = saved ? _('Saved') : saveLabel;
  return (
    <li className='rf-study-entry'>
      <div className='flex flex-wrap items-baseline gap-x-2'>
        <strong dir='auto' className='font-semibold'>
          {term}
        </strong>
        {meta}
      </div>
      {meaning && <p dir='auto'>{meaning}</p>}
      {note && (
        <p dir='auto' className='rf-study-note'>
          {note}
        </p>
      )}
      {onSave && (
        <button
          type='button'
          className='rf-study-save'
          title={label}
          disabled={saved}
          onClick={onSave}
        >
          {saved ? <LuBookmarkCheck aria-hidden /> : <LuBookmark aria-hidden />}
          <span className='sr-only'>{label}</span>
          <span className='sr-only'> {term}</span>
        </button>
      )}
    </li>
  );
}

function Disclosure({
  title,
  index,
  children,
}: {
  title: string;
  index: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className={section} style={stagger(index)} data-selected={open}>
      <h3>
        <button
          type='button'
          className='flex min-h-9 w-full items-center justify-between text-start font-semibold pointer-coarse:min-h-11'
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {title}
          <LuChevronDown
            aria-hidden
            className={open ? 'opacity-60' : '-rotate-90 opacity-60 rtl:rotate-90'}
          />
        </button>
      </h3>
      <div className='rf-reveal' aria-hidden={!open} inert={!open}>
        <ul>{children}</ul>
      </div>
    </section>
  );
}

type Props = ReadingContext & {
  visible?: boolean;
  cfi?: string;
  bookHash?: string;
  studyLang?: string;
  sentence: string;
  onSaveWord?: (word: Analysis['keyVocabulary'][number]) => void;
};
type Choice = NonNullable<AIRequest['analysisChoice']>;
export default function SyntaxAnalysisView(props: Props) {
  return <SentenceAnalysis key={props.sentence} {...props} />;
}
function SentenceAnalysis({
  visible = true,
  cfi,
  bookHash,
  studyLang,
  sentence,
  sourceLang,
  targetLang,
  bookTitle,
  bookAuthor,
  surroundingContext,
  onSaveWord,
}: Props) {
  const _ = useTranslation();
  const route = useAIUnifiedStore((s) => s.routes.grammar_analysis);
  const profiles = useAIUnifiedStore((s) => s.profiles);
  const privacy = useAIUnifiedStore((s) => s.privacyMode);
  const template = useAIUnifiedStore((s) =>
    s.templates.find((t) => t.task === 'grammar_analysis' && t.id === route?.promptTemplateId),
  );
  const [draft, setDraft] = useState<Choice>();
  const [applied, apply] = useState<Choice>();
  const [custom, setCustom] = useState(false);
  const [resolved, setResolved] = useState<Choice>();
  const [focusedRole, setFocusedRole] = useState<Role>();
  const panel = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const providerFieldId = useId();
  const modelId = useId();
  const candidate = useAIUnifiedStore(useShallow((s) => resolveTaskProfile(s, 'grammar_analysis')));
  const profile = candidate?.profile;
  const missing = !!route && !profiles.some((p) => p.id === route.primaryProfileId);

  const [controller, setController] = useState<AbortController>();
  const [reasoning, setReasoning] = useState('');
  const [data, setData] = useState<Partial<Analysis>>({});
  const [error, setError] = useState('');
  const [pinned, pin] = useState<number>();
  const [preview, peek] = useState<number>();
  const saveItem = (kind: 'expression' | 'note', word: string, meaning: string, extra: string) => {
    useVocabularyStore.getState().saveStudyItem(
      {
        word,
        lang: studyLang ?? 'en',
        kind,
        meaning,
        context: sentence,
        collocations: kind === 'expression' ? extra : undefined,
        prompt: kind === 'note' ? extra : undefined,
      },
      { cfi, bookHash, bookTitle, bookAuthor, sentence, at: Date.now() },
    );
    setSaved((prev) => new Set(prev).add(kind + ':' + word));
  };
  const [saved, setSaved] = useState<Set<string>>(() => new Set());
  function focus(role?: Role) {
    pin(undefined);
    peek(undefined);
    setFocusedRole(role);
  }
  const active = focusedRole ? undefined : (preview ?? pinned);
  const clause = active === undefined ? undefined : data.clauses?.[active];
  const [cached, setCached] = useState(false);
  // The picker needs all providers, but saving a different provider shouldn't
  // cancel an in-flight analysis or restart a manually stopped one.
  const requestProfiles = useAIUnifiedStore(
    useShallow((s) =>
      s.profiles.filter((p) =>
        applied
          ? p.id === applied.profileId
          : p.id === route?.primaryProfileId ||
            route?.fallbackChain.some((item) => item.profileId === p.id),
      ),
    ),
  );
  const request = useMemo(
    () => ({
      sentence,
      sourceLang,
      targetLang,
      bookTitle,
      bookAuthor,
      surroundingContext,
      analysisChoice: applied,
    }),
    [
      sentence,
      sourceLang,
      targetLang,
      bookTitle,
      bookAuthor,
      surroundingContext,
      applied,
      privacy,
      template,
      requestProfiles,
      profile,
      route,
    ],
  );
  const settled = useRef<typeof request | undefined>(undefined);
  useEffect(() => {
    // Only tab cleanup is temporary. A user cancellation lasts until a new
    // request (including an explicit Reanalyze) replaces this one.
    if (!visible || settled.current === request) return;
    pin(undefined);
    peek(undefined);
    setData({});
    setReasoning('');
    setError('');
    setCached(false);
    setController(undefined);
    setFocusedRole(undefined);
    setResolved(undefined);
    if (!profile || !route) return;
    const c = new AbortController();
    setController(c);
    if (panel.current) panel.current.scrollTop = 0;

    getUnifiedAIService()
      .analyzeComplexSentence({
        ...request,
        stream: true,
        bypassCache: !!applied,
        onResult: ({ cached, providerId, model }) => {
          if (c.signal.aborted) return;
          setResolved({
            profileId: providerId,
            model,
            thinking: applied ? applied.thinking : route.thinking,
          });
          setCached(cached);
        },
        signal: c.signal,
        onReasoning: (_delta, full) => {
          if (!c.signal.aborted) setReasoning(full);
        },
        onPartial: (value) => {
          if (c.signal.aborted) return;
          // The streaming parser returns fresh objects for every token. Keep
          // the finished diagram stable while vocabulary and notes arrive.
          setData((prev) =>
            prev.grammarPoints && prev.clauses && prev.literalStructure
              ? { ...value, clauses: prev.clauses, literalStructure: prev.literalStructure }
              : value,
          );
        },
      })
      .then((value) => {
        if (c.signal.aborted) return;
        settled.current = request;
        setData(value);
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        setError(
          e instanceof AIRequestError
            ? _(e.message)
            : e instanceof ProviderError &&
                e.status === 401 &&
                e.message === 'ChatGPT session expired. Please sign in again in AI Settings.'
              ? _('ChatGPT session expired. Please sign in again in AI Settings.')
              : String(e),
        );
      })
      .finally(() => {
        if (!c.signal.aborted) setController(undefined);
      });
    return () => c.abort();
  }, [visible, request, applied, profile, route]);
  if (!profile)
    return visible ? (
      <p className='p-4'>
        {missing ? _(missingPrimary) : _('Configure Syntax & Grammar in AI Settings.')}
      </p>
    ) : null;

  const providers = profiles.filter(
    (p) => p.enabled && (privacy !== 'local-only' || isLocalProvider(p)),
  );
  const current = resolved ??
    applied ?? { profileId: profile.id, model: candidate.model, thinking: route?.thinking };
  const selected = draft ?? current;
  const provider = providers.find((p) => p.id === selected.profileId);
  const models = Array.from(
    new Set(
      [
        provider?.defaultModel,
        provider?.id === profile.id ? candidate.model : undefined,
        provider?.id === current.profileId ? current.model : undefined,
        ...(route?.fallbackChain.filter((c) => c.profileId === provider?.id).map((c) => c.model) ??
          []),
        ...(provider?.availableModels ?? []),
      ].filter((s): s is string => !!s),
    ),
  );
  const pending =
    selected.profileId !== current.profileId ||
    selected.model !== current.model ||
    selected.thinking !== current.thinking;
  const field = 'select select-sm truncate';
  const skeleton = data.literalStructure;
  // Wait until the model has moved beyond the structure. Partial JSON may
  // otherwise replace a clause (and restart its animation) on every token.
  const structureReady =
    !controller || (!!skeleton && Array.isArray(data.clauses) && Array.isArray(data.grammarPoints));
  const isThinking = !!controller && !skeleton && !data.naturalTranslation && !data.clauses?.length;
  return (
    <div
      ref={panel}
      hidden={!visible}
      data-testid='syntax-analysis'
      className='min-h-0 space-y-3 overflow-y-auto overscroll-contain px-3 pb-3 font-sans text-sm [overflow-wrap:anywhere]'
    >
      <section className='rf-fluid-card eink-bordered px-3 py-1'>
        <AnnotatedSentenceCanvas
          key={sentence}
          sentence={sentence}
          literalStructure={
            structureReady || Array.isArray(data.clauses) ? data.literalStructure : undefined
          }
          clauses={structureReady ? data.clauses : undefined}
          loading={!!controller}
          focusedRole={focusedRole}
          onFocusRole={focus}
          onShowModels={() => {
            if (panel.current && controls.current)
              panel.current.scrollTop +=
                controls.current.getBoundingClientRect().top -
                panel.current.getBoundingClientRect().top -
                6;
          }}
          activeClauseIndex={active}
          onSelectClause={(i) => {
            setFocusedRole(undefined);
            peek(undefined);
            pin(pinned === i ? undefined : i);
          }}
          onHoverClause={peek}
        />
      </section>
      <div ref={controls} className='rf-sa-controls space-y-2 text-xs'>
        <div className='rf-sa-fields'>
          <label htmlFor={providerFieldId}>{_('Provider')}</label>
          <select
            id={providerFieldId}
            title={provider?.name}
            className={field}
            value={selected.profileId}
            onChange={(e) => {
              const next = providers.find((p) => p.id === e.target.value);
              if (!next) return;
              const model =
                next.id === current.profileId
                  ? current.model
                  : next.id === profile.id
                    ? candidate.model
                    : next.defaultModel || next.availableModels?.[0] || '';
              setCustom(!model);
              setDraft({ ...selected, profileId: next.id, model });
            }}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className='flex items-baseline justify-between gap-1'>
            <label htmlFor={modelId}>{_('Model')}</label>
            {custom && models.length > 0 && (
              <button
                type='button'
                onClick={() => {
                  setCustom(false);
                  setDraft({ ...selected, model: models[0]! });
                }}
              >
                {_('Back')}
              </button>
            )}
          </div>
          {custom || !models.length ? (
            <input
              id={modelId}
              className='input input-sm'
              value={selected.model}
              onChange={(e) => setDraft({ ...selected, model: e.target.value })}
            />
          ) : (
            <select
              id={modelId}
              title={selected.model}
              className={field}
              value={selected.model}
              onChange={(e) => {
                setCustom(!e.target.value);
                setDraft({ ...selected, model: e.target.value });
              }}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              <option value=''>{_('Enter model ID…')}</option>
            </select>
          )}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <ThinkingSelect
            mode='compact'
            testId='syntax-thinking-select'
            value={selected.thinking}
            providerThinking={provider?.thinking}
            onChange={(thinking) => setDraft({ ...selected, thinking })}
          />
          {pending ? (
            <span className='opacity-70'>{_('Not applied')}</span>
          ) : (
            cached && <span className='opacity-65'>{_('Cache hit')}</span>
          )}
          {controller ? (
            <>
              <span className='rf-loading-dots' aria-hidden='true'>
                <i />
                <i />
                <i />
              </span>
              <button
                type='button'
                className='rf-tab-pill'
                onClick={() => {
                  settled.current = request;
                  controller.abort();
                  setController(undefined);
                }}
              >
                {_('Cancel')}
              </button>
            </>
          ) : (
            <button
              type='button'
              className='rf-tab-pill ms-auto min-h-9 font-medium disabled:opacity-40'
              disabled={!provider || !selected.model.trim()}
              onClick={() => {
                apply({ ...selected, model: selected.model.trim() });
                setDraft(undefined);
              }}
            >
              {_('Reanalyze')}
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role='alert' className='text-error'>
          {error}
        </p>
      )}
      <ThinkingDisclosure reasoning={reasoning} active={visible && isThinking} />
      <section className={section} style={stagger(1)}>
        <h3 className='font-semibold'>{_('Fluent Context Translation')}</h3>
        {controller && !data.naturalTranslation ? (
          <div className='rf-sa-skel' aria-hidden />
        ) : (
          <p dir='auto'>{data.naturalTranslation}</p>
        )}
      </section>
      {skeleton && (
        <section className={section} style={stagger(2)}>
          <h3 className='font-semibold'>{_('Core S-V-O Skeleton')}</h3>
          {(
            [
              ['Subject', 'subject', skeleton.subject],
              ['Verb', 'predicate', skeleton.verb],
              ['Object', 'object', skeleton.object],
              ['Core Meaning', 'complement', skeleton.coreMeaning],
            ] as const
          )
            .filter(([, , v]) => v?.trim())
            .map(([k, role, v]) => {
              const linked =
                role !== 'complement' &&
                !!clause &&
                !!v &&
                (clause.role?.toLowerCase().split(/\s+/).includes(k.toLowerCase()) ||
                  v
                    .split(/\s*[/;,]\s*/)
                    .some((part) => findGrammarMatches(clause.text ?? '', part.trim()).length > 0));
              const fields = (
                <>
                  <span
                    className={`rf-sa-label rf-pill-${role}`}
                    data-selected={focusedRole === role || linked}
                  >
                    {_(k, { context: role === 'predicate' ? 'legend' : 'grammar' })}
                  </span>
                  <span dir='auto'>{v}</span>
                </>
              );
              if (role === 'complement')
                return (
                  <p key={k} className='rf-sa-pair'>
                    {fields}
                  </p>
                );
              return (
                <button
                  key={k}
                  type='button'
                  className='rf-sa-pair'
                  aria-pressed={focusedRole === role}
                  onClick={() => {
                    focus(focusedRole === role ? undefined : role);
                    if (panel.current) panel.current.scrollTop = 0;
                  }}
                >
                  {fields}
                </button>
              );
            })}
        </section>
      )}
      {Array.isArray(data.clauses) && !!data.clauses.length && (
        <section className={section} style={stagger(3)}>
          <h3 className='font-semibold'>{_('Clause Breakdown')}</h3>
          {data.clauses.map((c, i) => {
            if (!c) return null;
            const tone = 'rf-pill-' + classifyRole(c.role ?? '');
            return (
              <div
                key={i}
                className='rf-clause-row'
                data-selected={active === i || clause?.parentIndex === i}
                onMouseEnter={() => peek(i)}
                onMouseLeave={() => peek(undefined)}
              >
                <button
                  type='button'
                  className='rf-sa-pair'
                  aria-expanded={active === i}
                  aria-pressed={pinned === i}
                  onClick={() => {
                    peek(undefined);
                    setFocusedRole(undefined);
                    pin(pinned === i ? undefined : i);
                  }}
                >
                  <span className='rf-sa-label' data-selected={active === i}>
                    {c.parentIndex != null && (
                      <span aria-hidden='true' className='opacity-60'>
                        ↳
                      </span>
                    )}
                    <span className={tone}>{c.role}</span>
                  </span>
                  <span dir='auto'>{c.text}</span>
                </button>
                <div className='rf-reveal' aria-hidden={active !== i}>
                  <div>
                    <p className='rf-sa-explanation'>{c.functionNote}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}
      {Array.isArray(data.grammarPoints) && !!data.grammarPoints.length && (
        <Disclosure title={_('Grammar Patterns')} index={4}>
          {data.grammarPoints.map(
            (g, i) =>
              g && (
                <StudyEntry
                  key={i}
                  term={g.pattern}
                  meaning={g.explanation}
                  note={g.example}
                  saveLabel={_('Save grammar note')}
                  saved={saved.has('note:' + g.pattern)}
                  onSave={() => saveItem('note', g.pattern, g.explanation, g.example)}
                />
              ),
          )}
        </Disclosure>
      )}
      {Array.isArray(data.idiomsAndCollocations) && !!data.idiomsAndCollocations.length && (
        <Disclosure title={_('Idioms & Collocations')} index={5}>
          {data.idiomsAndCollocations.map(
            (x, i) =>
              x && (
                <StudyEntry
                  key={i}
                  term={x.phrase}
                  meta={x.register && <span className='rf-study-meta'>{x.register}</span>}
                  meaning={x.meaning}
                  note={x.usageNote}
                  saveLabel={_('Save expression')}
                  saved={saved.has('expression:' + x.phrase)}
                  onSave={() => saveItem('expression', x.phrase, x.meaning, x.usageNote)}
                />
              ),
          )}
        </Disclosure>
      )}
      {Array.isArray(data.keyVocabulary) && !!data.keyVocabulary.length && (
        <Disclosure title={_('Key Vocabulary')} index={6}>
          {data.keyVocabulary.map((v, i) => {
            if (!v?.word) return null;
            const lemma = v.lemma?.trim();
            const form = lemma?.toLowerCase() !== v.word.trim().toLowerCase() ? lemma : '';
            const detail = [form, v.pos].filter(Boolean).join(' · ');
            return (
              <StudyEntry
                key={i}
                term={v.word}
                meta={
                  <>
                    {detail && <span className='rf-study-meta'>{detail}</span>}
                    {v.cefr && (
                      <span
                        className={`rf-study-level ${cefrPills[v.cefr.toUpperCase()] ?? 'rf-pill-main'}`}
                      >
                        {v.cefr}
                      </span>
                    )}
                  </>
                }
                meaning={v.contextualMeaning}
                saveLabel={_('Save')}
                saved={saved.has('word:' + v.word)}
                onSave={
                  onSaveWord &&
                  (() => {
                    onSaveWord(v);
                    setSaved((prev) => new Set(prev).add('word:' + v.word));
                  })
                }
              />
            );
          })}
        </Disclosure>
      )}
    </div>
  );
}
