import {
  type MainUiState,
  WAND_POINTER_MODE_META,
  WandPointerMode,
} from '../../model/gestureModels';
import { LayersIcon, PointerWandIcon } from '../GestureIcon';

const WAND_MODES_ORDER: readonly WandPointerMode[] = [
  WandPointerMode.AUTO_WAND,
  WandPointerMode.ALWAYS_ON,
  WandPointerMode.OFF,
];

export function ControlModesCard({
  wandMode,
  isWandActive,
  isWandDragging,
  onChangeWandMode,
}: {
  wandMode: WandPointerMode;
  isWandActive: boolean;
  isWandDragging: boolean;
  onChangeWandMode: (mode: WandPointerMode) => void;
}) {
  const activeMeta = WAND_POINTER_MODE_META[wandMode];

  return (
    <div
      data-testid="wand_pointer_card"
      className="rounded-[18px] liquid-glass-subcard px-4 py-3.5 flex flex-col gap-3 flex-1"
      style={{
        borderColor: isWandDragging
          ? 'rgba(255, 179, 64, 0.52)'
          : isWandActive
            ? 'rgba(48, 209, 88, 0.42)'
            : 'rgba(255, 255, 255, 0.13)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
              isWandDragging
                ? 'bg-[#FFB340]/16 border-[#FFB340]/40'
                : isWandActive
                  ? 'bg-[#30D158]/16 border-[#30D158]/40'
                  : 'bg-white/[0.06] border-white/[0.14]'
            }`}
          >
            <PointerWandIcon
              className={`w-4 h-4 ${
                isWandDragging
                  ? 'text-[#FFB340]'
                  : isWandActive
                    ? 'text-[#30D158]'
                    : 'text-[#F5F5F7]'
              }`}
            />
          </div>
          <h3 className="text-[14px] leading-[20px] font-semibold text-[#F5F5F7]">
            Modo de control
          </h3>
        </div>
        {isWandActive && (
          <span
            className={`px-2.5 py-0.5 rounded-full font-mono-hud text-[10px] font-medium shrink-0 border whitespace-nowrap ${
              isWandDragging
                ? 'bg-[#FFB340]/15 border-[#FFB340]/40 text-[#FFD180]'
                : 'bg-[#30D158]/15 border-[#30D158]/35 text-[#9FF5B4]'
            }`}
          >
            {isWandDragging ? 'Palma (arrastre)' : 'Puntero activo'}
          </span>
        )}
      </div>

      <div
        className="grid grid-cols-3 gap-1 p-1 rounded-[16px] liquid-segmented-track"
        role="group"
        aria-label="Modo de control"
      >
        {WAND_MODES_ORDER.map((mode) => {
          const meta = WAND_POINTER_MODE_META[mode];
          const selected = wandMode === mode;
          return (
            <button
              key={mode}
              type="button"
              data-testid={`wand_mode_${mode.toLowerCase()}`}
              aria-pressed={selected}
              onClick={() => onChangeWandMode(mode)}
              className={`min-h-[40px] px-2 py-1.5 rounded-[12px] text-[12px] leading-[16px] font-semibold transition-all cursor-pointer truncate whitespace-nowrap ${
                selected
                  ? 'liquid-segmented-pill'
                  : 'text-[#A8A6A0] hover:text-[#F5F5F7] border border-transparent'
              }`}
            >
              {meta.shortLabel}
            </button>
          );
        })}
      </div>

      <p
        data-testid="wand_mode_description"
        className="text-[12px] leading-[16px] text-[#A8A6A0]"
      >
        {activeMeta.description}
      </p>
    </div>
  );
}

export function BackgroundControlCard({
  uiState,
  hasNotificationPermission: _hasNotificationPermission,
  onToggleBackground,
}: {
  uiState: MainUiState;
  hasNotificationPermission: boolean;
  onToggleBackground: (enable: boolean) => void;
}) {
  const active = uiState.isBackgroundRunning;
  const hasBgError = Boolean(uiState.backgroundError);
  const bgErrorSubtitle = (() => {
    switch (uiState.backgroundFailureReason) {
      case 'camera_denied':
        return 'Falta permiso de cámara para iniciar';
      case 'camera_unavailable':
        return 'Error al iniciar la cámara frontal';
      case 'pip_blocked':
        return 'Ventana flotante bloqueada por el navegador';
      case 'bridge_rejected':
        return 'Activa cámara y Accesibilidad en Ajustes';
      default:
        return 'Ventana flotante no disponible en este navegador';
    }
  })();
  const subtitle = active
    ? uiState.backgroundModeKind === 'native_bridge'
      ? 'Activo en otras apps'
      : 'Ventana flotante activa'
    : hasBgError
      ? bgErrorSubtitle
      : 'Ventana flotante al cambiar de pestaña';

  return (
    <div
      data-testid="background_control_card"
      className="rounded-[18px] liquid-glass-subcard px-4 py-3.5 flex items-center gap-3 flex-1"
      style={{
        borderColor: active
          ? 'rgba(48, 209, 88, 0.38)'
          : hasBgError
            ? 'rgba(255, 179, 64, 0.42)'
            : 'rgba(255, 255, 255, 0.13)',
      }}
    >
      <div
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border ${
          active ? 'bg-[#30D158]/15 border-[#30D158]/35' : 'bg-white/[0.06] border-white/[0.14]'
        }`}
      >
        <LayersIcon
          className={`w-[18px] h-[18px] ${active ? 'text-[#30D158]' : 'text-[#F5F5F7]'}`}
          aria-hidden="true"
        />
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-[14px] leading-[20px] font-semibold text-[#F5F5F7]">
          Usar fuera de la app
        </p>
        <p
          className={`text-[12px] leading-[16px] ${
            hasBgError && !active ? 'text-[#FFB340]' : 'text-[#A8A6A0]'
          }`}
        >
          {subtitle}
        </p>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label="Usar fuera de la app"
        data-testid="background_service_switch"
        onClick={() => onToggleBackground(!active)}
        className={`relative w-[52px] h-[32px] rounded-full transition-colors shrink-0 cursor-pointer border ${
          active
            ? 'bg-[#F5F5F7] border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_16px_rgba(255,255,255,0.18)]'
            : 'bg-white/[0.1] border-white/[0.16]'
        }`}
      >
        <span
          className={`absolute top-1/2 -translate-y-1/2 rounded-full transition-all shadow-sm ${
            active ? 'right-1 w-6 h-6 bg-[#09090B]' : 'left-1.5 w-4 h-4 bg-[#D6D3CB]'
          }`}
        />
      </button>
    </div>
  );
}

export function EngineDiagnosticsCard({ uiState }: { uiState: MainUiState }) {
  const { telemetry, isDetectorActive } = uiState;
  const backendLabel =
    telemetry.pipelineBackend === 'worker'
      ? `Worker · ${telemetry.activeDelegate ?? 'AUTO'}`
      : telemetry.pipelineBackend === 'main'
        ? `Principal · ${telemetry.activeDelegate ?? 'CPU'}`
        : 'En espera';

  const fmtMs = (val: number) => (val > 0 ? `${val.toFixed(1)} ms` : '—');

  return (
    <div
      data-testid="engine_diagnostics_card"
      className="rounded-[18px] liquid-glass-subcard px-4 py-3 flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] leading-[18px] font-semibold text-[#F5F5F7]">
          Rendimiento del motor
        </span>
        <span className="font-mono-hud text-[11px] leading-[15px] text-[#D6D3CB]">
          {isDetectorActive ? backendLabel : 'Cámara detenida'}
        </span>
      </div>

      <div className="grid grid-cols-4 gap-2 text-center">
        <div className="rounded-[12px] bg-white/[0.04] border border-white/[0.08] px-2 py-1.5">
          <p className="text-[10px] text-[#A8A6A0] uppercase tracking-wider">p50</p>
          <p data-testid="latency_p50_value" className="font-mono-hud text-[12px] font-semibold text-[#F5F5F7]">
            {fmtMs(telemetry.inferenceLatencyP50Ms)}
          </p>
        </div>
        <div className="rounded-[12px] bg-white/[0.04] border border-white/[0.08] px-2 py-1.5">
          <p className="text-[10px] text-[#A8A6A0] uppercase tracking-wider">p95</p>
          <p data-testid="latency_p95_value" className="font-mono-hud text-[12px] font-semibold text-[#F5F5F7]">
            {fmtMs(telemetry.inferenceLatencyP95Ms)}
          </p>
        </div>
        <div className="rounded-[12px] bg-white/[0.04] border border-white/[0.08] px-2 py-1.5">
          <p className="text-[10px] text-[#A8A6A0] uppercase tracking-wider">p99</p>
          <p data-testid="latency_p99_value" className="font-mono-hud text-[12px] font-semibold text-[#F5F5F7]">
            {fmtMs(telemetry.inferenceLatencyP99Ms)}
          </p>
        </div>
        <div className="rounded-[12px] bg-white/[0.04] border border-white/[0.08] px-2 py-1.5">
          <p className="text-[10px] text-[#A8A6A0] uppercase tracking-wider">FPS / Desc.</p>
          <p className="font-mono-hud text-[12px] font-semibold text-[#F5F5F7]">
            {isDetectorActive ? `${telemetry.fps} / ${telemetry.droppedFramesCount}` : '—'}
          </p>
        </div>
      </div>
    </div>
  );
}

