import { useLayoutEffect, useState, type RefObject } from 'react';

export const inkTime = (ms: number) => `calc(${ms}ms / var(--rf-sa-speed))`;

export type InkStep = {
  order: number;
  role: string;
  delay: number;
  duration: number;
};

type Flash = {
  x: number;
  y: number;
  width: number;
  height: number;
  delay: number;
  duration: number;
};
type Stroke = {
  d: string;
  color: string;
  weight: number;
  delay: number;
  duration: number;
};

// Use the browser's actual line fragments. Scaling one background image to the
// width of every line changes the wave frequency and draws all lines at once.
function measureInk(stage: HTMLElement, steps: InkStep[]) {
  const origin = stage.getBoundingClientRect();
  const strokes: (Stroke | Flash)[] = [];
  const circled = new Set<string>();
  for (const step of steps) {
    const span = stage.querySelector<HTMLElement>(`[data-ink="${step.order}"] > .rf-sa-body`);
    if (!span) continue;
    // Preserved spaces and nested inline spans can split one visual line
    // into several client rects. A single stroke avoids dark seams at joins.
    const lines: DOMRect[] = [];
    for (const r of span.getClientRects()) {
      if (r.width <= 0 || r.height <= 0) continue;
      const last = lines.at(-1);
      if (
        last &&
        Math.abs(last.bottom - r.bottom) < 1 &&
        r.left <= last.right + 1 &&
        r.right >= last.left - 1
      ) {
        const x = Math.min(last.left, r.left);
        lines[lines.length - 1] = new DOMRect(
          x,
          last.top,
          Math.max(last.right, r.right) - x,
          last.height,
        );
      } else lines.push(r);
    }
    if (!lines.length) continue;
    const { role, delay, duration } = step;
    const color = role === 'adverbial' ? 'modifier' : role;
    const oval = (r: DOMRect) => {
      const key = [Math.round(r.left), Math.round(r.top)].join('-');
      if (circled.has(key)) return;
      circled.add(key);
      const x = r.left - origin.left - 3,
        y = r.top - origin.top - 3;
      const w = r.width + 6,
        h = r.height + 6;
      // Two offset passes: the second finishes the loop without thickening
      // the whole contour. Control points stay in the spaces around the word.
      strokes.push(
        {
          color: 'connector',
          weight: 1.7,
          delay,
          duration: 760,
          d: `M${x + w * 0.62} ${y} C${x - w * 0.14} ${y - 2} ${x - w * 0.18} ${y + h + 2} ${x + w * 0.5} ${y + h} C${x + w * 1.19} ${y + h - 1} ${x + w * 1.16} ${y - 1} ${x + w * 0.5} ${y}`,
        },
        {
          color: 'connector',
          weight: 1,
          delay: delay + 100,
          duration: 760,
          d: `M${x + w * 0.45} ${y + 1} C${x - w * 0.15} ${y + 2} ${x - w * 0.12} ${y + h - 1} ${x + w * 0.52} ${y + h - 1} S${x + w * 1.15} ${y - 2} ${x + w * 0.42} ${y}`,
        },
      );
    };
    if (role === 'connector' && lines.length === 1) {
      oval(lines[0]!);
      continue;
    }
    const cue = span.querySelector(':scope > .rf-lead');
    if (cue && cue.getClientRects().length === 1) oval(cue.getBoundingClientRect());
    const length = lines.reduce((n, r) => n + r.width, 0);
    if (role === 'clause') {
      // Briefly deepen the persistent inline tint for the current clause.
      for (const r of lines)
        strokes.push({
          x: r.left - origin.left - 1,
          y: r.top - origin.top - 1,
          width: r.width + 2,
          height: r.height + 2,
          delay,
          duration: duration + 160,
        });
      continue;
    }
    if (role === 'adverbial') {
      const first = lines[0]!,
        last = lines[lines.length - 1]!;
      const bracket = (r: DOMRect, side: 1 | -1) => {
        const x = (side === 1 ? r.left : r.right) - origin.left;
        const top = r.top - origin.top - 1;
        const y = r.bottom - origin.top + 1;
        strokes.push({
          d: `M${x} ${top} Q${x - 6 * side} ${(top + y) / 2} ${x} ${y}`,
          color,
          weight: 1.55,
          delay: delay + (side === 1 ? 0 : duration * 0.55),
          duration: duration * 0.45,
        });
      };
      bracket(first, 1);
      bracket(last, -1);
      continue;
    }
    let elapsed = 0;
    for (const r of lines) {
      const x = r.left - origin.left,
        end = r.right - origin.left;
      const y = r.bottom - origin.top + 2;
      const ms = (duration * r.width) / length;
      const add = (d: string, weight = 1.8) =>
        strokes.push({ d, color, weight, delay: delay + elapsed, duration: ms });
      if (role === 'predicate') {
        const count = Math.max(1, Math.round(r.width / 8));
        const half = r.width / (count * 2);
        add(`M${x} ${y} ` + `q${half / 2} -2.35 ${half} 0 t${half} 0 `.repeat(count), 1.45);
      } else if (role === 'object') {
        const half = ms / 2;
        strokes.push(
          { d: `M${x} ${y} H${end}`, color, weight: 1.5, delay: delay + elapsed, duration: half },
          {
            d: `M${end} ${y + 3} H${x}`,
            color,
            weight: 1.5,
            delay: delay + elapsed + half,
            duration: half,
          },
        );
      } else {
        add(`M${x} ${y} Q${x + r.width * 0.52} ${y + 1.5} ${end} ${y - 0.4}`);
      }
      elapsed += ms;
    }
  }
  return strokes;
}

export function SentenceInk({
  stage,
  steps,
  layout,
}: {
  stage: RefObject<HTMLDivElement | null>;
  steps: InkStep[];
  layout: string;
}) {
  const [paths, setPaths] = useState<(Stroke | Flash)[]>([]);
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node || !steps.length) return;
    const measure = () => setPaths(measureInk(node, steps));
    measure();
    let width = node.offsetWidth,
      height = node.offsetHeight;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (width === node.offsetWidth && height === node.offsetHeight) return;
            width = node.offsetWidth;
            height = node.offsetHeight;
            measure();
          });
    observer?.observe(node);
    document.fonts?.addEventListener('loadingdone', measure);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [stage, steps, layout]);
  return (
    <svg className='rf-sa-ink' aria-hidden='true'>
      {paths.map((mark, i) => {
        const style = {
          animationDelay: inkTime(mark.delay),
          animationDuration: inkTime(mark.duration),
        };
        return 'd' in mark ? (
          <path
            key={i}
            d={mark.d}
            pathLength='1'
            data-role={mark.color}
            data-overdraw={mark.color === 'connector' && mark.weight === 1}
            stroke={`var(--rf-sa-${mark.color})`}
            strokeWidth={mark.weight}
            style={style}
          />
        ) : (
          <rect
            key={i}
            x={mark.x}
            y={mark.y}
            width={mark.width}
            height={mark.height}
            rx='3'
            style={style}
          />
        );
      })}
    </svg>
  );
}
