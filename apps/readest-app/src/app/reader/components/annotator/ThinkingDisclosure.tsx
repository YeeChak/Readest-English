import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import '@/styles/fluid-motion.css';

interface Props {
  reasoning: string;
  active: boolean;
  className?: string;
}

export default function ThinkingDisclosure(props: Props) {
  // Clearing reasoning between requests also resets the timer and manual choice.
  return props.reasoning.trim() ? <ThinkingPanel {...props} /> : null;
}

function ThinkingPanel({ reasoning, active, className = '' }: Props) {
  const _ = useTranslation();
  const [manual, setManual] = useState<boolean>();
  const expanded = manual ?? active;
  const [seconds, setSeconds] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (active && expanded && follow.current && body.current)
      body.current.scrollTop = body.current.scrollHeight;
  }, [active, expanded, reasoning]);

  return (
    <div className={`rf-thinking eink-bordered rounded-xl text-xs ${className}`}>
      <button
        type='button'
        className='flex w-full items-center gap-2 px-3 py-2 text-start font-medium tabular-nums'
        aria-expanded={expanded}
        onClick={() => setManual(!expanded)}
      >
        {active && (
          <span aria-hidden='true' className='size-1.5 animate-pulse rounded-full bg-current' />
        )}
        {active
          ? _('Thinking… {{seconds}}s', { seconds: seconds || '<1' })
          : seconds
            ? _('Thought for {{seconds}}s', { seconds })
            : _('Reasoning process')}
        <svg
          aria-hidden='true'
          viewBox='0 0 16 16'
          className={`ms-auto size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
        >
          <path d='m4 6 4 4 4-4' fill='none' stroke='currentColor' strokeWidth='1.5' />
        </svg>
      </button>
      <div className='rf-reveal' aria-hidden={!expanded}>
        <div>
          <div
            ref={body}
            dir='auto'
            className='max-h-36 overflow-y-auto overscroll-contain px-3 pb-2 text-xs leading-relaxed whitespace-pre-wrap opacity-75 [overflow-wrap:anywhere]'
            onScroll={({ currentTarget: el }) => {
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
            }}
          >
            {reasoning}
          </div>
        </div>
      </div>
    </div>
  );
}
