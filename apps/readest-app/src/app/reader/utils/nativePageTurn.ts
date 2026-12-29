import type { Renderer } from '@/types/view';
import { CapturedPageTurn, type CapturedTurnHost, type CapturedTurnStyle } from './capturedTurn';

export interface NativePaperCommand {
  op:
    | 'capture'
    | 'prime'
    | 'abortCapture'
    | 'cover'
    | 'idle'
    | 'start'
    | 'move'
    | 'animate'
    | 'complete'
    | 'cancel'
    | 'finish'
    | 'invalidate'
    | 'dispose';
  owner: number;
  generation: number;
  key?: string;
  requestId?: number;
  turnId?: number;
  released?: boolean;
  destination?: string;
  next?: string;
  previous?: string;
  screenX?: number;
  screenY?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  forward?: boolean;
  rtl?: boolean;
  progress?: number;
  grabY?: number;
  commit?: boolean;
  velocity?: number;
  columns?: number;
  flip?: boolean;
  keepCover?: boolean;
  allowActive?: boolean;
  idleNeighbor?: string;
  idleReplace?: string;
}
export interface NativePaperResult {
  ready?: boolean;
  /** An interrupted, already uploaded preview is still resident on Android. */
  retained?: boolean;
  touchTracked?: boolean;
  cancelled?: boolean;
  coverHeld?: boolean;
  canPipelineCapture?: boolean;
  canStageSpread?: boolean;
  canPrepareAhead?: boolean;
  deferNavigation?: boolean;
  keys?: string[];
}
type Rect = { x: number; y: number; width: number; height: number };
type SwipeContact = { screenX: number; screenY: number; rtl: boolean };
type SwipeSource =
  | { key: string; rect: Rect }
  | { downTime: number; acceptsContact?: () => boolean };
type Session = { id: number; forward: boolean; released: boolean; progress: number; grabY: number };
type Scene = {
  session: Session;
  forward: boolean;
  navigated: boolean;
  started: boolean;
  touchTracked: boolean;
  /** Native can take a capture while this scene settles. */
  canPipelineCapture: boolean;
  deferNavigation?: boolean;
  deferredDestination?: string;
  /** A native drag settling onto a known, static sheet. */
  staticDestination?: string;
  /** Outcome of an interrupted, same-turn lookahead after the viewport is restored. */
  handoff?: Promise<void>;
};
// The native scene outlives a page reload. Start each page load at its own
// owner, or a reloaded reader inherits the old page's generation and every
// capture is refused. Kept within a 32-bit Int for the Kotlin side.
let nextOwner = Math.floor(Math.random() * 0x40000000);
let nativeOwner: NativePageTurn | null = null;
// Android's maxResidentPages may be lower. Only a five-sheet surface
// offers speculative replacement, protecting the visible and adjacent pages.
const MAX_NATIVE_SHEETS = 5;

/** Android and iOS own pixels, texture residency, finger tracking and frame delivery.
 * The web side only prepares page positions and commits reading progress. */
export class NativePageTurn extends CapturedPageTurn {
  #owner = ++nextOwner;
  #generation = 0;
  // Remember the bookmark drawn on each sheet, including an absent ribbon.
  // An interrupted preview can restore the live page before capture returns.
  #pages = new Map<string, boolean | undefined>();
  #committedPage?: string;
  #pageUnderToolbar?: string;
  #copying = new Map<number, string>();
  #dead = false;
  #session: Session | null = null;
  #scene: Scene | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #warming: Promise<boolean> | null = null;
  #warmingCurrentKey: string | null = null;
  #warmingKey: string | null = null;
  #warmingDelta: number | null = null;
  #warmingStopAfterKey: string | null = null;
  #warmingHandoffToTurnId: number | null = null;
  #abort: AbortController | null = null;
  #lookaheadAbort: AbortController | null = null;
  #moveRaf = 0;
  #request = 0;
  #turn = 0;
  #frozenHost: HTMLElement | null = null;
  #cancellations = new Set<Promise<unknown>>();
  #invalidations: Promise<unknown> = Promise.resolve();
  #invalidationHeld = false;
  #restoring = false;
  #touchRetained = false;
  #coverHeld = false;
  #lastForward = true;
  #canPrepareAhead = false;
  #stopStatus?: () => void;

  constructor(
    private host: CapturedTurnHost,
    private native: {
      renderer: Renderer;
      enabled: () => boolean;
      canWarmAfterSettle?: () => boolean;
      call: (command: NativePaperCommand) => Promise<NativePaperResult>;
    },
  ) {
    super(host);
  }

  /** Require Curl, an enabled native layout, and page identities. Without
   * previews (fixed layout), each new page is captured after navigating under the cover. */
  #eligible(style: CapturedTurnStyle) {
    return style === 'curl' && this.native.enabled() && !!this.native.renderer.getPageTurnKey;
  }
  /** Report whether this turn uses the native queue rather than captured-page fallback. */
  canQueueNativeTurn(style: CapturedTurnStyle | null) {
    return style !== null && this.#eligible(style);
  }
  // Only one start, settle or handoff can run on #queue at a time. A late
  // bridge callback must not hold all subsequent gestures behind that step.
  #call(args: Omit<NativePaperCommand, 'owner' | 'generation'>) {
    const command = { ...args, owner: this.#owner, generation: this.#generation };
    const { op } = command;
    if (this.#dead || (op !== 'start' && op !== 'animate' && op !== 'finish')) {
      return this.native.call(command);
    }
    const status = (
      window as Window & {
        readestPaperStatus?: EventTarget & { postMessage: (key: string) => void };
      }
    ).readestPaperStatus;
    if (!status?.addEventListener || !status.removeEventListener) return this.native.call(command);

    command.requestId = ++this.#request;
    const reply = this.native.call(command);
    // This is a read-only query, never a retry or a synthetic success. Android
    // may have already drawn the frame and retired its native request timer.
    const delay = op === 'animate' ? 240 : op === 'finish' ? 120 : 80;
    let cleanup: () => void;
    const receipt = new Promise<NativePaperResult>((resolve) => {
      let listener: EventListener | undefined;
      const timer = setTimeout(() => {
        const ticket = [
          command.owner,
          command.generation,
          command.turnId,
          op,
          command.requestId,
        ].join('/');
        listener = (event) => {
          try {
            const message = JSON.parse((event as MessageEvent<string>).data);
            const result = message?.result;
            if (
              message?.ticket === ticket &&
              result &&
              typeof result === 'object' &&
              !Array.isArray(result) &&
              Object.values(result).every((v) => typeof v === 'boolean')
            )
              resolve(result);
          } catch {
            // A malformed or unrelated response cannot release the queue.
          }
        };
        try {
          status.addEventListener('message', listener);
          status.postMessage(ticket);
        } catch {
          // Detached WebView. The original command still owns completion.
        }
      }, delay);
      cleanup = () => {
        clearTimeout(timer);
        this.#stopStatus = undefined;
        try {
          if (listener) status.removeEventListener('message', listener);
        } catch {
          // A torn-down WebView cannot invalidate an already received reply.
        }
      };
      this.#stopStatus = () => resolve({ ready: false, cancelled: true });
    });
    return Promise.race([reply, receipt]).finally(() => cleanup());
  }
  /** Read the current content bounds, rejecting empty capture regions. */
  #rect(): Rect | null {
    const rect = this.host.getContentRect();
    return rect && rect.width > 0 && rect.height > 0
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      : null;
  }
  /** Resolve a page identity within the current paginator layout. */
  #key(delta = 0) {
    return this.native.renderer.getPageTurnKey?.(delta) ?? null;
  }
  /** Reject capture after disposal or while the host blocks interaction. */
  #allowed() {
    return !this.#dead && this.host.isCaptureAllowed?.() !== false;
  }
  /** Commit the reading position; the attribute makes the host wait for the whole navigation. */
  async #navigate(forward: boolean) {
    this.native.renderer.setAttribute('data-native-paper-commit', '');
    try {
      await this.host.navigate(forward);
    } finally {
      this.native.renderer.removeAttribute('data-native-paper-commit');
    }
  }
  /** Invalidate the previous reader's native page identities before taking ownership. */
  #claim() {
    if (nativeOwner && nativeOwner !== this) nativeOwner.invalidateNativePages();
    nativeOwner = this;
  }
  /** Hide the turning cell's WebView once the native sheet covers it at `start`. */
  #freezeWebView() {
    if (this.#frozenHost) return;
    const host = this.host.getHostElement?.();
    if (!host) return;
    this.#frozenHost = host;
    host.dataset['nativeTurnFrozen'] = 'true';
  }
  /** Restore the turning cell's WebView before navigation commits and cover removal. */
  #thawWebView() {
    const host = this.#frozenHost ?? this.host.getHostElement?.();
    if (!host) return;
    this.#frozenHost = null;
    delete host.dataset['nativeTurnFrozen'];
  }
  /** A queued turn may inherit the cover, but never an old WebView freeze. */
  #releaseOrphanCover(lower: boolean) {
    if (this.#scene) return;
    this.#thawWebView();
    if (!lower || !this.#coverHeld || this.#warming) return;
    this.#coverHeld = false;
    return this.#call({ op: 'idle' }).catch(() => {});
  }
  /** Abort idle previews so input can restore and use the live paginator.
   * Already-uploaded resident keys are kept in sync with native `result.keys`. */
  #stopWarm() {
    if (this.#abort && !this.#abort.signal.aborted) {
      this.#abort.abort();
    }
  }

  /** Capture one keyed native texture, restoring temporary host chrome after completion. */
  async #capture(
    key: string,
    rect: Rect,
    signal?: AbortSignal,
    allowActive = false,
    projection?: { turnId: number } | { idleNeighbor: string; idleReplace?: string },
  ) {
    await this.#invalidations;
    if (this.#pages.has(key)) return true;
    if (!this.#allowed() || signal?.aborted) return false;
    const generation = this.#generation;
    const requestId = ++this.#request;
    this.#copying.set(requestId, key);
    const scene = allowActive && this.#scene?.staticDestination ? this.#scene : null;
    let retained: Promise<boolean> | undefined;
    let finishCopy: (() => void) | undefined;
    const cancel = () => {
      // Input restores the live page synchronously. An upload can already
      // have finished on Android while its reply is still crossing the bridge.
      const interrupted = !projection && scene && this.#scene === scene && this.#touchRetained;
      const ack = this.#call({
        op: 'abortCapture',
        requestId,
        ...(interrupted ? { key, turnId: scene.session.id } : {}),
      }).then(
        (reply) => reply.retained === true,
        () => false,
      );
      if (interrupted) {
        retained = ack;
        const copy = new Promise<void>((resolve) => {
          finishCopy = resolve;
        });
        scene.handoff = ack.then((kept) => (kept ? copy : undefined));
      }
      this.#cancellations.add(ack);
      void ack.finally(() => this.#cancellations.delete(ack));
    };
    signal?.addEventListener('abort', cancel, { once: true });
    let restore: void | (() => void | Promise<void>) | null = null;
    try {
      restore = await this.host.preparePixelCapture?.();
      if (signal?.aborted || generation !== this.#generation || !this.#allowed()) return false;
      const columns = this.host.getColumnCount?.() ?? 1;
      const host = this.host.getHostElement();
      const ribbon = host ? !!host.querySelector('.ribbon') : undefined;
      const result = await this.#call({
        op: 'capture',
        key,
        requestId,
        columns,
        ...rect,
        ...(allowActive ? { allowActive: true } : {}),
        ...projection,
      });
      signal?.removeEventListener('abort', cancel);
      // Even if this capture was aborted mid-flight, an upload that already completed on
      // native may have evicted an older texture, so drop what native no longer holds.
      // The list alone never adds a page back. In particular it cannot restore
      // a stale current page that refreshCurrentPage already discarded.
      if (generation === this.#generation && result.keys && !this.#invalidationHeld) {
        const resident = new Set(result.keys);
        for (const page of this.#pages.keys()) if (!resident.has(page)) this.#pages.delete(page);
      }
      if (signal?.aborted) {
        // The abort acknowledgement and the original upload must both agree.
        // Recheck the scene after the await, before adding any resident key.
        if (!retained || result.ready !== true || !result.keys?.includes(key)) return false;
        if (
          !(await retained) ||
          this.#scene !== scene ||
          this.#invalidationHeld ||
          this.host.isPreviewAllowed?.() === false
        )
          return false;
      }
      if (generation !== this.#generation || !this.#allowed() || result.ready === false)
        return false;
      this.#canPrepareAhead = result.canPrepareAhead === true;
      this.#pages.set(key, signal?.aborted ? undefined : ribbon);
      while (this.#pages.size > MAX_NATIVE_SHEETS)
        this.#pages.delete(this.#pages.keys().next().value!);
      return true;
    } finally {
      if (finishCopy && scene) {
        scene.handoff = undefined;
        finishCopy();
      }
      this.#copying.delete(requestId);
      signal?.removeEventListener('abort', cancel);
      await restore?.();
    }
  }

  /** The paginator checks shared spreads at an appended document or a trimmed end. */
  isBeyondCapturedPages(doc: Document | null): boolean {
    return (
      this.native.renderer.isBeyondPageTurns?.(doc, [
        ...this.#pages.keys(),
        ...this.#copying.values(),
      ]) === true
    );
  }

  override get active() {
    return !!this.#scene || super.active;
  }

  /** The Android DOWN notification can beat the iframe touchstart. It may
   * offer existing textures only, without retaining a touch or moving the book. */
  offerCachedSwipe(contact: SwipeContact, downTime: number, acceptsContact?: () => boolean) {
    if (
      nativeOwner !== this ||
      this.#touchRetained ||
      this.#scene ||
      this.#session ||
      this.#warming ||
      this.#restoring ||
      this.#pages.size < 2 ||
      !this.#eligible('curl')
    )
      return;
    this.#primeSwipe(contact, { downTime, acceptsContact });
  }

  /** Allow one Android contact to show an already cached curl before the
   * move crosses the bridge. This never captures, queues or commits a turn. */
  #primeSwipe(contact: SwipeContact, source: SwipeSource) {
    const renderer = this.native.renderer;
    if (
      this.#pageUnderToolbar ||
      !renderer.previewPage ||
      this.#invalidationHeld ||
      this.#coverHeld ||
      this.#pages.size < 2 ||
      this.host.isPreviewAllowed?.() === false
    )
      return;
    const columns = this.host.getColumnCount?.() ?? 1;
    if (columns === 1 && this.host.isPageFlip?.()) return;
    const channel = (
      window as Window & { readestPaperPreview?: { postMessage: (message: string) => void } }
    ).readestPaperPreview;
    // A native DOWN has no queued fallback. Don't hit-test the WebView or
    // ask the paginator for geometry until a hint can actually be delivered.
    const early = 'downTime' in source;
    if (early && (!channel || !this.#allowed() || source.acceptsContact?.() === false)) return;
    const spread = renderer.getPageTurnKeys?.();
    const key = early ? (spread ? spread[1] : this.#key()) : source.key;
    if (!key || !this.#pages.has(key)) return;
    if (spread && spread[1] !== key) return;
    const resident = (delta: number) => {
      const page = spread ? spread[delta + 1] : this.#key(delta);
      return page && page !== key && this.#pages.has(page) ? page : undefined;
    };
    const previous = renderer.atStart ? undefined : resident(-1);
    const next = renderer.atEnd ? undefined : resident(1);
    if (!previous && !next) return;
    const rect = early ? this.#rect() : source.rect;
    if (!rect) return;
    const offer = {
      turnId: this.#turn + 1,
      key,
      previous,
      next,
      columns,
      ...rect,
      ...contact,
    };
    // The WebView can deliver this one-way hint directly to its UI thread.
    // Capture, drag ownership and navigation still require the normal bridge.
    if (channel) {
      const downTime = early ? source.downTime : undefined;
      try {
        channel.postMessage(
          JSON.stringify({ ...offer, owner: this.#owner, generation: this.#generation, downTime }),
        );
        return;
      } catch {
        // The WebView may be detaching. The ordinary bridge is still safe.
      }
    }
    // Only the ordinary DOM contact may fall back to a queued bridge command.
    if (!early) void this.#call({ op: 'prime', ...offer }).catch(() => {});
  }

  /** A cancelled preview can still be restoring the live page under its cover. */
  get retiringPreparation() {
    return this.#abort?.signal.aborted ? this.#warming : null;
  }

  // Reuse the existing idle scheduler after a drag. Missing immediate pages
  // still need the first available paint, even when the native cache is full.
  get canDeferPreparation() {
    if (
      !this.#canPrepareAhead ||
      this.#pages.size < MAX_NATIVE_SHEETS ||
      this.#scene ||
      this.#session
    )
      return false;
    const key = this.#key();
    if (!key || !this.#pages.has(key)) return false;
    return [-1, 1].every((delta) => {
      const adjacent = this.#key(delta);
      return !adjacent || this.#pages.has(adjacent);
    });
  }

  /** The toolbar overlays the book. Keep a full clean Android cache read-only
   * until the live controls close. Only a claimed turn may cover them. */
  preserveSheetsOnToolbarChange(visible: boolean) {
    const held = this.#pageUnderToolbar;
    this.#pageUnderToolbar = undefined;
    if (this.#warming || this.#restoring || this.#copying.size || this.#coverHeld) return false;
    if (!visible) return !!held && this.#key() === held && this.#pages.has(held);
    if (
      !this.canDeferPreparation ||
      !this.native.renderer.hasAttribute?.('data-native-paper-buffer') ||
      this.host.isPreviewAllowed?.() === false
    )
      return false;
    this.#pageUnderToolbar = this.#key() ?? undefined;
    return !!this.#pageUnderToolbar;
  }

  // Keep two sheets per direction even after a pause. A full cache may
  // replace only a sheet outside this window, never the other neighbour.
  #idleProjection(delta: number) {
    const { renderer } = this.native;
    if (
      !this.#canPrepareAhead ||
      !renderer.previewPaperAhead ||
      !renderer.hasAttribute?.('data-native-paper-buffer') ||
      (this.host.getColumnCount?.() === 1 && this.host.isPageFlip?.()) ||
      this.host.isPreviewAllowed?.() === false
    )
      return;
    const neighbor = this.#key(delta);
    if (!neighbor || !this.#pages.has(neighbor)) return;
    const target = this.#key(delta * 2);
    if (!target || this.#pages.has(target)) return;
    if (this.#pages.size < MAX_NATIVE_SHEETS) return { neighbor, target };
    const keep = new Set([this.#key(), neighbor, this.#key(-delta), this.#key(-2 * delta)]);
    const replace = Array.from(this.#pages.keys()).find((key) => !keep.has(key));
    return replace ? { neighbor, target, replace } : undefined;
  }

  /** Warm native sheets under a cover without committing navigation. */
  override prepareCapture(
    style: CapturedTurnStyle = 'curl',
    contact?: SwipeContact,
  ): Promise<boolean> {
    if (!this.#eligible(style)) return super.prepareCapture(style);
    this.#claim();
    if (this.#dead || this.#scene || this.#session || this.#pageUnderToolbar)
      return Promise.resolve(false);
    if (this.#warming) return this.#warming;
    const rect = this.#rect();
    const key = this.#key();
    if (!rect || !key || !this.#allowed()) return Promise.resolve(false);
    const currentOnly = this.#touchRetained;
    const primary = this.#lastForward ? 1 : -1;
    const deltas = !currentOnly && this.native.renderer.previewPage ? [primary, -primary] : [];
    const missingAdjacent = deltas.some((delta) => {
      const adjacent = this.#key(delta);
      return !!adjacent && !this.#pages.has(adjacent);
    });
    const spare = () => deltas.some((delta) => this.#idleProjection(delta));
    if (this.#pages.has(key) && !missingAdjacent && !spare()) {
      if (currentOnly && contact) this.#primeSwipe(contact, { key, rect });
      if (!currentOnly) this.native.renderer.resumePaperPreload?.();
      return Promise.resolve(true);
    }
    const abort = new AbortController();
    this.#abort = abort;
    const run = (async () => {
      // The first drag can arrive between DOWN and the current PixelCopy completing.
      // Let it await this copy, then choose its own neighbour, even on a reverse drag.
      this.#warmingCurrentKey = key;
      try {
        if (!(await this.#capture(key, rect, abort.signal))) return false;
      } finally {
        this.#warmingCurrentKey = null;
      }
      if (abort.signal.aborted || this.#touchRetained || this.#warmingHandoffToTurnId !== null)
        return !abort.signal.aborted;
      const toWarm = deltas.filter((delta) => {
        const adjacent = this.#key(delta);
        return !!adjacent && !this.#pages.has(adjacent);
      });
      if (toWarm.length === 0 && !spare()) return true;
      const coverResult = await this.#call({ op: 'cover', key, ...rect });
      if (coverResult.ready === false) return false;
      let covered = true;
      try {
        for (const delta of toWarm) {
          if (abort.signal.aborted || this.#touchRetained || !this.#allowed()) break;
          const adjacent = this.#key(delta);
          if (!adjacent || this.#pages.has(adjacent)) continue;
          this.#warmingKey = adjacent;
          this.#warmingDelta = delta;
          try {
            await this.native.renderer.previewPage!(
              delta > 0,
              () => this.#capture(adjacent, rect, abort.signal),
              abort.signal,
            );
          } finally {
            this.#warmingKey = null;
            this.#warmingDelta = null;
          }
          if (this.#warmingStopAfterKey !== null && this.#warmingStopAfterKey === adjacent) break;
        }
        for (const delta of deltas) {
          if (
            abort.signal.aborted ||
            this.#touchRetained ||
            this.#warmingHandoffToTurnId !== null ||
            !this.#allowed() ||
            this.#key() !== key
          )
            break;
          const candidate = this.#idleProjection(delta);
          if (!candidate) continue;
          const { neighbor, target } = candidate;
          this.#warmingKey = target;
          this.#warmingDelta = delta * 2;
          try {
            await this.native.renderer.previewPaperAhead!(
              delta > 0,
              async () => {
                const live = this.#idleProjection(delta);
                if (this.#key() !== key || live?.target !== target || live.neighbor !== neighbor)
                  return false;
                return this.#capture(target, rect, abort.signal, true, {
                  idleNeighbor: neighbor,
                  idleReplace: live.replace,
                });
              },
              abort.signal,
            );
          } catch {
            // An optional page must not discard the prepared swipe pair.
            break;
          } finally {
            this.#warmingKey = null;
            this.#warmingDelta = null;
          }
        }
      } catch (error) {
        covered = false;
        throw error;
      } finally {
        await Promise.allSettled([...this.#cancellations]);
        const handoffCover =
          covered &&
          this.#warmingHandoffToTurnId !== null &&
          this.#warmingHandoffToTurnId === this.#turn &&
          !this.#invalidationHeld &&
          !this.#dead &&
          this.#allowed() &&
          this.#pages.has(key);
        if (handoffCover) {
          this.#coverHeld = true;
        } else {
          await this.#call({ op: 'idle' });
        }
      }
      // Release the paginator's queued section only after lowering the
      // cover. A gesture taking over the preview still has priority.
      if (
        !abort.signal.aborted &&
        !this.#touchRetained &&
        this.#warmingHandoffToTurnId === null &&
        this.#allowed()
      )
        this.native.renderer.resumePaperPreload?.();
      return !abort.signal.aborted;
    })()
      .catch(() => {
        this.#pages.clear();
        return false;
      })
      .finally(() => {
        if (this.#warming === run) {
          this.#warming = null;
          this.#warmingKey = null;
          this.#warmingDelta = null;
          this.#warmingStopAfterKey = null;
          this.#warmingHandoffToTurnId = null;
        }
        if (this.#abort === abort) this.#abort = null;
        this.#releaseInvalidation();
      });
    this.#warming = run;
    return run;
  }

  /** Return a previewed page to the live paginator on contact. A capture of the
   * current page leaves the viewport alone, so it keeps running. */
  override retainPreparedCapture() {
    this.#touchRetained = true;
    if (this.#warmingKey || this.#scene?.staticDestination) this.#stopWarm();
    super.retainPreparedCapture();
  }
  /** Release touch retention so subsequent idle warm-ups can preview neighbours again. */
  override releasePreparedCapture() {
    this.#touchRetained = false;
    super.releasePreparedCapture();
  }
  /** Cancel incomplete preparation while retaining reusable settled captures. */
  override invalidatePendingPreparedCapture() {
    this.#stopWarm();
    super.invalidatePendingPreparedCapture();
  }
  /** Invalidate preparation and cancel an active scene when interaction becomes blocked. */
  override invalidatePreparedCapture() {
    this.#stopWarm();
    void this.#releaseOrphanCover(true);
    if (this.#scene && !this.#allowed()) {
      this.#lookaheadAbort?.abort();
      // Native `cancel` hides its sheet, so the reader must show again.
      this.#thawWebView();
      void this.#call({ op: 'cancel', turnId: this.#scene.session.id }).catch(() => {});
    }
    super.invalidatePreparedCapture();
  }
  /** BookmarkToggler's effect can run after finish or during the next preview.
   * Only use the committed sheet, never the preview's temporary position. */
  matchesDestinationRibbon(visible: boolean) {
    const key = this.#committedPage;
    if (!key || this.#dead || this.#warmingKey || this.#pages.get(key) !== visible) return false;
    // Post-settle preview starts only after checking the live destination.
    return (this.#scene?.staticDestination === key && !!this.#abort) || this.#key() === key;
  }
  /** Retake the page on screen at the next warm-up. Its pixels changed after its
   * sheet was taken, as when a PDF page draws its sharp layer only once shown. */
  refreshCurrentPage() {
    this.#stopWarm();
    const key = this.#key();
    if (key) this.#pages.delete(key);
  }
  /** Advance the pixel generation and serialize invalidation of resident native textures.
   * Native invalidation lifts the cover and deletes its sheet, so it waits while a warm-up or
   * turn may hold them: the live page under the cover can be parked on a neighbouring page. */
  invalidateNativePages() {
    this.#pageUnderToolbar = undefined;
    this.#committedPage = undefined;
    this.#canPrepareAhead = false;
    this.#abort?.abort();
    this.#lookaheadAbort?.abort();
    this.#generation++;
    this.#pages.clear();
    this.#coverHeld = false;
    this.#invalidationHeld = true;
    this.#releaseInvalidation();
  }
  /** Send the invalidation held back by a warm-up or turn once neither remains. */
  #releaseInvalidation() {
    if (!this.#invalidationHeld || this.#warming || this.#scene || this.#restoring) return;
    this.#invalidationHeld = false;
    this.#pages.clear();
    if (this.#dead) return;
    this.#invalidations = Promise.allSettled([
      this.#invalidations,
      this.#call({ op: 'invalidate' }),
    ]);
  }

  /** Queue a scene, preparing missing sheets and rechecking boundaries before navigation. */
  override beginDrag(
    forward: boolean,
    rtl: boolean,
    style: CapturedTurnStyle = 'curl',
  ): Promise<boolean> {
    if (!this.#eligible(style)) return super.beginDrag(forward, rtl, style);
    this.#claim();
    this.#lastForward = forward;
    // The turn takes over the touch, so warm-ups after it preview neighbours again.
    this.#touchRetained = false;
    if (this.#scene?.staticDestination) this.#stopWarm();
    if (this.#scene && !this.#session)
      void this.#call({ op: 'complete', turnId: this.#scene.session.id }).catch(() => {});
    if (this.#session) void this.endDrag(false).catch(() => {});
    const session: Session = {
      id: ++this.#turn,
      forward,
      released: false,
      progress: 0,
      grabY: 0.5,
    };
    this.#session = session;
    if (this.#warming) {
      const wantedDelta = forward ? 1 : -1;
      this.#warmingHandoffToTurnId = session.id;
      if (this.#warmingKey && this.#warmingDelta === wantedDelta) {
        this.#warmingStopAfterKey = this.#warmingKey;
      } else if (!this.#warmingCurrentKey || this.#warmingCurrentKey !== this.#key()) {
        this.#stopWarm();
      }
    }
    const run = this.#queue.then(async () => {
      await this.#warming;
      if (!this.#allowed()) return false;
      if (forward ? this.native.renderer.atEnd : this.native.renderer.atStart) return false;
      const rect = this.#rect();
      const key = this.#key();
      if (!rect || !key) return false;
      if (this.#pageUnderToolbar) {
        const target = this.#key(forward ? 1 : -1);
        // Never mix a fresh toolbar snapshot into the clean pages.
        if (
          this.#pageUnderToolbar !== key ||
          !this.#pages.has(key) ||
          !target ||
          !this.#pages.has(target)
        )
          this.invalidateNativePages();
      }
      const scene: Scene = {
        session,
        forward,
        navigated: false,
        started: false,
        touchTracked: false,
        canPipelineCapture: false,
      };
      this.#committedPage = undefined;
      this.#scene = scene;
      try {
        await this.host.onBeforeCapture?.('curl');
        let destination = this.#key(forward ? 1 : -1);
        const currentResident = this.#pages.has(key);
        const resident = !!destination && currentResident && this.#pages.has(destination);
        if (!(await this.#capture(key, rect))) return false;
        if (!resident) {
          if (!this.#coverHeld) {
            const covered = await this.#call({ op: 'cover', key, turnId: session.id, ...rect });
            if (covered.ready === false) throw new Error('Native paper ownership changed');
          }
          await this.host.onCovered?.('curl', true);
        }
        if (!this.#allowed()) return false;
        const start = async (target: string) => {
          const { progress: startProgress, grabY: startGrabY } = session;
          const result = await this.#call({
            op: 'start',
            turnId: session.id,
            released: session.released,
            key,
            destination: target,
            forward,
            rtl,
            progress: startProgress,
            grabY: startGrabY,
            columns: this.host.getColumnCount?.() ?? 1,
            flip: this.host.isPageFlip?.() ?? false,
          });
          return { result, startProgress, startGrabY };
        };
        let started: Awaited<ReturnType<typeof start>> | undefined;
        if (destination && !this.#pages.has(destination) && this.native.renderer.previewPage) {
          const target = destination;
          await this.native.renderer.previewPage(forward, async () => {
            const captured = await this.#capture(target, rect);
            // The native cover is opaque and both sheets are ready. Let Android
            // track the finger while previewPage drains its restoring scroll.
            // The queue still waits for restoration before navigation or release.
            if (
              captured &&
              !session.released &&
              this.native.renderer.hasAttribute?.('data-native-paper-buffer') &&
              this.#pages.has(key) &&
              this.#pages.has(target) &&
              !this.#invalidationHeld &&
              this.host.isPreviewAllowed?.() !== false &&
              this.#allowed() &&
              this.#key() === target
            ) {
              started = await start(target);
            }
            return captured;
          });
        }
        if (!destination || !this.#pages.has(destination)) {
          if (started) return false;
          // A not-yet-loaded section is prepared under the native current sheet.
          await this.#navigate(forward);
          scene.navigated = true;
          // A section in the other writing mode names no pages (#7829): its
          // sheet is keyed for this turn only.
          destination = this.#key() ?? `turn:${session.id}`;
          if (destination === key) {
            // A boundary clamp is not a page turn. In particular, do not
            // roll a cancelled no-op forwards or cache a fictitious sheet.
            scene.navigated = false;
            return false;
          }
          await this.#capture(destination, rect);
        }
        if (!destination || !this.#pages.has(destination) || !this.#allowed()) return false;
        const { result, startProgress, startGrabY } = started ?? (await start(destination));
        if (result.ready === false) throw new Error('Native paper scene was not started');
        if (this.#dead || this.#scene !== scene || !this.#allowed()) return false;
        this.#coverHeld = false;
        scene.touchTracked = result.touchTracked === true;
        scene.canPipelineCapture = result.canPipelineCapture === true;
        scene.deferNavigation = result.deferNavigation === true;
        if (scene.deferNavigation && !scene.navigated) scene.deferredDestination = destination;
        // The opaque Android sheet tracks the drag without moving the resident
        // WebView. Hiding its tiles here would force a repaint on the same
        // RenderThread as the first curl frames. Cold or moving pages still freeze.
        // A neighbour miss can recover within this drag. Only reuse the
        // restored viewport if both sheets survived and the paginator still
        // names the same pair. A cold navigation must stay frozen.
        const canWarm =
          scene.deferNavigation &&
          (resident || (currentResident && !session.released && !scene.navigated)) &&
          scene.touchTracked &&
          !scene.canPipelineCapture &&
          this.host.isPreviewAllowed?.() !== false;
        if (canWarm) scene.staticDestination = destination;
        const staticDrag =
          canWarm &&
          (resident ||
            (started &&
              result.canStageSpread &&
              !session.released &&
              !this.#invalidationHeld &&
              this.#pages.has(key) &&
              this.#pages.has(destination) &&
              this.#key() === key &&
              this.#key(forward ? 1 : -1) === destination));
        if (!scene.deferNavigation || (!session.released && !staticDrag)) this.#freezeWebView();
        scene.started = true;
        if (
          !scene.touchTracked &&
          !session.released &&
          (session.progress !== startProgress || session.grabY !== startGrabY)
        ) {
          this.moveDrag(session.progress, session.grabY);
        }
        if (resident) await this.host.onCovered?.('curl', true);
        if (staticDrag && result.canStageSpread && !session.released) {
          void this.#stageSpread(scene, rect).catch(() => {});
        }
        return true;
      } catch (error) {
        await this.#restore(scene);
        throw error;
      } finally {
        if (this.#scene === scene && !this.#allowed()) await this.#restore(scene);
      }
    });
    const failedStart = async () => {
      if (this.#session === session) this.#session = null;
      if (this.#scene?.session === session) await this.#restore(this.#scene);
      await this.#releaseOrphanCover(this.#turn === session.id);
    };
    const ready = run.then(
      async (started) => {
        if (!started) await failedStart();
        return started;
      },
      async (error) => {
        await failedStart();
        throw error;
      },
    );
    this.#queue = ready.catch(() => {});
    return ready;
  }

  /** Coalesce JavaScript drag poses only when native touch tracking is unavailable. */
  override moveDrag(progress: number, grabY: number) {
    const session = this.#session;
    if (!session) {
      super.moveDrag(progress, grabY);
      return;
    }
    session.progress = Math.max(0, Math.min(1, progress));
    session.grabY = grabY;
    const scene = this.#scene;
    if (
      !scene ||
      scene.session !== session ||
      !scene.started ||
      scene.touchTracked ||
      this.#moveRaf
    )
      return;
    this.#moveRaf = requestAnimationFrame(() => {
      this.#moveRaf = 0;
      if (this.#scene === scene)
        void this.#call({
          op: 'move',
          turnId: session.id,
          progress: session.progress,
          grabY: session.grabY,
        }).catch(() => {});
    });
  }

  /** Serialize settlement, commit or roll back navigation, then await native handoff. */
  override endDrag(commit: boolean, velocity = 0): Promise<void> {
    const session = this.#session;
    if (!session) return super.endDrag(commit, velocity);
    session.released = true;
    this.#session = null;
    const run = this.#queue.then(async () => {
      const scene = this.#scene;
      if (!scene || scene.session !== session || this.#dead) {
        await this.#releaseOrphanCover(!this.#session);
        return;
      }
      cancelAnimationFrame(this.#moveRaf);
      this.#moveRaf = 0;
      if (!commit) this.#stopWarm();
      try {
        const settling = this.#call({
          op: 'animate',
          turnId: session.id,
          commit,
          velocity,
          progress: session.progress,
          grabY: session.grabY,
        });
        // Input can already be queued while this scene is still preparing.
        // Shorten that scene's tail too, preserving a visible native animation.
        if (this.#turn > session.id)
          void this.#call({ op: 'complete', turnId: session.id }).catch(() => {});
        // The runtime shader keeps real navigation behind its final frame.
        // A speculative spread must never extend that wait.
        const lookahead =
          commit &&
          !scene.deferNavigation &&
          !scene.navigated &&
          !this.#invalidationHeld &&
          this.#allowed()
            ? this.#lookahead(scene)
            : null;
        // A failed navigation is rethrown below, once the settle has ended.
        void lookahead?.catch(() => {});
        let result: NativePaperResult;
        try {
          result = await settling;
        } catch (error) {
          this.#lookaheadAbort?.abort();
          await lookahead?.catch(() => {});
          throw error;
        }
        this.#stopWarm();
        this.#thawWebView();
        const accepted = commit && !result.cancelled && this.#allowed();
        if (!accepted || this.#invalidationHeld) this.#lookaheadAbort?.abort();
        await lookahead;
        const confirmed = accepted && this.#allowed();
        if (confirmed && !scene.navigated) {
          this.#committedPage = scene.deferredDestination;
          await this.#navigate(scene.forward);
        }
        // A disposed reader keeps the page its settle navigated to.
        if (!confirmed && scene.navigated && !this.#dead) await this.#navigate(!scene.forward);
        // The final reading position is settled. A later presentation error
        // must not undo a committed turn or repeat an already completed rollback.
        scene.navigated = false;
        if (confirmed) {
          this.#lastForward = scene.forward;
          // The final native frame is already opaque. Prepare one more sheet
          // behind it instead of lowering and re-raising the very same cover.
          // This is also the fallback if the speculative sheet wasn't ready.
          const canWarm = () =>
            scene.staticDestination &&
            this.#turn === session.id &&
            !this.#touchRetained &&
            !this.#invalidationHeld &&
            this.native.canWarmAfterSettle?.() &&
            this.#key() === scene.staticDestination &&
            this.#pages.has(scene.staticDestination);
          if (canWarm()) {
            const abort = new AbortController();
            this.#abort = abort;
            try {
              const copied = await this.#captureAhead(scene.forward, abort.signal);
              // previewPage has restored the live spread and drained its scroll.
              // Start the queued chapter while Android releases the cover, saving
              // another round trip and two idle frames before the next contact.
              if (copied && scene.forward && !abort.signal.aborted && canWarm()) {
                try {
                  this.native.renderer.resumePaperPreload?.();
                } catch {
                  // Optional preloading must never undo a committed page turn.
                }
              }
            } finally {
              if (this.#abort === abort) this.#abort = null;
            }
          }
        }
        if (!confirmed) await this.host.onCancelled?.('curl');
        // When another turn is already queued behind this one, keep the native
        // cover up instead of dropping it and re-covering for the next page.
        const keepCover =
          confirmed &&
          !this.#invalidationHeld &&
          this.#allowed() &&
          (this.#turn > session.id || this.#session !== null);
        const finishResult = await this.#call({
          op: 'finish',
          turnId: session.id,
          ...(keepCover ? { keepCover: true } : {}),
        });
        this.#coverHeld = keepCover && !this.#invalidationHeld && finishResult.coverHeld === true;
        // The native cover can be handed off a few ms before its retained
        // upload replies. Keep the scene valid briefly for that reply alone.
        // Never delay restoring the live text, a reverse drag or a new tap.
        if (
          this.#coverHeld &&
          scene.handoff &&
          this.#session?.id === session.id + 1 &&
          this.#session.forward === scene.forward
        ) {
          const handoff = scene.handoff;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 16);
            void handoff.then(() => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
      } catch (error) {
        await this.#restore(scene);
        throw error;
      } finally {
        if (this.#scene === scene) this.#scene = null;
        this.#releaseInvalidation();
      }
    });
    this.#queue = run.catch(() => {});
    return run;
  }

  /** Commit navigation under the settling sheet and optionally capture the
   * page after next, so the next turn starts from resident sheets. A failed
   * capture leaves that page to the next turn; a failed navigation rejects. */
  async #lookahead(scene: Scene) {
    const abort = new AbortController();
    this.#lookaheadAbort = abort;
    const { signal } = abort;
    try {
      // `start` hid the cell's WebView, which would leave nothing to capture.
      this.#thawWebView();
      await this.#navigate(scene.forward);
      scene.navigated = true;
      if (scene.canPipelineCapture) await this.#captureAhead(scene.forward, signal);
    } finally {
      if (this.#lookaheadAbort === abort) this.#lookaheadAbort = null;
    }
  }

  /** Produce the following sheet while the two resident sheets turn. Nothing
   * in the input or commit queues awaits this job. The paginator restores
   * the projected content synchronously on abort, even during an upload. */
  async #stageSpread(scene: Scene, rect: Rect) {
    const { renderer } = this.native;
    if (
      !renderer.previewPaperAhead ||
      !renderer.hasAttribute?.('data-native-paper-buffer') ||
      this.#scene !== scene ||
      this.#turn !== scene.session.id ||
      this.#abort ||
      this.#touchRetained ||
      this.#invalidationHeld ||
      !this.#allowed() ||
      this.host.isPreviewAllowed?.() === false
    )
      return;
    const delta = scene.forward ? 2 : -2;
    const key = this.#key(delta);
    if (!key || this.#pages.has(key)) return;
    const abort = new AbortController();
    this.#abort = abort;
    try {
      await renderer.previewPaperAhead(
        scene.forward,
        async () => {
          if (
            this.#scene !== scene ||
            this.#key(delta) !== key ||
            this.host.isPreviewAllowed?.() === false
          )
            return false;
          return this.#capture(key, rect, abort.signal, true, { turnId: scene.session.id });
        },
        abort.signal,
      );
    } finally {
      if (this.#abort === abort) this.#abort = null;
    }
  }

  /** Optional work under a native cover. Never navigate to fill a missing page. */
  async #captureAhead(forward: boolean, signal: AbortSignal) {
    if (
      signal.aborted ||
      !this.native.renderer.previewPage ||
      this.host.isPreviewAllowed?.() === false
    )
      return;
    const next = this.#key(forward ? 1 : -1);
    if (!next || this.#pages.has(next) || !this.#allowed()) return;
    const rect = this.#rect();
    if (!rect) return;
    const page = await this.native.renderer
      .previewPage(forward, () => this.#capture(next, rect, signal, true), signal)
      .catch(() => null);
    return page?.key === next && page.value;
  }

  /** Roll back a failed cold turn and release its cover without reusing stale texture keys. */
  async #restore(scene: Scene) {
    if (this.#scene !== scene) return;
    this.#stopWarm();
    this.#scene = null;
    // A held cover still carries the turn id that raised it, so native drops
    // this scene's `finish`; it is lowered with `idle` instead.
    const coverHeld = this.#coverHeld;
    this.#coverHeld = false;
    this.#thawWebView();
    this.#restoring = true;
    // A native failure can destroy the EGL context and its whole texture bank.
    this.#committedPage = undefined;
    this.#pages.clear();
    try {
      if (scene.navigated && !this.#dead) await this.#navigate(!scene.forward);
      await this.host.onCancelled?.('curl');
    } finally {
      await this.#call({ op: 'finish', turnId: scene.session.id }).catch(() => {});
      if (coverHeld) await this.#call({ op: 'idle' }).catch(() => {});
      this.#restoring = false;
      this.#releaseInvalidation();
    }
  }

  /** Enqueue a complete tap begin/end pair before subsequent input can overtake it. */
  override async turn(forward: boolean, rtl: boolean, style: CapturedTurnStyle = 'curl') {
    if (!this.#eligible(style)) return super.turn(forward, rtl, style);
    if (this.#dead) return false;
    // Enqueue the whole tap before yielding. A later tap/swipe must follow
    // this begin/end pair rather than cancel its still-preparing session.
    const beginning = this.beginDrag(forward, rtl, style);
    const [started] = await Promise.all([beginning, this.endDrag(true)]);
    return started;
  }

  /** Abort captures and release this reader's native scene and fallback resources. */
  override dispose() {
    if (this.#dead) return;
    this.#dead = true;
    this.#stopStatus?.();
    if (nativeOwner === this) nativeOwner = null;
    this.#abort?.abort();
    this.#lookaheadAbort?.abort();
    cancelAnimationFrame(this.#moveRaf);
    this.#thawWebView();
    this.#pages.clear();
    this.#scene = null;
    this.#session = null;
    void this.#call({ op: 'dispose' }).catch(() => {});
    super.dispose();
  }
}
