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
const CURL_FLICK_SPEED = 0.3;
const CURL_FLICK_DISTANCE_PX = 15;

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

// A fast out-and-back can fit entirely inside one velocity window. Its average
// still points forward. Check the last meaningful leg, ignoring release jitter.
const reversedCurlFlick = ({ releaseSamples }: DragState) => {
  const end = releaseSamples.at(-1);
  if (!end) return false;
  for (let i = releaseSamples.length - 2; i >= 0; i--) {
    const sample = releaseSamples[i]!;
    const elapsed = end.time - sample.time;
    if (elapsed > RELEASE_VELOCITY_WINDOW_MS) break;
    const retreat = sample.distance - end.distance;
    if (Math.abs(retreat) < CURL_FLICK_DISTANCE_PX) continue;
    return retreat > CURL_FLICK_SPEED * elapsed;
  }
  return false;
};

export const resolveDragRelease = (state: DragState, detail: TouchDetail, rtl: boolean) => {
  const signed = dragDistance(state, detail.deltaX, rtl);
  const releaseVelocity = getReleaseVelocity(state);
  const releaseProgress = Math.max(0, Math.min(1, signed / state.releaseWidth));
  if (state.style === 'curl') {
    // A curl can start at the edge on 1px of motion. Only a horizontal flick
    // still heading into the turn can commit a sheet short of halfway.
    const flick =
      signed >= CURL_FLICK_DISTANCE_PX &&
      signed > Math.abs(detail.deltaY) &&
      signed / (detail.deltaT || 1) > CURL_FLICK_SPEED &&
      releaseVelocity >= -CURL_FLICK_SPEED &&
      !reversedCurlFlick(state);
    return { commit: releaseProgress > 0.5 || flick, releaseVelocity };
  }
  // Slide and push project the release velocity forward over a short
  // horizon: distance and speed contribute continuously instead of
  // crossing two independent hard thresholds.
  const projectedProgress =
    releaseProgress + (releaseVelocity * SLIDE_RELEASE_PROJECTION_MS) / state.releaseWidth;
  return { commit: projectedProgress > 0.5, releaseVelocity };
};
