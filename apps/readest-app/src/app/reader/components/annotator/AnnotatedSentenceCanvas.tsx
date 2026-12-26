import { type HTMLAttributes, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { SentenceInk, inkTime, type InkStep } from './SentenceInk';
import { useTranslation } from '@/hooks/useTranslation';
import type { SentenceAnalysisResult } from '@/services/ai/unified';

type Structure = Partial<SentenceAnalysisResult['literalStructure']>;
type Clauses = SentenceAnalysisResult['clauses'];
export type Role =
  | 'subject'
  | 'predicate'
  | 'object'
  | 'complement'
  | 'connector'
  | 'adverbial'
  | 'clause'
  | 'main';

type Range = {
  start: number;
  end: number;
  role: Role;
  clauseIndex?: number;
  subordinate: boolean;
};

type Part = Range & {
  text: string;
  children: SentenceNode[];
  depth: number;
  strokeOrder: number;
  pause: boolean;
};
type SentenceNode = { text: string; role?: undefined } | Part;

// Folding hides the entire subtree of a subordinate clause. A literal
// subject or verb inside that subtree cannot keep the trunk visible.
function hasVisibleTrunk(nodes: SentenceNode[], inCore = false): boolean {
  return nodes.some((node) => {
    if (!node.role) return inCore && /[\p{L}\p{N}]/u.test(node.text);
    if (node.subordinate) return false;
    return hasVisibleTrunk(
      node.children,
      inCore || node.role === 'main' || node.role === 'subject' || node.role === 'predicate',
    );
  });
}

// Follow the text with overlapping strokes. Cap the total stagger so a
// long sentence takes about as long to settle as a short one.
export function planInk(tree: SentenceNode[], trunkOnly = false): InkStep[] {
  const parts: Part[] = [];
  const visit = (node: SentenceNode) => {
    if (!node.role || (trunkOnly && node.subordinate)) return;
    if (
      (node.role !== 'main' || node.subordinate) &&
      !node.children.some((child) => child.role === node.role && child.text === node.text)
    )
      parts.push(node);
    node.children.forEach(visit);
  };
  tree.forEach(visit);
  const stagger = Math.min(150, 540 / Math.max(1, parts.length - 1));
  return parts.map((part, i) => ({
    order: part.strokeOrder,
    role: part.subordinate && part.role === 'main' ? 'clause' : part.role,
    duration: 650,
    delay: i * stagger,
  }));
}

type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function computeConnectorArc(stageRect: Rect, childRect: Rect, parentRect: Rect) {
  const { width, height } = stageRect;
  if (width <= 12 || height <= 12 || childRect.width <= 0 || childRect.height <= 0) return null;
  if (parentRect.width <= 0 || parentRect.height <= 0) return null;

  const clampX = (x: number) => Math.max(6, Math.min(x, width - 6));
  const clampY = (y: number) => Math.max(6, Math.min(y, height - 6));
  const center = (rect: Rect) => clampX(rect.left - stageRect.left + rect.width / 2);
  const x1 = center(childRect);
  const y1 = clampY(childRect.top - stageRect.top);
  const x2 = center(parentRect);
  const y2 = clampY(parentRect.top - stageRect.top);
  const distance = Math.hypot(x2 - x1, y2 - y1);
  if (distance < 8) return null;

  const sameLine = Math.abs(y1 - y2) < 8;
  const lift = Math.min(48, 12 + distance * 0.25);
  // Bend vertically aligned spans sideways so the link doesn't double back on itself.
  const bend = x1 + x2 < width ? lift : -lift;
  const cx = sameLine ? (x1 + x2) / 2 : clampX(x2 + bend);
  const cy = clampY(sameLine ? Math.min(y1, y2) - lift : y2 - lift / 2);
  const control = sameLine ? 'Q' : `C${clampX(x1 + bend)} ${clampY(y1 - lift / 2)} `;
  const curvePath = `M${x1} ${y1} ${control}${cx} ${cy} ${x2} ${y2}`;

  // Point the arrow along the final tangent of either Bézier.
  const angle = Math.atan2(cy - y2, cx - x2);
  const wing = (a: number) => `${clampX(x2 + 7 * Math.cos(a))} ${clampY(y2 + 7 * Math.sin(a))}`;
  const arrowPath = `M${wing(angle - 0.5)} L${x2} ${y2} L${wing(angle + 0.5)}`;
  return { curvePath, arrowPath, width, height };
}

export function classifyRole(label: string): Role {
  if (/主句|主干|\b(main|independent|matrix) clause\b/i.test(label)) return 'main';
  if (/连接|引导|connector|conjunction/i.test(label)) return 'connector';
  if (/从句|clause/i.test(label)) return 'clause';
  if (
    /状语|定语|修饰|同位|分词短语|participial phrase|adverbial|attributive|modifier|appositive/i.test(
      label,
    )
  )
    return 'adverbial';
  if (/表语|补语|complement|predicative/i.test(label)) return 'complement';
  if (/主语|subject/i.test(label)) return 'subject';
  if (/谓语|动词|verb|predicate/i.test(label)) return 'predicate';
  if (/宾语|object/i.test(label)) return 'object';
  return 'main';
}

function isSubordinate(clause: Clauses[number]) {
  return clause.parentIndex != null || classifyRole(clause.role) === 'clause';
}

// Match Latin words at both edges so "he" cannot select part of "the".
const wordChar = /[\p{Script=Latin}\p{M}\p{Nd}_]/u;
export function findGrammarMatches(sentence: string, quote: string, allowFragment = false) {
  if (!quote) return [];
  // Match against the source so Unicode case folding cannot shift offsets.
  const escaped = quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped.replace(/\s+/g, '\\s+'), 'giu');
  const matches = Array.from(sentence.matchAll(pattern), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    exact: match[0] === quote,
  }));
  const whole = matches.filter(
    ({ start, end }) =>
      !(wordChar.test(sentence[start - 1] ?? '') && wordChar.test(sentence[start] ?? '')) &&
      !(wordChar.test(sentence[end - 1] ?? '') && wordChar.test(sentence[end] ?? '')),
  );
  // Explicit clause spans can represent subword fragments. Inferred literal
  // roles must never fall back to a partial word.
  return whole.length || !allowFragment ? whole : matches;
}

export function buildAnnotatedTree(
  sentence: string,
  literalStructure?: Structure,
  clauses: Clauses = [],
): SentenceNode[] {
  const ranges: Range[] = [];
  function locate(value: string | undefined, role: Role, clauseIndex?: number) {
    const quote = typeof value === 'string' && value.trim();
    if (!quote) return;
    const parentIndex = clauseIndex == null ? undefined : clauses[clauseIndex]?.parentIndex;
    const parent = ranges.find((r) => parentIndex != null && r.clauseIndex === parentIndex);
    const matches = findGrammarMatches(sentence, quote, clauseIndex != null).filter(
      ({ start, end }) =>
        ranges.every((r) => {
          if (clauseIndex == null && r.clauseIndex == null) return end <= r.start || start >= r.end;
          return clauseIndex == null || start !== r.start || end !== r.end;
        }),
    );
    const inside = matches.filter((m) => parent && m.start >= parent.start && m.end <= parent.end);
    const candidates = inside.length ? inside : matches;
    const match = candidates.find((m) => m.exact) ?? candidates[0];
    if (!match) {
      if (clauseIndex == null && /[/;,]/.test(quote)) {
        const parts = quote.split(/\s*[/;,]\s*/).filter(Boolean);
        if (parts.length >= 2) for (const part of parts) locate(part, role);
      }
      return;
    }
    ranges.push({
      start: match.start,
      end: match.end,
      role,
      clauseIndex,
      subordinate: parentIndex != null || role === 'clause',
    });
  }

  clauses.forEach((c, i) => {
    if (c) locate(c.text, classifyRole(c.role), i);
  });
  locate(literalStructure?.subject, 'subject');
  locate(literalStructure?.verb, 'predicate');
  locate(literalStructure?.object, 'object');

  // Outer ranges come first. A clause can wrap a literal with exactly the same bounds.
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  let next = 0;
  let order = 0;
  let lastClauseStart: number | undefined;
  function slice(start: number, end: number, level: number): SentenceNode[] {
    const parts: SentenceNode[] = [];
    let cursor = start;
    while (next < ranges.length && ranges[next]!.start < end) {
      const range = ranges[next++]!;
      // Crossing ranges cannot be nested. Keep their text in the surrounding slices.
      if (range.start < cursor || range.end > end) continue;
      if (cursor < range.start) parts.push({ text: sentence.slice(cursor, range.start) });
      const pause =
        range.clauseIndex != null && lastClauseStart != null && range.start > lastClauseStart;
      if (range.clauseIndex != null) lastClauseStart = range.start;
      // AI parents sometimes quote only their own fragment, excluding the child.
      let parent = range.clauseIndex;
      let ancestry = 0;
      while (parent != null && ancestry < 3) {
        const clause = clauses[parent];
        if (!clause || !isSubordinate(clause)) break;
        ancestry++;
        parent = clause.parentIndex;
      }
      const nesting = Math.max(ancestry, level + Number(range.subordinate));
      const depth: 1 | 2 | 3 = nesting >= 3 ? 3 : nesting === 2 ? 2 : 1;
      parts.push({
        ...range,
        text: sentence.slice(range.start, range.end),
        pause,
        depth,
        strokeOrder: order++,
        children: slice(range.start, range.end, nesting),
      });
      cursor = range.end;
    }
    if (cursor < end) parts.push({ text: sentence.slice(cursor, end) });
    return parts;
  }
  return slice(0, sentence.length, 0);
}

type Props = {
  sentence: string;
  literalStructure?: Structure;
  clauses?: Clauses;
  loading?: boolean;
  activeClauseIndex?: number;
  focusedRole?: Role;
  onFocusRole?: (role?: Role) => void;
  onShowModels?: () => void;
  onSelectClause?: (index: number | undefined) => void;
  onHoverClause?: (index: number | undefined) => void;
};

function Pause() {
  return (
    <svg className='rf-sl' viewBox='0 0 9 24' aria-hidden>
      <path pathLength='1' d='M8 2Q5 13 1 22' />
    </svg>
  );
}

export function AnnotatedSentenceCanvas(props: Props) {
  const { sentence, literalStructure, clauses, loading } = props;
  const _ = useTranslation();
  const [preview, peek] = useState<number>();
  const [pinned, pin] = useState<number>();
  const controlled = 'activeClauseIndex' in props;
  const [localRole, setLocalRole] = useState<Role>();
  const focusedRole = props.onFocusRole ? props.focusedRole : localRole;
  const activeClauseIndex = focusedRole
    ? undefined
    : controlled
      ? props.activeClauseIndex
      : (preview ?? pinned);
  function focusRole(role?: Role) {
    const next = role === focusedRole ? undefined : role;
    peek(undefined);
    pin(undefined);
    if (props.onFocusRole) props.onFocusRole(next);
    else setLocalRole(next);
  }
  const [trunkRequested, setTrunkOnly] = useState(false);
  const [showSlashes, setShowSlashes] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const tree = useMemo(
    () => buildAnnotatedTree(sentence, literalStructure, clauses),
    [sentence, literalStructure, clauses],
  );
  const canShowTrunk = useMemo(() => hasVisibleTrunk(tree), [tree]);
  const trunkOnly = trunkRequested && canShowTrunk;
  const steps = useMemo(() => planInk(tree, trunkOnly), [tree, trunkOnly]);
  const labels: Record<string, string> = {
    subject: _('Subject', { context: 'grammar' }),
    predicate: _('Verb', { context: 'legend' }),
    object: _('Object'),
    clause: _('Clause', { context: 'legend' }),
  };
  const active = activeClauseIndex == null ? undefined : clauses?.[activeClauseIndex];
  const hasSubordinate = clauses?.some((c) => c && isSubordinate(c));
  const stageRef = useRef<HTMLDivElement>(null);
  const touchInteractionRef = useRef(false);
  const hoveredRef = useRef<number | undefined>(undefined);
  const parentIndex = active?.parentIndex;
  const [arc, setArc] = useState<ReturnType<typeof computeConnectorArc>>(null);

  useEffect(() => {
    const stage = stageRef.current;
    setArc(null);
    if (!stage || activeClauseIndex == null || parentIndex == null) return;

    let frame: number | undefined;
    const schedule = () => {
      if (frame != null) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const child = stage.querySelector(`[data-clause-index="${activeClauseIndex}"]`);
        const parent = stage.querySelector(`[data-clause-index="${parentIndex}"]`);
        if (!child || !parent) return setArc(null);
        setArc(
          computeConnectorArc(
            stage.getBoundingClientRect(),
            child.getBoundingClientRect(),
            parent.getBoundingClientRect(),
          ),
        );
      });
    };
    schedule();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(stage);
    return () => {
      if (frame != null) cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [activeClauseIndex, parentIndex, trunkOnly, showSlashes, sentence]);

  const title = <h3 className='font-semibold'>{_('Sentence Structure')}</h3>;
  const models = props.onShowModels && (
    <button type='button' className='rf-tab-pill eink-bordered' onClick={props.onShowModels}>
      {_('Model')}
    </button>
  );
  if (!literalStructure && !clauses?.length) {
    return (
      <div className='rf-sa-canvas'>
        <div className='rf-sa-heading'>
          {title}
          <div className='flex-1' />
          {models}
        </div>
        <div ref={stageRef} className='rf-sa-stage'>
          <p className='rf-sa-sentence' dir='auto'>
            {sentence}
          </p>
        </div>
        {loading && (
          <div role='status' aria-label={_('Analyzing sentence structure…')}>
            <div className='rf-sa-skel' />
            <div className='rf-sa-skel w-2/3' />
          </div>
        )}
      </div>
    );
  }

  function hover(index?: number) {
    // Browsers can deliver both pointer and compatibility mouse events for one move.
    if (focusedRole || touchInteractionRef.current || hoveredRef.current === index) return;
    hoveredRef.current = index;
    if (!controlled) peek(index);
    props.onHoverClause?.(index);
  }

  function select(index: number) {
    if (focusedRole) focusRole();
    if (!controlled) {
      peek(undefined);
      pin(pinned === index ? undefined : index);
    }
    props.onSelectClause?.(index);
  }

  function leave({ relatedTarget }: React.MouseEvent<HTMLSpanElement>) {
    const next =
      relatedTarget instanceof Element && relatedTarget.closest<HTMLElement>('[data-clause-index]');
    hover(next ? Number(next.dataset['clauseIndex']) : undefined);
  }

  function interactions(index: number, text: string): HTMLAttributes<HTMLSpanElement> {
    return {
      role: 'button',
      tabIndex: 0,
      'aria-label': text,
      'aria-pressed': index === activeClauseIndex,
      onPointerDown: (event) => {
        touchInteractionRef.current = event.pointerType === 'touch';
      },
      onPointerEnter: (event) => {
        touchInteractionRef.current = event.pointerType === 'touch';
        hover(index);
      },
      onPointerLeave: leave,
      onMouseEnter: () => hover(index),
      onMouseLeave: leave,
      onClick: (event) => {
        event.stopPropagation();
        select(index);
      },
      onKeyDown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          select(index);
        } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          const selector = trunkOnly
            ? '[data-clause-index]:not(.rf-cl > .rf-sa-body *)'
            : '[data-clause-index]';
          const spans = Array.from(stageRef.current!.querySelectorAll<HTMLElement>(selector));
          const current = spans.indexOf(event.currentTarget);
          spans[current + (event.key === 'ArrowRight' ? 1 : -1)]?.focus();
        }
      },
    };
  }

  const foldExtras =
    trunkOnly &&
    steps.some((s) => s.role === 'predicate') &&
    steps.some((s) => s.role === 'subject');
  function renderPart(part: SentenceNode, parent?: Role, key?: number): ReactNode {
    if (!part.role) {
      if (foldExtras && (!parent || parent === 'main') && /[\p{L}\p{N}]/u.test(part.text)) {
        return (
          <span key={key} className='rf-fold'>
            <span hidden>{part.text}</span>
          </span>
        );
      }
      return part.text;
    }
    const { clauseIndex: index, role, subordinate, strokeOrder } = part;
    const clause = index == null ? undefined : clauses?.[index];
    const selected = index != null && index === activeClauseIndex;
    const intro = part.children[0];
    const lead =
      role === 'clause' &&
      !intro?.role &&
      intro?.text.match(
        /^(?:as|if|that|when|where|why|how|who|whom|whose|which|what|while|because|although|though|unless|since|before|after|until|whether|once|whereas|even if|even though)\b/i,
      )?.[0];
    const chip = clause && role === 'clause' && !/分词|particip/i.test(clause.role);
    const caption = clause?.role.match(
      /过去分词|现在分词|不定式|动名词|同位语|被动|倒装|省略|结果|原因|目的|时间|条件|让步/,
    )?.[0];
    const delay = steps.find((s) => s.order === strokeOrder)?.delay ?? 0;
    const direct =
      index == null && (role === 'subject' || role === 'predicate' || role === 'object');
    const focused =
      role === focusedRole || (focusedRole === 'clause' && subordinate && role === 'main');

    return (
      <span
        key={`${part.start}-${part.end}-${part.role}-${part.clauseIndex ?? 'lit'}`}
        className={`rf-sa-span rf-role-${role}${subordinate ? ' rf-cl' : ''}`}
        data-ink={strokeOrder}
        data-depth={part.depth}
        data-subordinate={subordinate}
        data-selected={selected}
        data-focused={focused}
        data-clause-index={index}
        {...(index != null && interactions(index, part.text))}
        {...(direct && {
          role: 'button',
          tabIndex: 0,
          'aria-pressed': focused,
          onClick: (event: React.MouseEvent) => {
            event.stopPropagation();
            focusRole(role);
          },
          onKeyDown: (event: React.KeyboardEvent) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              focusRole(role);
            }
          },
        })}
      >
        {showSlashes && part.pause && <Pause />}
        {((trunkOnly && subordinate) || chip) && (
          <span
            key={'chip' + replayKey}
            className='rf-chip rf-pill rf-pill-clause'
            style={{ animationDelay: inkTime(delay) }}
            aria-hidden
            data-label={chip ? clause.role : ''}
          />
        )}
        {!chip && caption && !trunkOnly && (
          <span
            key={'caption' + replayKey}
            className='rf-caption'
            data-label={caption}
            aria-hidden
            style={{ animationDelay: inkTime(delay + 160) }}
          />
        )}
        <span className='rf-sa-body'>
          {part.children.map((child, i) =>
            i === 0 && lead
              ? [
                  <span key='intro' className='rf-lead'>
                    {lead}
                  </span>,
                  child.text.slice(lead.length),
                ]
              : renderPart(child, role, i),
          )}
        </span>
      </span>
    );
  }

  const button = 'rf-tab-pill eink-bordered';
  const legend = (role: Role, text: string) => (
    <button
      type='button'
      aria-pressed={focusedRole === role}
      disabled={!steps.some((s) => s.role === role)}
      onClick={() => focusRole(role)}
    >
      <span className={`rf-role-${role}`}>{text}</span>
    </button>
  );
  return (
    <div className='rf-sa-canvas'>
      <div className='rf-sa-heading'>
        {title}
        <div className='flex-1' />
        {models}
        {steps.length > 0 && (
          <button
            type='button'
            className={button}
            onClick={() => {
              if (focusedRole) focusRole();
              setReplayKey((k) => k + 1);
            }}
          >
            {_('Replay')}
          </button>
        )}
      </div>
      <div ref={stageRef} className='rf-sa-stage'>
        <p
          dir='auto'
          className='rf-sa-sentence'
          data-skeleton={steps.some((step) => step.role === 'predicate' || step.role === 'subject')}
          data-trunk={trunkOnly}
          data-tip-active={!!active || !!focusedRole}
        >
          {tree.map((part, i) => renderPart(part, undefined, i))}
        </p>
        {steps.length > 0 && (
          <SentenceInk
            key={`${replayKey}-${trunkOnly}`}
            stage={stageRef}
            steps={steps}
            layout={String(showSlashes)}
          />
        )}
        {parentIndex != null && arc && (
          <svg
            className='rf-sa-arc-layer'
            aria-hidden='true'
            data-testid='clause-connector-arc'
            viewBox={`0 0 ${arc.width} ${arc.height}`}
          >
            <path pathLength='1' d={arc.curvePath} />
            <path pathLength='1' d={arc.arrowPath} />
          </svg>
        )}
      </div>
      <div className='rf-reveal' aria-hidden={!active}>
        <div>
          {active && (
            <p key={activeClauseIndex} className='rf-sa-note' dir='auto'>
              <strong>{active.role}</strong> · {active.functionNote}
            </p>
          )}
        </div>
      </div>
      <div className='rf-sa-toolbar flex flex-wrap items-center gap-1 text-xs'>
        <div className='rf-sa-legend'>
          {legend('subject', labels['subject']!)}
          {legend('predicate', labels['predicate']!)}
          {legend('object', labels['object']!)}
          {legend('adverbial', _('Modifier'))}
          {legend('clause', labels['clause']!)}
        </div>
        {hasSubordinate && (
          <button
            type='button'
            className={`${button} disabled:opacity-40`}
            disabled={!canShowTrunk}
            aria-pressed={trunkOnly}
            onClick={() => {
              if (focusedRole) focusRole();
              setTrunkOnly(!trunkOnly);
            }}
          >
            {_('Trunk Only')}
          </button>
        )}
        {clauses && clauses.length >= 2 && (
          <button
            type='button'
            className={button}
            aria-pressed={showSlashes}
            onClick={() => setShowSlashes(!showSlashes)}
          >
            {_('Pause Slashes')}
          </button>
        )}
      </div>
    </div>
  );
}

export default AnnotatedSentenceCanvas;
