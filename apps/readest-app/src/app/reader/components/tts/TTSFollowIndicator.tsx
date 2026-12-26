'use client';

import React from 'react';
import clsx from 'clsx';
import { IoVolumeHigh, IoSync } from 'react-icons/io5';
import { useTranslation } from '@/hooks/useTranslation';

export type TtsSyncStatus =
  | 'idle'
  | 'following'
  | 'syncing'
  | 'decoupled'
  | 'paused'
  | 'unsupported';

interface TTSFollowIndicatorProps {
  status: TtsSyncStatus;
  /** Re-engage following. Only wired through on the decoupled (action) state. */
  onResume?: () => void;
  className?: string;
}

const PILL_BASE =
  'eink-bordered inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium leading-none whitespace-nowrap';

const TTSFollowIndicator: React.FC<TTSFollowIndicatorProps> = ({ status, onResume, className }) => {
  const _ = useTranslation();

  // Never nag: idle has nothing to follow, unsupported (fixed-layout) can never
  // engage. Both render null rather than a placeholder.
  if (status === 'idle' || status === 'unsupported') return null;

  if (status === 'decoupled') {
    // The only actionable state — the whole pill is the button. touch-target
    // extends the hit area to 44px on mobile without growing the rendered pill.
    return (
      <button
        type='button'
        aria-label={_('Resume audio')}
        onClick={onResume}
        className={clsx(
          PILL_BASE,
          'touch-target',
          'bg-base-200 text-base-content transition-colors hover:bg-base-300',
          'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-base-content/15',
          className,
        )}
      >
        <IoSync className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
        <span>{_('Resume audio')}</span>
      </button>
    );
  }

  // following / syncing: a filled, non-interactive status pill. syncing adds the
  // loading-dots affordance while a cross-section re-extract is in flight.
  return (
    <div
      role='status'
      aria-live='polite'
      className={clsx(PILL_BASE, 'not-eink:bg-base-content/10 text-base-content', className)}
    >
      {status === 'syncing' ? (
        <span
          className='loading loading-dots loading-xs shrink-0'
          aria-hidden='true'
          data-testid='tts-follow-syncing'
        />
      ) : (
        <IoVolumeHigh className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
      )}
      <span>{_('Following audio')}</span>
    </div>
  );
};

export default TTSFollowIndicator;
