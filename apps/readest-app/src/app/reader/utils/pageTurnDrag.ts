import type { NativeTouchEventType } from '@/types/system';
import type { TouchDetail } from '../hooks/useTouchInterceptor';
import type { CapturedTurnStyle } from './capturedTurn';

/** The zoomed page an edge drag turns away from (see isDragPastPanEdge). */
export interface EdgeTurn {
  forward: boolean;
  zoomLevel: number;
  scrollLeft: number;
  scrollTop: number;
}

export interface DragState {
  style: CapturedTurnStyle;
  forward: boolean;
  /** Set when the drag pulled a zoomed page past its edge. */
  edgeTurn: EdgeTurn | null;
  width: number;
  height: number;
  /** The width a release must cross half of to turn (see getPagesWidth). */
  releaseWidth: number;
  /** Finger distance already consumed when a Slide gesture was claimed. */
  visualOriginDistance: number;
  progress: number;
  grabY: number;
  releaseSamples: { distance: number; time: number }[];
  lastMovementTime: number;
  lastDomSampleAt: number;
  nativeStart: NativeTouchEventType | null;
}

const RELEASE_VELOCITY_WINDOW_MS = 90;
const RELEASE_PAUSE_THRESHOLD_MS = 80;
const SLIDE_RELEASE_PROJECTION_MS = 240;

const dragProgress = (state: DragState, signed: number) => {
  // Slide and push start visually flat at the claim point, avoiding a
  // first-frame jump by the distance consumed during gesture recognition.
  // Release intent is calculated separately from the full touchstart-relative
  // distance.
  const visualDistance = state.style !== 'curl' ? signed - state.visualOriginDistance : signed;
  return Math.max(0, Math.min(1, visualDistance / state.width));
};

export const dragDistance = (state: DragState, deltaX: number, rtl: boolean) => {
  const along = rtl ? -deltaX : deltaX;
  return state.forward ? -along : along;
};

export const updateDragSample = (state: DragState, detail: TouchDetail, rtl: boolean) => {
  const distance = dragDistance(state, detail.deltaX, rtl);
  state.progress = dragProgress(state, distance);
  // The fold tilts as the finger strays vertically, curling corners like a
  // real page pinch.
  state.grabY = Math.max(0.05, Math.min(0.95, 0.5 + detail.deltaY / state.height));

  const time = Math.max(0, detail.deltaT);
  const previous = state.releaseSamples.at(-1);
  if (!previous || distance !== previous.distance) state.lastMovementTime = time;
  if (previous?.time === time) {
    previous.distance = distance;
  } else {
    state.releaseSamples.push({ distance, time });
  }

  const cutoff = time - RELEASE_VELOCITY_WINDOW_MS;
  while (state.releaseSamples.length > 2 && state.releaseSamples[1]!.time < cutoff) {
    state.releaseSamples.shift();
  }
};

const getReleaseVelocity = (state: DragState) => {
  const latest = state.releaseSamples.at(-1);
  if (!latest || latest.time - state.lastMovementTime > RELEASE_PAUSE_THRESHOLD_MS) return 0;

  const cutoff = latest.time - RELEASE_VELOCITY_WINDOW_MS;
  const before = state.releaseSamples[0];
  const after = state.releaseSamples.find((sample) => sample.time >= cutoff);
  if (!before || !after) return 0;

  const startTime = Math.max(cutoff, before.time);
  if (latest.time <= startTime) return 0;
  const interval = after.time - before.time;
  const startDistance =
    interval > 0 && startTime > before.time
      ? before.distance +
        ((after.distance - before.distance) * (startTime - before.time)) / interval
      : after.distance;
  return (latest.distance - startDistance) / (latest.time - startTime);
};

export const resolveDragRelease = (state: DragState, detail: TouchDetail, rtl: boolean) => {
  const signed = dragDistance(state, detail.deltaX, rtl);
  const fullGestureVelocity = signed / (detail.deltaT || 1);
  const releaseVelocity = getReleaseVelocity(state);
  // Slide and push project the release velocity forward over a short
  // horizon: distance and speed contribute continuously instead of
  // crossing two independent hard thresholds. Curl preserves the existing
  // whole-gesture 0.3px/ms-or-halfway rule.
  const releaseProgress = Math.max(0, Math.min(1, signed / state.releaseWidth));
  const projectedProgress =
    releaseProgress + (releaseVelocity * SLIDE_RELEASE_PROJECTION_MS) / state.releaseWidth;
  const commit =
    state.style !== 'curl'
      ? projectedProgress > 0.5
      : fullGestureVelocity > 0.3 || releaseProgress > 0.5;
  return { commit, releaseVelocity };
};
