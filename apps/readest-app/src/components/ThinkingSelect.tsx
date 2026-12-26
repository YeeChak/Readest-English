import { useTranslation } from '@/hooks/useTranslation';
import type { AIThinkingLevel } from '@/services/ai/unified/types';

interface ThinkingSelectProps {
  mode: 'provider' | 'route' | 'compact';
  value?: AIThinkingLevel;
  providerThinking?: AIThinkingLevel;
  onChange: (level?: AIThinkingLevel) => void;
  testId?: string;
}

export default function ThinkingSelect({
  mode,
  value,
  providerThinking,
  onChange,
  testId,
}: ThinkingSelectProps) {
  const _ = useTranslation();
  const labels: Record<AIThinkingLevel, string> = {
    default: _('Default'),
    off: _('Off'),
    minimal: _('Minimal'),
    low: _('Low'),
    medium: _('Medium'),
    high: _('High'),
  };
  const level = labels[providerThinking ?? 'default'];
  const label = mode === 'provider' ? _('Thinking') : _('Thinking Depth');
  return (
    <select
      aria-label={label}
      title={label}
      data-testid={testId}
      className={
        mode === 'compact'
          ? 'rf-tab-pill eink-bordered min-h-8 max-w-full cursor-pointer text-xs text-base-content [field-sizing:content] pointer-coarse:min-h-11'
          : 'eink-bordered select select-sm w-full min-w-0'
      }
      value={value ?? (mode === 'provider' ? 'default' : '')}
      onKeyDown={mode === 'compact' ? (e) => e.stopPropagation() : undefined}
      onChange={(e) => onChange((e.target.value || undefined) as AIThinkingLevel | undefined)}
    >
      {mode !== 'provider' && (
        <option value=''>
          {mode === 'compact'
            ? _('Follow ({{level}})', { level })
            : _('Follow provider ({{level}})', { level })}
        </option>
      )}
      {Object.entries(labels).map(([key, text]) => (
        <option key={key} value={key}>
          {key === 'default' && mode === 'route' ? _('Model default') : text}
        </option>
      ))}
    </select>
  );
}
