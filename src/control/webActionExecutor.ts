import {
  DeviceAction,
  GestureType,
} from '../model/gestureModels';

/**
 * Pure helper ensuring camera skeleton X aligns identically with <video> CSS mirroring.
 * WebHandLandmarker already transforms lm.x by `mirrorHorizontal ? 1 - lm.x : lm.x`,
 * so HUD rendering must map nx directly without a second inversion.
 */
export function mapNormalizedXToCanvas(
  normalizedX: number,
  offsetX: number,
  drawnWidth: number,
): number {
  return offsetX + normalizedX * drawnWidth;
}

interface AndroidGestoCamBridge {
  executeAction?: (actionName: string, gestureName: string) => boolean;
}

let sharedAudioCtx: AudioContext | null = null;
let sharedBroadcast: BroadcastChannel | null = null;
let audioUnlockHandler: (() => void) | null = null;

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  );
}

export function getActionFeedbackFreq(action: DeviceAction): number {
  switch (action) {
    case DeviceAction.MEDIA_PLAY_PAUSE:
      return 520;
    case DeviceAction.GLOBAL_HOME:
      return 660;
    case DeviceAction.GLOBAL_RECENTS:
      return 580;
    case DeviceAction.GLOBAL_BACK:
      return 420;
    case DeviceAction.TOUCH_SWIPE_LEFT:
      return 740;
    case DeviceAction.TOUCH_SWIPE_RIGHT:
      return 700;
    case DeviceAction.TOUCH_CENTER_TAP:
      return 810;
    default:
      return 620;
  }
}

export function unlockActionFeedbackAudio(): void {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
  } catch {
    // Ignore AudioContext restriction errors
  }
}

function ensureAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || audioUnlockHandler) return;
  const handler = () => {
    audioUnlockHandler = null;
    window.removeEventListener('pointerdown', handler);
    window.removeEventListener('keydown', handler);
    unlockActionFeedbackAudio();
  };
  audioUnlockHandler = handler;
  window.addEventListener('pointerdown', handler, { once: true, passive: true });
  window.addEventListener('keydown', handler, { once: true, passive: true });
}

if (typeof window !== 'undefined') {
  ensureAudioUnlockListeners();
}

function emitFeedbackOscillator(ctx: AudioContext, freq: number): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.06);
  gain.gain.setValueAtTime(0.05, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.085);
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!sharedBroadcast) {
    try {
      sharedBroadcast = new BroadcastChannel('gestocam-actions');
    } catch {
      return null;
    }
  }
  return sharedBroadcast;
}

export function playActionFeedbackTone(action: DeviceAction): void {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return;

  try {
    ensureAudioUnlockListeners();
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    const freq = getActionFeedbackFreq(action);
    if (sharedAudioCtx.state === 'running') {
      emitFeedbackOscillator(sharedAudioCtx, freq);
      return;
    }
    if (sharedAudioCtx.state === 'suspended') {
      const requestedAt = Date.now();
      const ctx = sharedAudioCtx;
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running' && Date.now() - requestedAt < 250) {
            emitFeedbackOscillator(ctx, freq);
          }
        })
        .catch(() => {});
    }
  } catch {
    // Ignore Web Audio restriction errors
  }
}

export function toggleHtmlMediaPlayback(): void {
  if (typeof document === 'undefined') return;
  const mediaEls = document.querySelectorAll<HTMLMediaElement>(
    'video[data-gestocam-media="true"], audio',
  );
  let anyPlayingAfterToggle: boolean | null = null;
  mediaEls.forEach((el) => {
    try {
      if (el.paused) {
        void el.play().catch(() => {});
        anyPlayingAfterToggle = true;
      } else {
        el.pause();
        if (anyPlayingAfterToggle === null) {
          anyPlayingAfterToggle = false;
        }
      }
    } catch {
      // Ignore media playback restrictions
    }
  });

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      const current = navigator.mediaSession.playbackState;
      navigator.mediaSession.playbackState =
        anyPlayingAfterToggle !== null
          ? anyPlayingAfterToggle
            ? 'playing'
            : 'paused'
          : current === 'playing'
            ? 'paused'
            : 'playing';
    } catch {
      // MediaSession optional
    }
  }
}

export function executeBrowserAndBridgeEffects(params: {
  action: DeviceAction;
  gesture: GestureType | null;
  hapticFeedback: boolean;
}): { handledByNativeBridge: boolean } {
  const { action, gesture, hapticFeedback } = params;

  if (hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(45);
    } catch {
      // Desktop browsers ignore vibration
    }
  }

  playActionFeedbackTone(action);

  // Native Android bridge if running inside Android WebView / wrapper
  let handledByNativeBridge = false;
  if (typeof window !== 'undefined') {
    const bridge = (window as unknown as { AndroidGestoCam?: AndroidGestoCamBridge })
      .AndroidGestoCam;
    if (bridge?.executeAction) {
      try {
        handledByNativeBridge = bridge.executeAction(action, gesture ?? '');
      } catch {
        handledByNativeBridge = false;
      }
    }
  }

  // Real browser DOM / Media / Scroll / Broadcast effects
  if (action === DeviceAction.MEDIA_PLAY_PAUSE) {
    toggleHtmlMediaPlayback();
  } else if (action === DeviceAction.GLOBAL_HOME && typeof window !== 'undefined') {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  } else if (action === DeviceAction.TOUCH_SCROLL_DOWN && typeof window !== 'undefined') {
    window.scrollBy({ top: 280, behavior: 'smooth' });
  } else if (action === DeviceAction.TOUCH_SCROLL_UP && typeof window !== 'undefined') {
    window.scrollBy({ top: -280, behavior: 'smooth' });
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('gestocam:action', {
        detail: {
          action,
          gesture,
          timestamp: Date.now(),
        },
      }),
    );
  }

  const bc = getBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({
        type: 'gestocam_action',
        action,
        gesture,
        timestamp: Date.now(),
      });
    } catch {
      // Ignore closed channel
    }
  }

  return { handledByNativeBridge };
}

export async function tryEnterPictureInPicture(
  videoEl: HTMLVideoElement | null,
): Promise<boolean> {
  if (!videoEl || typeof document === 'undefined') return false;
  try {
    if (
      'pictureInPictureEnabled' in document &&
      document.pictureInPictureEnabled &&
      !document.pictureInPictureElement &&
      typeof videoEl.requestPictureInPicture === 'function' &&
      videoEl.readyState >= 1
    ) {
      await videoEl.requestPictureInPicture();
      return true;
    }
  } catch {
    // PiP requires user gesture or supported codec in some browsers
  }
  return false;
}

export async function tryExitPictureInPicture(): Promise<void> {
  if (typeof document === 'undefined') return;
  try {
    if (document.pictureInPictureElement && typeof document.exitPictureInPicture === 'function') {
      await document.exitPictureInPicture();
    }
  } catch {
    // Ignore exit errors
  }
}

export function dispatchWebWandClickAt(
  normX: number,
  normY: number,
  hapticFeedback: boolean,
): { clickedLabel: string | null } {
  if (hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(35);
    } catch {
      // Desktop browsers ignore vibration
    }
  }

  playActionFeedbackTone(DeviceAction.TOUCH_CENTER_TAP);

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { clickedLabel: null };
  }

  const clientX = Math.min(window.innerWidth - 1, Math.max(0, normX * window.innerWidth));
  const clientY = Math.min(window.innerHeight - 1, Math.max(0, normY * window.innerHeight));

  const hitEl = document.elementFromPoint(clientX, clientY);
  const interactiveEl =
    (hitEl?.closest(
      'button, a[href], [role="button"], [role="switch"], [role="slider"], input, select, [tabindex]',
    ) as HTMLElement | null) ?? (hitEl as HTMLElement | null);

  const isDisabled =
    !interactiveEl ||
    interactiveEl.hasAttribute('disabled') ||
    interactiveEl.getAttribute('aria-disabled') === 'true' ||
    (typeof interactiveEl.matches === 'function' && interactiveEl.matches(':disabled'));

  let clickedLabel: string | null = null;
  if (interactiveEl && !isDisabled) {
    clickedLabel =
      interactiveEl.getAttribute('aria-label')?.trim() ||
      interactiveEl.textContent?.trim()?.slice(0, 40) ||
      null;
    try {
      interactiveEl.focus({ preventScroll: true });
    } catch {
      // Ignore unfocusable nodes
    }
    if (interactiveEl.getAttribute('role') === 'slider') {
      interactiveEl.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX,
          clientY,
        }),
      );
    } else {
      interactiveEl.click();
    }
  }

  window.dispatchEvent(
    new CustomEvent('gestocam:wandclick', {
      detail: {
        x: normX,
        y: normY,
        clientX,
        clientY,
        clickedLabel,
        timestamp: Date.now(),
      },
    }),
  );

  return { clickedLabel };
}

export type WandHorizontalNavDirection = 'back' | 'forward';

export const WAND_MIN_HORIZONTAL_NAV_NORM_DX = 0.14;

export function resolveWandHorizontalNavigation(
  startNormX: number,
  startNormY: number,
  endNormX: number,
  endNormY: number,
): WandHorizontalNavDirection | null {
  const dx = endNormX - startNormX;
  const dy = endNormY - startNormY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < WAND_MIN_HORIZONTAL_NAV_NORM_DX || absDx <= absDy * 1.15) {
    return null;
  }
  return dx < 0 ? 'back' : 'forward';
}

interface ActiveWebDragState {
  targetEl: Element | null;
  scrollEl: HTMLElement | null;
  isRangeTarget: boolean;
  startNormX: number;
  startNormY: number;
  lastClientX: number;
  lastClientY: number;
  scrollRemainderX: number;
  scrollRemainderY: number;
}

let activeWebDrag: ActiveWebDragState | null = null;

function findScrollableAncestor(startEl: Element | null): HTMLElement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  let el: HTMLElement | null =
    typeof HTMLElement !== 'undefined' && startEl instanceof HTMLElement ? startEl : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const overflowX = style.overflowX;
    const canScrollY =
      (overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 2;
    const canScrollX =
      (overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2;
    if (canScrollY || canScrollX) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

export function computeTouchDragScrollDelta(dx: number, dy: number): { scrollX: number; scrollY: number } {
  return {
    scrollX: -dx,
    scrollY: -dy,
  };
}

export function accumulateDragScrollStep(
  dx: number,
  dy: number,
  remainderX: number,
  remainderY: number,
): {
  scrollStepX: number;
  scrollStepY: number;
  nextRemainderX: number;
  nextRemainderY: number;
} {
  const raw = computeTouchDragScrollDelta(dx, dy);
  const totalX = remainderX + raw.scrollX;
  const totalY = remainderY + raw.scrollY;
  const scrollStepX = Math.trunc(totalX);
  const scrollStepY = Math.trunc(totalY);
  return {
    scrollStepX,
    scrollStepY,
    nextRemainderX: totalX - scrollStepX,
    nextRemainderY: totalY - scrollStepY,
  };
}

function isInteractiveRangeTarget(el: Element | null): boolean {
  return Boolean(el?.closest('[role="slider"], input[type="range"]'));
}

function dispatchSyntheticPointerAndMouse(
  target: EventTarget | null,
  pointerTypeName: 'pointerdown' | 'pointermove' | 'pointerup',
  mouseTypeName: 'mousedown' | 'mousemove' | 'mouseup',
  clientX: number,
  clientY: number,
  buttons: number,
): void {
  if (!target || typeof window === 'undefined') return;
  try {
    if (typeof PointerEvent !== 'undefined') {
      target.dispatchEvent(
        new PointerEvent(pointerTypeName, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX,
          clientY,
          buttons,
        }),
      );
    }
    if (typeof MouseEvent !== 'undefined') {
      target.dispatchEvent(
        new MouseEvent(mouseTypeName, {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX,
          clientY,
          buttons,
        }),
      );
    }
  } catch {
    // Ignore restricted DOM event dispatch errors
  }
}

export function dispatchWebWandDragPhase(
  phase: 'start' | 'move' | 'end',
  normX: number,
  normY: number,
  hapticFeedback: boolean,
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const clientX = Math.min(window.innerWidth - 1, Math.max(0, normX * window.innerWidth));
  const clientY = Math.min(window.innerHeight - 1, Math.max(0, normY * window.innerHeight));

  if (phase === 'start') {
    if (activeWebDrag) {
      const orphanTarget =
        activeWebDrag.targetEl && activeWebDrag.targetEl.isConnected
          ? activeWebDrag.targetEl
          : null;
      dispatchSyntheticPointerAndMouse(
        orphanTarget,
        'pointerup',
        'mouseup',
        activeWebDrag.lastClientX,
        activeWebDrag.lastClientY,
        0,
      );
      activeWebDrag = null;
    }
    if (hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(20);
      } catch {
        // Ignore unsupported vibrate
      }
    }
    const targetEl = document.elementFromPoint(clientX, clientY);
    const scrollEl = findScrollableAncestor(targetEl);
    const isRangeTarget = isInteractiveRangeTarget(targetEl);
    activeWebDrag = {
      targetEl,
      scrollEl,
      isRangeTarget,
      startNormX: normX,
      startNormY: normY,
      lastClientX: clientX,
      lastClientY: clientY,
      scrollRemainderX: 0,
      scrollRemainderY: 0,
    };
    dispatchSyntheticPointerAndMouse(targetEl, 'pointerdown', 'mousedown', clientX, clientY, 1);
  } else if (phase === 'move') {
    const prev = activeWebDrag;
    const dx = prev ? clientX - prev.lastClientX : 0;
    const dy = prev ? clientY - prev.lastClientY : 0;
    const target =
      prev?.targetEl && prev.targetEl.isConnected
        ? prev.targetEl
        : document.elementFromPoint(clientX, clientY);
    const isRangeTarget = prev?.isRangeTarget ?? isInteractiveRangeTarget(target);

    dispatchSyntheticPointerAndMouse(target, 'pointermove', 'mousemove', clientX, clientY, 1);

    const accumulated = accumulateDragScrollStep(
      dx,
      dy,
      prev?.scrollRemainderX ?? 0,
      prev?.scrollRemainderY ?? 0,
    );

    if (!isRangeTarget && (accumulated.scrollStepX !== 0 || accumulated.scrollStepY !== 0)) {
      if (prev?.scrollEl && prev.scrollEl.isConnected) {
        prev.scrollEl.scrollBy({
          left: accumulated.scrollStepX,
          top: accumulated.scrollStepY,
          behavior: 'auto',
        });
      } else {
        window.scrollBy({
          left: accumulated.scrollStepX,
          top: accumulated.scrollStepY,
          behavior: 'auto',
        });
      }
    }

    if (prev) {
      prev.targetEl = target;
      if (prev.scrollEl && !prev.scrollEl.isConnected) {
        prev.scrollEl = findScrollableAncestor(target);
      }
      prev.lastClientX = clientX;
      prev.lastClientY = clientY;
      prev.scrollRemainderX = isRangeTarget ? 0 : accumulated.nextRemainderX;
      prev.scrollRemainderY = isRangeTarget ? 0 : accumulated.nextRemainderY;
    } else {
      activeWebDrag = {
        targetEl: target,
        scrollEl: findScrollableAncestor(target),
        isRangeTarget,
        startNormX: normX,
        startNormY: normY,
        lastClientX: clientX,
        lastClientY: clientY,
        scrollRemainderX: 0,
        scrollRemainderY: 0,
      };
    }
  } else {
    const prev = activeWebDrag;
    const target =
      prev?.targetEl && prev.targetEl.isConnected
        ? prev.targetEl
        : document.elementFromPoint(clientX, clientY);
    dispatchSyntheticPointerAndMouse(target, 'pointerup', 'mouseup', clientX, clientY, 0);
    activeWebDrag = null;

    const navDirection =
      prev && !prev.isRangeTarget
        ? resolveWandHorizontalNavigation(prev.startNormX, prev.startNormY, normX, normY)
        : null;

    if (navDirection !== null && prev) {
      const navAction =
        navDirection === 'back' ? DeviceAction.GLOBAL_BACK : DeviceAction.TOUCH_SWIPE_LEFT;
      if (hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(35);
        } catch {
          // Ignore unsupported vibrate
        }
      }
      playActionFeedbackTone(navAction);

      const bridge = (window as unknown as { AndroidGestoCam?: AndroidGestoCamBridge })
        .AndroidGestoCam;
      if (bridge?.executeAction) {
        try {
          bridge.executeAction(navAction, '');
        } catch {
          // Ignore bridge error
        }
      }

      window.dispatchEvent(
        new CustomEvent('gestocam:wandnav', {
          detail: {
            direction: navDirection,
            dx: normX - prev.startNormX,
            timestamp: Date.now(),
          },
        }),
      );

      const bc = getBroadcastChannel();
      if (bc) {
        try {
          bc.postMessage({
            type: 'gestocam_wand_nav',
            direction: navDirection,
            timestamp: Date.now(),
          });
        } catch {
          // Ignore closed channel
        }
      }
    }
  }

  window.dispatchEvent(
    new CustomEvent('gestocam:wanddrag', {
      detail: {
        phase,
        x: normX,
        y: normY,
        clientX,
        clientY,
        timestamp: Date.now(),
      },
    }),
  );
}

export function cancelActiveWebDrag(): void {
  if (!activeWebDrag) return;
  const orphanTarget =
    activeWebDrag.targetEl && activeWebDrag.targetEl.isConnected ? activeWebDrag.targetEl : null;
  if (orphanTarget) {
    dispatchSyntheticPointerAndMouse(
      orphanTarget,
      'pointerup',
      'mouseup',
      activeWebDrag.lastClientX,
      activeWebDrag.lastClientY,
      0,
    );
  }
  activeWebDrag = null;
}

export function cleanupWebActionExecutor(): void {
  cancelActiveWebDrag();

  if (typeof window !== 'undefined' && audioUnlockHandler) {
    window.removeEventListener('pointerdown', audioUnlockHandler);
    window.removeEventListener('keydown', audioUnlockHandler);
    audioUnlockHandler = null;
  }

  if (sharedBroadcast) {
    try {
      sharedBroadcast.close();
    } catch {
      // Ignore already closed BroadcastChannel
    }
    sharedBroadcast = null;
  }

  if (sharedAudioCtx) {
    const ctx = sharedAudioCtx;
    sharedAudioCtx = null;
    try {
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        void ctx.close().catch(() => {});
      }
    } catch {
      // Ignore AudioContext close error
    }
  }
}


