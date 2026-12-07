import type { MainUiState } from '../../model/gestureModels';
import { PauseIcon, PlayIcon, PowerIcon, VideocamIcon } from '../GestureIcon';

export interface CameraActionButtonsRowProps {
  uiState: MainUiState;
  hasCameraPermission: boolean;
  onStartOrAllow: () => void;
  onStopDetector: () => void;
  onToggleSoftPause: () => void;
}

export function CameraActionButtonsRow({
  uiState,
  hasCameraPermission,
  onStartOrAllow,
  onStopDetector,
  onToggleSoftPause,
}: CameraActionButtonsRowProps) {
  if (!uiState.isDetectorActive) {
    const label = uiState.isCameraTransitioning
      ? 'Preparando cámara…'
      : !hasCameraPermission
        ? 'Permitir cámara'
        : 'Empezar';

    return (
      <div className="w-full flex gap-2.5">
        <button
          type="button"
          data-testid="toggle_detector_button"
          disabled={uiState.isCameraTransitioning}
          onClick={onStartOrAllow}
          className="flex-1 h-[48px] [@media(max-height:499px)]:h-[44px] rounded-full liquid-btn-pearl font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-2 disabled:opacity-55 cursor-pointer whitespace-nowrap shrink-0"
        >
          {!hasCameraPermission ? (
            <VideocamIcon className="w-5 h-5" aria-hidden="true" />
          ) : (
            <PlayIcon className="w-5 h-5" aria-hidden="true" />
          )}
          <span>{label}</span>
        </button>
      </div>
    );
  }

  const isSoftPaused = uiState.telemetry.isUserSoftPaused;

  return (
    <div className="w-full flex gap-2.5">
      <button
        type="button"
        data-testid="soft_pause_button"
        onClick={onToggleSoftPause}
        className={`flex-1 h-[48px] [@media(max-height:499px)]:h-[44px] rounded-full font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
          isSoftPaused ? 'liquid-btn-amber' : 'liquid-btn-glass'
        }`}
      >
        {isSoftPaused ? (
          <PlayIcon className="w-5 h-5" aria-hidden="true" />
        ) : (
          <PauseIcon className="w-5 h-5" aria-hidden="true" />
        )}
        <span>{isSoftPaused ? 'Reanudar' : 'Pausar'}</span>
      </button>

      <button
        type="button"
        data-testid="stop_detector_button"
        disabled={uiState.isCameraTransitioning}
        onClick={onStopDetector}
        className="h-[48px] [@media(max-height:499px)]:h-[44px] px-5 rounded-full liquid-btn-crimson font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-1.5 disabled:opacity-55 cursor-pointer whitespace-nowrap shrink-0"
      >
        <PowerIcon className="w-[18px] h-[18px]" aria-hidden="true" />
        <span>Apagar</span>
      </button>
    </div>
  );
}
