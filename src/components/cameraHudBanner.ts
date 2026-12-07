import {
  DEVICE_ACTION_METADATA,
  defaultActionFor,
  type GestureType,
} from '../model/gestureModels';

export interface HudBannerState {
  visible: boolean;
  label: string | null;
  gesture: GestureType | null;
  token: number;
  durationMs: number;
}

export interface HudBannerWatermark {
  lastShownTs: number;
  lastShownElapsed: number;
  lastShownWandClickTs: number;
}

export interface HudBannerTelemetryInput {
  lastDetectionTimestamp: number;
  lastDetectionElapsedMs: number;
  lastDetectedGesture: GestureType | null;
  lastCustomGestureName: string | null;
  lastWandClickTimestamp: number;
}

export function createInitialHudBannerState(): HudBannerState {
  return {
    visible: false,
    label: null,
    gesture: null,
    token: 0,
    durationMs: 1300,
  };
}

export interface HudBannerResolution {
  banner: HudBannerState;
  nextWatermark: HudBannerWatermark;
}

export function resolveNextHudBanner(
  isDetectorActive: boolean,
  telemetry: HudBannerTelemetryInput,
  watermark: HudBannerWatermark,
  nowMs: number,
  nowPerfMs: number,
  prevState: HudBannerState,
): HudBannerResolution | null {
  if (!isDetectorActive) {
    return null;
  }

  const wandClickTs = telemetry.lastWandClickTimestamp;
  if (
    wandClickTs > watermark.lastShownWandClickTs &&
    nowMs - wandClickTs >= 0 &&
    nowMs - wandClickTs <= 2500
  ) {
    return {
      banner: {
        visible: true,
        label: 'Clic con varita',
        gesture: null,
        token: prevState.token + 1,
        durationMs: 1100,
      },
      nextWatermark: {
        ...watermark,
        lastShownWandClickTs: wandClickTs,
      },
    };
  }

  const elapsed = telemetry.lastDetectionElapsedMs;
  const ts = telemetry.lastDetectionTimestamp;
  const detected = telemetry.lastDetectedGesture;
  const customName = telemetry.lastCustomGestureName;

  const isFresh =
    elapsed > 0
      ? elapsed > watermark.lastShownElapsed &&
        nowPerfMs - elapsed >= 0 &&
        nowPerfMs - elapsed <= 2500
      : ts > watermark.lastShownTs && nowMs - ts >= 0 && nowMs - ts <= 2500;

  if ((detected || customName) && isFresh) {
    const actionLabel = detected
      ? DEVICE_ACTION_METADATA[defaultActionFor(detected)].displayName
      : null;
    const label = customName ?? actionLabel ?? null;
    return {
      banner: {
        visible: true,
        label,
        gesture: detected,
        token: prevState.token + 1,
        durationMs: 1300,
      },
      nextWatermark: {
        ...watermark,
        lastShownElapsed: elapsed > 0 ? elapsed : watermark.lastShownElapsed,
        lastShownTs: ts,
      },
    };
  }

  return null;
}

export function showWandNavHudBanner(
  prevState: HudBannerState,
  direction: 'back' | 'forward',
): HudBannerState {
  return {
    visible: true,
    label: direction === 'back' ? 'Pantalla atrás' : 'Pantalla delante',
    gesture: null,
    token: prevState.token + 1,
    durationMs: 1100,
  };
}

export function hideHudBannerForToken(
  prevState: HudBannerState,
  expectedToken: number,
): HudBannerState {
  if (!prevState.visible || prevState.token !== expectedToken) {
    return prevState;
  }
  return {
    ...prevState,
    visible: false,
  };
}
