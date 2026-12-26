import { useEffect, useState } from 'react';
import { formatCountdown } from '@/utils/time';
import { startVisibleInterval } from '@/app/reader/hooks/useCurrentTime';

// Live M:SS label for an armed sleep timer; empty string when no timer.
export const useCountdownLabel = (timeoutTimestamp: number) => {
  const [label, setLabel] = useState('');
  useEffect(() => {
    if (!timeoutTimestamp) {
      setLabel('');
      return;
    }
    const tick = () =>
      setLabel(timeoutTimestamp > Date.now() ? formatCountdown(timeoutTimestamp - Date.now()) : '');
    return startVisibleInterval(tick, 1000, true);
  }, [timeoutTimestamp]);
  return label;
};
