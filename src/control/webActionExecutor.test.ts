import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceAction, GestureType } from '../model/gestureModels';
import {
  accumulateDragScrollStep,
  cleanupWebActionExecutor,
  computeTouchDragScrollDelta,
  dispatchWebWandDragPhase,
  executeBrowserAndBridgeEffects,
  getActionFeedbackFreq,
  mapNormalizedXToCanvas,
  resolveWandHorizontalNavigation,
  WAND_MIN_HORIZONTAL_NAV_NORM_DX,
} from './webActionExecutor';

test('mapNormalizedXToCanvas avoids double inversion regardless of mirror mode', () => {
  assert.equal(mapNormalizedXToCanvas(0.25, 10, 200), 60);
  assert.equal(mapNormalizedXToCanvas(0.75, 0, 400), 300);
});

test('computeTouchDragScrollDelta mirrors natural touchscreen drag scrolling', () => {
  // Dragging finger upward (negative dy) scrolls content down (positive scrollY)
  assert.deepEqual(computeTouchDragScrollDelta(12, -45), { scrollX: -12, scrollY: 45 });
  assert.deepEqual(computeTouchDragScrollDelta(-20, 30), { scrollX: 20, scrollY: -30 });
});

test('accumulateDragScrollStep preserves fractional scroll remainders across slow drag frames', () => {
  const f1 = accumulateDragScrollStep(0, -0.4, 0, 0);
  assert.equal(f1.scrollStepY, 0);
  assert.ok(Math.abs(f1.nextRemainderY - 0.4) < 1e-6);

  const f2 = accumulateDragScrollStep(0, -0.4, f1.nextRemainderX, f1.nextRemainderY);
  assert.equal(f2.scrollStepY, 0);
  assert.ok(Math.abs(f2.nextRemainderY - 0.8) < 1e-6);

  const f3 = accumulateDragScrollStep(0, -0.4, f2.nextRemainderX, f2.nextRemainderY);
  assert.equal(f3.scrollStepY, 1);
  assert.ok(Math.abs(f3.nextRemainderY - 0.2) < 1e-6);
});

test('getActionFeedbackFreq returns distinct positive frequencies for core device actions', () => {
  const freqs = [
    getActionFeedbackFreq(DeviceAction.MEDIA_PLAY_PAUSE),
    getActionFeedbackFreq(DeviceAction.GLOBAL_HOME),
    getActionFeedbackFreq(DeviceAction.GLOBAL_RECENTS),
    getActionFeedbackFreq(DeviceAction.GLOBAL_BACK),
    getActionFeedbackFreq(DeviceAction.TOUCH_CENTER_TAP),
  ];
  for (const f of freqs) {
    assert.ok(Number.isFinite(f) && f > 100);
  }
  assert.equal(new Set(freqs).size, freqs.length);
});

test('executeBrowserAndBridgeEffects dispatches native bridge, BroadcastChannel, and gestocam:action event cleanly', () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevCustomEvent = g.CustomEvent;
  const prevBroadcastChannel = g.BroadcastChannel;

  const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];
  const bridgeCalls: Array<{ action: string; gesture: string }> = [];
  const broadcastMessages: unknown[] = [];

  class MockCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  class MockBroadcastChannel {
    postMessage(msg: unknown) {
      broadcastMessages.push(msg);
    }
  }

  g.CustomEvent = MockCustomEvent;
  g.BroadcastChannel = MockBroadcastChannel;
  g.window = {
    AndroidGestoCam: {
      executeAction: (action: string, gesture: string) => {
        bridgeCalls.push({ action, gesture });
        return true;
      },
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      dispatchedEvents.push({ type: ev.type, detail: ev.detail });
      return true;
    },
    scrollTo: () => {},
    scrollBy: () => {},
  };

  try {
    const res = executeBrowserAndBridgeEffects({
      action: DeviceAction.GLOBAL_BACK,
      gesture: GestureType.SWIPE_LEFT,
      hapticFeedback: false,
    });
    assert.equal(res.handledByNativeBridge, true);
    assert.deepEqual(bridgeCalls, [
      { action: DeviceAction.GLOBAL_BACK, gesture: GestureType.SWIPE_LEFT },
    ]);
    assert.equal(dispatchedEvents.length, 1);
    assert.equal(dispatchedEvents[0].type, 'gestocam:action');
    assert.equal(broadcastMessages.length, 1);
  } finally {
    cleanupWebActionExecutor();
    g.window = prevWindow;
    g.CustomEvent = prevCustomEvent;
    g.BroadcastChannel = prevBroadcastChannel;
  }
});

test('dispatchWebWandDragPhase closes orphaned drags and scrolls smoothly on drag', () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevCustomEvent = g.CustomEvent;
  const prevMouseEvent = g.MouseEvent;
  const prevHtmlElement = g.HTMLElement;

  const dispatchedWindowEvents: Array<{ type: string; detail: unknown }> = [];
  const dispatchedTargetEvents: string[] = [];
  const scrollCalls: Array<{ left?: number; top?: number }> = [];

  class MockHTMLElement {
    tagName = 'DIV';
    isConnected = true;
    parentElement = null;
    closest() {
      return null;
    }
    getAttribute() {
      return null;
    }
    dispatchEvent(ev: { type?: string }) {
      if (ev?.type) dispatchedTargetEvents.push(ev.type);
      return true;
    }
  }
  const mockTarget = new MockHTMLElement();

  class MockCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  class MockMouseEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }

  g.HTMLElement = MockHTMLElement;
  g.CustomEvent = MockCustomEvent;
  g.MouseEvent = MockMouseEvent;
  g.window = {
    innerWidth: 1000,
    innerHeight: 800,
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      dispatchedWindowEvents.push({ type: ev.type, detail: ev.detail });
      return true;
    },
    scrollBy: (opts: { left?: number; top?: number }) => {
      scrollCalls.push(opts);
    },
    getComputedStyle: () => ({ overflowY: 'visible', overflowX: 'visible' }),
  };
  g.document = {
    elementFromPoint: () => mockTarget,
  };

  try {
    // 1. Overlapping start without end must close orphan drag cleanly
    dispatchWebWandDragPhase('start', 0.5, 0.5, false);
    dispatchWebWandDragPhase('start', 0.76, 0.5, false);
    assert.equal(
      dispatchedTargetEvents.includes('mouseup'),
      true,
      'Expected orphan drag cleanup mouseup before new start',
    );

    // 2. Vertical drag scrolls window smoothly and does NOT emit horizontal screen nav
    scrollCalls.length = 0;
    dispatchedWindowEvents.length = 0;
    dispatchWebWandDragPhase('start', 0.5, 0.7, false);
    dispatchWebWandDragPhase('move', 0.5, 0.45, false);
    dispatchWebWandDragPhase('end', 0.5, 0.4, false);
    assert.ok(scrollCalls.some((c) => (c.top ?? 0) > 0), 'Expected positive vertical scrollBy');
    assert.ok(dispatchedWindowEvents.some((e) => e.type === 'gestocam:wanddrag'));
    assert.equal(
      dispatchedWindowEvents.some((e) => e.type === 'gestocam:wandnav'),
      false,
      'Vertical scroll must not trigger horizontal screen nav',
    );

    // 3. Moving open palm left emits back navigation; moving right emits forward navigation
    dispatchedWindowEvents.length = 0;
    dispatchWebWandDragPhase('start', 0.65, 0.5, false);
    dispatchWebWandDragPhase('move', 0.48, 0.51, false);
    dispatchWebWandDragPhase('end', 0.42, 0.5, false);
    const leftNav = dispatchedWindowEvents.find((e) => e.type === 'gestocam:wandnav');
    assert.ok(leftNav, 'Left open-palm sweep must emit gestocam:wandnav');
    assert.equal((leftNav?.detail as { direction?: string })?.direction, 'back');

    dispatchedWindowEvents.length = 0;
    dispatchWebWandDragPhase('start', 0.35, 0.5, false);
    dispatchWebWandDragPhase('move', 0.52, 0.51, false);
    dispatchWebWandDragPhase('end', 0.58, 0.5, false);
    const rightNav = dispatchedWindowEvents.find((e) => e.type === 'gestocam:wandnav');
    assert.ok(rightNav, 'Right open-palm sweep must emit gestocam:wandnav');
    assert.equal((rightNav?.detail as { direction?: string })?.direction, 'forward');
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    g.CustomEvent = prevCustomEvent;
    g.MouseEvent = prevMouseEvent;
    g.HTMLElement = prevHtmlElement;
  }
});

test('resolveWandHorizontalNavigation distinguishes left/back, right/forward, short jitter, and vertical scroll', () => {
  assert.equal(resolveWandHorizontalNavigation(0.6, 0.5, 0.6 - WAND_MIN_HORIZONTAL_NAV_NORM_DX - 0.04, 0.52), 'back');
  assert.equal(resolveWandHorizontalNavigation(0.4, 0.5, 0.4 + WAND_MIN_HORIZONTAL_NAV_NORM_DX + 0.04, 0.51), 'forward');
  assert.equal(resolveWandHorizontalNavigation(0.5, 0.5, 0.56, 0.5), null);
  assert.equal(resolveWandHorizontalNavigation(0.5, 0.3, 0.68, 0.6), null);
});

test('cleanupWebActionExecutor closes shared BroadcastChannel/AudioContext and clears orphaned drag state', () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevCustomEvent = g.CustomEvent;
  const prevMouseEvent = g.MouseEvent;
  const prevBroadcastChannel = g.BroadcastChannel;

  let broadcastClosed = false;
  const targetEvents: string[] = [];

  class MockBroadcastChannel {
    postMessage() {}
    close() {
      broadcastClosed = true;
    }
  }
  class MockCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  class MockMouseEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const target = {
    isConnected: true,
    closest: () => null,
    dispatchEvent: (ev: { type: string }) => {
      targetEvents.push(ev.type);
      return true;
    },
  };

  g.BroadcastChannel = MockBroadcastChannel;
  g.CustomEvent = MockCustomEvent;
  g.MouseEvent = MockMouseEvent;
  g.document = { elementFromPoint: () => target };
  g.window = {
    innerWidth: 800,
    innerHeight: 600,
    dispatchEvent: () => true,
    scrollTo: () => {},
    scrollBy: () => {},
    removeEventListener: () => {},
  };

  cleanupWebActionExecutor();
  try {
    executeBrowserAndBridgeEffects({
      action: DeviceAction.GLOBAL_HOME,
      gesture: null,
      hapticFeedback: false,
    });
    dispatchWebWandDragPhase('start', 0.5, 0.5, false);
    cleanupWebActionExecutor();
    assert.equal(broadcastClosed, true);
    assert.equal(targetEvents.includes('mouseup'), true);
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    g.CustomEvent = prevCustomEvent;
    g.MouseEvent = prevMouseEvent;
    g.BroadcastChannel = prevBroadcastChannel;
  }
});

