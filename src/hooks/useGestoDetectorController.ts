import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelActiveWebDrag,
  cleanupWebActionExecutor,
  dispatchWebWandClickAt,
  dispatchWebWandDragPhase,
  executeBrowserAndBridgeEffects,
  tryExitPictureInPicture,
} from '../control/webActionExecutor';
import {
  migrateWebPreferencesIfNeeded,
  readStoredAccessibilityEnabled,
  readStoredCalibrationSettings,
  readStoredWandMode,
  STORAGE_KEY_ACCESSIBILITY,
  STORAGE_KEY_CALIBRATION,
  STORAGE_KEY_WAND_MODE,
  writeStoredAccessibilityEnabled,
  writeStoredCalibrationSettings,
  writeStoredWandMode,
} from '../data/webPreferences';
import {
  createInitialTelemetry,
  DetectionSource,
  type DetectorTelemetry,
  defaultActionFor,
  DeviceAction,
  GestureType,
  type HandModelState,
  type MainUiState,
  minimalistDefaults,
  PipelineStage,
  WandPointerMode,
} from '../model/gestureModels';
import { cameraHudBus } from '../components/CameraHudView';
import { wandCursorBus } from '../components/WandCursorOverlay';
import { HAND_CONNECTIONS } from '../vision/handClassifier';
import { HandInteractionProcessor } from '../vision/handInteractionProcessor';
import type { ProcessedHandFrameOutput } from '../vision/handResultPostProcessor';
import { evaluateVideoFrameProcessing } from '../vision/videoFrameGuard';
import {
  decideAnalysisFrameRoute,
  normalizeAnalysisClockMs,
  shouldCountExternalDrop,
  shouldDispatchWebActions,
} from '../vision/frameLoopController';
import { resolveMirrorForFacingMode, WebHandLandmarkerEngine } from '../vision/webHandLandmarker';
import {
  supportsOffscreenHandWorker,
  WorkerHandLandmarkerClient,
} from '../vision/workerHandLandmarkerClient';
import {
  WorkerFallbackCoordinator,
  type WorkerRecoveryContext,
} from '../vision/workerFallbackCoordinator';
import { useBackgroundSessionController } from './useBackgroundSessionController';
import { usePermissionsSync } from './usePermissionsSync';

export function useGestoDetectorController() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<WebHandLandmarkerEngine | null>(null);
  const workerClientRef = useRef<WorkerHandLandmarkerClient | null>(null);
  const fallbackCoordinatorRef = useRef<WorkerFallbackCoordinator | null>(null);
  const workerDisabledForEngineRef = useRef(false);
  const workerSessionGenRef = useRef(0);
  const isCapturingBitmapRef = useRef(false);
  const processorRef = useRef<HandInteractionProcessor | null>(null);
  const rafRef = useRef<number | null>(null);
  const rvfcHandleRef = useRef<{ video: HTMLVideoElement; id: number } | null>(null);
  const rvfcWatchdogTimerRef = useRef<number | null>(null);
  const handModelStateRef = useRef<HandModelState>({ status: 'not_installed' });
  const processFrameRef = useRef<((nowMs: number, fromVideoFrameCallback: boolean) => void) | null>(null);
  const startPromiseRef = useRef<
    Promise<{ active: boolean; cameraError: string | null; denied: boolean }> | null
  >(null);
  const toggleSoftPauseRef = useRef<(() => void) | null>(null);
  const stopCameraRef = useRef<(() => void) | null>(null);
  const autoDownloadAttemptedRef = useRef(false);
  const settingsRef = useRef(minimalistDefaults());
  const isActiveRef = useRef(false);
  const lastUiTelemetryAtRef = useRef(0);
  const lastTelemetryRef = useRef<DetectorTelemetry | null>(null);
  const lastProcessedVideoTimeRef = useRef(-1);
  const lastTimeAdvancedAtRef = useRef(0);
  const lastAnalysisPerfMsRef = useRef(0);
  const isMountedRef = useRef(true);
  const isStartingCameraRef = useRef(false);
  const cameraStartGenRef = useRef(0);
  const modelDownloadGenRef = useRef(0);
  const cameraErrorRef = useRef<string | null>(null);
  const lastWaitingPollMsRef = useRef(0);
  const videoListenersCleanupRef = useRef<(() => void) | null>(null);
  const retiredDroppedFramesRef = useRef(0);
  const retiredWorkerStallsRef = useRef(0);
  const isAccessibilityEnabledRef = useRef(false);
  const lastDroppedVideoTimeRef = useRef(-1);

  const {
    hasCameraPermission,
    setHasCameraPermission,
    cameraPermissionState,
    setCameraPermissionState,
    hasNotificationPermission,
    requestNotificationPermission,
  } = usePermissionsSync();

  const [uiState, setUiState] = useState<MainUiState>(() => {
    migrateWebPreferencesIfNeeded();
    const initialCalibration = readStoredCalibrationSettings();
    const initialWandMode = readStoredWandMode();
    initialCalibration.wandPointerMode = initialWandMode;
    settingsRef.current = initialCalibration;
    const accEnabled = readStoredAccessibilityEnabled();
    isAccessibilityEnabledRef.current = accEnabled;
    const telemetry = createInitialTelemetry();
    telemetry.wandMode = initialWandMode;
    telemetry.mirrorHorizontal = initialCalibration.mirrorHorizontal;
    return {
      telemetry,
      isDetectorActive: false,
      isBackgroundRunning: false,
      backgroundModeKind: 'none',
      backgroundError: null,
      isCameraYielded: false,
      isCameraTransitioning: false,
      userStoppedDetector: false,
      isAccessibilityEnabled: accEnabled,
      wandPointerMode: initialWandMode,
      cameraError: null,
      backgroundFailureReason: null,
      handModelState: { status: 'not_installed' },
      isStateHydrated: true,
    };
  });

  useEffect(() => {
    handModelStateRef.current = uiState.handModelState;
  }, [uiState.handModelState]);

  useEffect(() => {
    cameraErrorRef.current = uiState.cameraError;
  }, [uiState.cameraError]);

  const bgRefs = useRef<{
    backgroundSessionRef: ReturnType<typeof useBackgroundSessionController>['backgroundSessionRef'];
    isBackgroundRunningRef: ReturnType<typeof useBackgroundSessionController>['isBackgroundRunningRef'];
    pipRafRef: ReturnType<typeof useBackgroundSessionController>['pipRafRef'];
    lastPipSyncAtRef: ReturnType<typeof useBackgroundSessionController>['lastPipSyncAtRef'];
    clearBackgroundTimersAndSession: ReturnType<
      typeof useBackgroundSessionController
    >['clearBackgroundTimersAndSession'];
  } | null>(null);

  const engineInitPromiseRef = useRef<{
    engine: WebHandLandmarkerEngine;
    promise: Promise<boolean>;
  } | null>(null);

  const initializeEngineWithErrorSync = useCallback(
    async (engine: WebHandLandmarkerEngine, isCancelled?: () => boolean): Promise<boolean> => {
      if (isCancelled?.()) return false;
      const inFlight = engineInitPromiseRef.current;
      if (inFlight && inFlight.engine === engine) {
        const sharedOk = await inFlight.promise;
        return !isCancelled?.() && sharedOk;
      }

      const isEngineActiveAndMounted = () =>
        isMountedRef.current && landmarkerRef.current === engine;

      const buildRecoveryContext = (): WorkerRecoveryContext => ({
        isActiveAndValid: isEngineActiveAndMounted,
        disableWorker: () => {
          workerDisabledForEngineRef.current = true;
        },
        disposeWorker: () => {
          workerSessionGenRef.current += 1;
          isCapturingBitmapRef.current = false;
          const activeWorker = workerClientRef.current;
          workerClientRef.current = null;
          if (activeWorker) {
            retiredDroppedFramesRef.current += activeWorker.getDroppedFramesCount();
            retiredWorkerStallsRef.current += activeWorker.getStallCount();
            activeWorker.dispose();
          }
        },
        initMainEngine: async (preferCpu: boolean) => {
          if (preferCpu) {
            engine.preferCpuDelegate();
          }
          return engine.ensureDetectorInitialized();
        },
        getMainEngineError: () => engine.getLastErrorMessage(),
        onFallbackError: (message: string) => {
          if (!isEngineActiveAndMounted()) return;
          setUiState((prev) => ({
            ...prev,
            handModelState: { status: 'error', message },
          }));
        },
      });

      const getCoordinator = (): WorkerFallbackCoordinator => {
        if (!fallbackCoordinatorRef.current) {
          fallbackCoordinatorRef.current = new WorkerFallbackCoordinator();
        }
        return fallbackCoordinatorRef.current;
      };

      const initPromise = (async (): Promise<boolean> => {
        if (!workerDisabledForEngineRef.current && supportsOffscreenHandWorker()) {
          let modelBytes = engine.getCachedModelBytes();
          if (!modelBytes) {
            const check = await engine.checkCachedModel();
            if (!isEngineActiveAndMounted()) return false;
            if (check.status === 'ready') {
              modelBytes = engine.getCachedModelBytes();
            }
          }
          if (modelBytes) {
            let workerClient = workerClientRef.current;
            if (!workerClient) {
              workerClient = new WorkerHandLandmarkerClient();
              workerClient.setStatusListener((status) => {
                if (!isEngineActiveAndMounted()) return;
                if (status.status === 'error') {
                  void getCoordinator().recoverFromWorkerFailure(buildRecoveryContext(), {
                    workerError: status.error,
                    preferCpu: status.delegate === 'CPU',
                  });
                }
              });
              workerClientRef.current = workerClient;
            }
            const wasmAssets = engine.getCachedWasmAssets();
            const workerOk = await workerClient.init({
              modelBytes,
              wasmJsBytes: wasmAssets.wasmJsBytes,
              wasmBytes: wasmAssets.wasmBytes,
              origin: typeof window !== 'undefined' ? window.location?.origin : undefined,
            });
            if (!isEngineActiveAndMounted()) return false;
            if (workerOk) {
              // Only drop main-thread duplicate buffers when Cache Storage actually holds a valid copy for fallback recovery
              await engine.releaseInMemoryBuffersIfCached();
              if (!isEngineActiveAndMounted()) return false;
              return true;
            }
            const workerError = workerClient.getLastErrorMessage() ?? undefined;
            return getCoordinator().recoverFromWorkerFailure(buildRecoveryContext(), {
              workerError,
            });
          }
        }

        if (!isEngineActiveAndMounted()) return false;
        const ok = await engine.ensureDetectorInitialized();
        if (!ok && isEngineActiveAndMounted()) {
          const message =
            engine.getLastErrorMessage() ?? 'No se pudo iniciar la IA de gestos en este navegador.';
          setUiState((prev) => ({
            ...prev,
            handModelState: { status: 'error', message },
          }));
        }
        return ok;
      })().finally(() => {
        if (engineInitPromiseRef.current?.promise === initPromise) {
          engineInitPromiseRef.current = null;
        }
      });

      engineInitPromiseRef.current = { engine, promise: initPromise };
      const ok = await initPromise;
      return !isCancelled?.() && ok;
    },
    [],
  );

  const executeControlAction = useCallback(
    (action: DeviceAction, gesture: GestureType | null = null) => {
      if (action === DeviceAction.NONE) return;
      executeBrowserAndBridgeEffects({
        action,
        gesture,
        hapticFeedback: settingsRef.current.hapticFeedback,
      });
    },
    [],
  );

  const cancelFrameSchedulers = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const pipRaf = bgRefs.current?.pipRafRef;
    if (pipRaf?.current) {
      const { win, id } = pipRaf.current;
      if (!win.closed) win.cancelAnimationFrame(id);
      pipRaf.current = null;
    }
    if (rvfcWatchdogTimerRef.current !== null) {
      window.clearTimeout(rvfcWatchdogTimerRef.current);
      rvfcWatchdogTimerRef.current = null;
    }
    if (rvfcHandleRef.current) {
      const { video, id } = rvfcHandleRef.current;
      const vAny = video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (handle: number) => void;
      };
      vAny.cancelVideoFrameCallback?.(id);
      rvfcHandleRef.current = null;
    }
  }, []);

  const handleDownloadHandModel = useCallback(async () => {
    const engine = landmarkerRef.current;
    if (!engine) return;
    workerDisabledForEngineRef.current = false;
    fallbackCoordinatorRef.current?.reset();
    const downloadGen = ++modelDownloadGenRef.current;
    const cachedState = await engine.checkCachedModel();
    if (!isMountedRef.current || downloadGen !== modelDownloadGenRef.current) return;
    if (cachedState.status === 'ready') {
      setUiState((prev) => ({ ...prev, handModelState: cachedState }));
      await initializeEngineWithErrorSync(
        engine,
        () => !isMountedRef.current || downloadGen !== modelDownloadGenRef.current,
      );
      return;
    }
    const result: HandModelState = await engine.downloadOfficialModel((progressState) => {
      if (!isMountedRef.current || downloadGen !== modelDownloadGenRef.current) return;
      setUiState((prev) => ({ ...prev, handModelState: progressState }));
    });
    if (!isMountedRef.current || downloadGen !== modelDownloadGenRef.current) return;
    setUiState((prev) => ({ ...prev, handModelState: result }));
    if (result.status === 'ready') {
      await initializeEngineWithErrorSync(
        engine,
        () => !isMountedRef.current || downloadGen !== modelDownloadGenRef.current,
      );
    }
  }, [initializeEngineWithErrorSync]);

  const handleCancelDownloadHandModel = useCallback(() => {
    modelDownloadGenRef.current += 1;
    landmarkerRef.current?.cancelDownload();
    setUiState((prev) => ({
      ...prev,
      handModelState: { status: 'not_installed' },
    }));
  }, []);

  // Initialize MediaPipe engine, check cached model, and auto-download if missing
  useEffect(() => {
    isMountedRef.current = true;
    workerDisabledForEngineRef.current = false;
    fallbackCoordinatorRef.current = new WorkerFallbackCoordinator();
    const engine = new WebHandLandmarkerEngine();
    engine.setStatusListener((status) => {
      if (!isMountedRef.current || landmarkerRef.current !== engine) return;
      if (status.status === 'error') {
        setUiState((prev) => ({
          ...prev,
          handModelState: {
            status: 'error',
            message: status.error ?? 'Error interno en el motor de visión.',
          },
        }));
      }
    });
    landmarkerRef.current = engine;

    const processor = new HandInteractionProcessor({
      actionForGestureProvider: defaultActionFor,
      onGestureDetected: (detection) => {
        if (!shouldDispatchWebActions(isAccessibilityEnabledRef.current)) return;
        const action = defaultActionFor(detection.gesture);
        if (action === DeviceAction.NONE) return;
        executeControlAction(action, detection.gesture);
      },
      onWandClick: (point) => {
        if (!shouldDispatchWebActions(isAccessibilityEnabledRef.current)) return;
        dispatchWebWandClickAt(point.x, point.y, settingsRef.current.hapticFeedback);
      },
      onWandDrag: (event) => {
        if (!shouldDispatchWebActions(isAccessibilityEnabledRef.current)) return;
        dispatchWebWandDragPhase(
          event.phase,
          event.position.x,
          event.position.y,
          settingsRef.current.hapticFeedback,
        );
      },
    });
    processor.updateWandMode(settingsRef.current.wandPointerMode);
    if (typeof window !== 'undefined') {
      processor.updateViewportMetrics(window.innerWidth, window.innerHeight);
    }
    processorRef.current = processor;

    let cancelled = false;
    let autoDownloadStartedInEffect = false;
    let autoDownloadFinishedInEffect = false;
    engine.checkCachedModel().then((state) => {
      if (cancelled) return;
      setUiState((prev) => ({ ...prev, handModelState: state }));
      if (state.status === 'ready') {
        void initializeEngineWithErrorSync(engine, () => cancelled);
      } else if (!autoDownloadAttemptedRef.current) {
        autoDownloadAttemptedRef.current = true;
        autoDownloadStartedInEffect = true;
        const downloadGen = ++modelDownloadGenRef.current;
        void engine
          .downloadOfficialModel((progressState) => {
            if (!cancelled && isMountedRef.current && downloadGen === modelDownloadGenRef.current) {
              setUiState((prev) => ({ ...prev, handModelState: progressState }));
            }
          })
          .then((downloaded) => {
            if (!cancelled && isMountedRef.current && downloadGen === modelDownloadGenRef.current) {
              autoDownloadFinishedInEffect = true;
              setUiState((prev) => ({ ...prev, handModelState: downloaded }));
              if (downloaded.status === 'ready') {
                void initializeEngineWithErrorSync(
                  engine,
                  () => cancelled || !isMountedRef.current || downloadGen !== modelDownloadGenRef.current,
                );
              }
            }
          });
      }
    });

    const onVisibility = () => {
      if (!document.hidden && isActiveRef.current && videoRef.current && streamRef.current) {
        void videoRef.current.play().catch(() => {});
      }
    };
    const onResizeOrRotate = () => {
      processor.updateViewportMetrics(window.innerWidth, window.innerHeight);
      const vid = videoRef.current;
      if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
        processor.updateFrameMetrics(vid.videoWidth, vid.videoHeight, false);
      }
    };
    const onStorageSync = (ev: StorageEvent) => {
      if (
        ev.key !== null &&
        ev.key !== STORAGE_KEY_WAND_MODE &&
        ev.key !== STORAGE_KEY_ACCESSIBILITY &&
        ev.key !== STORAGE_KEY_CALIBRATION
      ) {
        return;
      }
      const nextCalibration = readStoredCalibrationSettings();
      const nextWandMode = readStoredWandMode();
      nextCalibration.wandPointerMode = nextWandMode;
      settingsRef.current = nextCalibration;
      processor.updateWandMode(nextWandMode);
      processor.updateMirrorHorizontal(nextCalibration.mirrorHorizontal);
      const nextAcc = readStoredAccessibilityEnabled();
      isAccessibilityEnabledRef.current = nextAcc;
      setUiState((prev) => ({
        ...prev,
        isAccessibilityEnabled: nextAcc,
        wandPointerMode: nextWandMode,
        telemetry: {
          ...prev.telemetry,
          wandMode: nextWandMode,
          mirrorHorizontal: nextCalibration.mirrorHorizontal,
        },
      }));
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResizeOrRotate);
    window.addEventListener('storage', onStorageSync);
    window.screen?.orientation?.addEventListener?.('change', onResizeOrRotate);

    return () => {
      cancelled = true;
      if (autoDownloadStartedInEffect && !autoDownloadFinishedInEffect) {
        autoDownloadAttemptedRef.current = false;
      }
      isMountedRef.current = false;
      cameraStartGenRef.current += 1;
      workerSessionGenRef.current += 1;
      isCapturingBitmapRef.current = false;
      isStartingCameraRef.current = false;
      isActiveRef.current = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResizeOrRotate);
      window.removeEventListener('storage', onStorageSync);
      window.screen?.orientation?.removeEventListener?.('change', onResizeOrRotate);
      cancelFrameSchedulers();
      bgRefs.current?.clearBackgroundTimersAndSession(true);
      processor.resetTransientTrackingOnStop(performance.now());
      wandCursorBus.publish({
        visible: false,
        x: 0.5,
        y: 0.5,
        isClickLocked: false,
        isDragging: false,
        actionProgress: 0,
        lastClickTimestamp: 0,
        frameTimeMs: performance.now(),
      });
      cameraHudBus.publish({
        handPoints: [],
        handConnections: HAND_CONNECTIONS,
        frameWidth: 0,
        frameHeight: 0,
        holdProgress: 0,
        isWandActive: false,
        isOnlyIndexPose: false,
        isWandDragging: false,
        isWandClickLocked: false,
        wandEntryProgress: 0,
      });
      cleanupWebActionExecutor();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      engineInitPromiseRef.current = null;
      fallbackCoordinatorRef.current?.reset();
      fallbackCoordinatorRef.current = null;
      if (workerClientRef.current) {
        retiredDroppedFramesRef.current += workerClientRef.current.getDroppedFramesCount();
        retiredWorkerStallsRef.current += workerClientRef.current.getStallCount();
        workerClientRef.current.dispose();
        workerClientRef.current = null;
      }
      engine.close();
    };
  }, [cancelFrameSchedulers, executeControlAction, initializeEngineWithErrorSync]);

  const syncStreamToVideoElement = useCallback(
    (video: HTMLVideoElement | null, stream: MediaStream | null, active: boolean) => {
      videoListenersCleanupRef.current?.();
      videoListenersCleanupRef.current = null;
      if (!active || !video || !stream) return;
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      const syncVideoMetrics = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          processorRef.current?.updateFrameMetrics(video.videoWidth, video.videoHeight, false);
        }
        processorRef.current?.updateViewportMetrics(window.innerWidth, window.innerHeight);
      };
      video.addEventListener('loadedmetadata', syncVideoMetrics);
      video.addEventListener('resize', syncVideoMetrics);
      syncVideoMetrics();
      void video.play().catch(() => {});
      videoListenersCleanupRef.current = () => {
        video.removeEventListener('loadedmetadata', syncVideoMetrics);
        video.removeEventListener('resize', syncVideoMetrics);
      };
    },
    [],
  );

  const attachVideoElement = useCallback(
    (el: HTMLVideoElement | null) => {
      const prev = videoRef.current;
      videoRef.current = el;
      if (el && el !== prev) {
        syncStreamToVideoElement(
          el,
          streamRef.current,
          isActiveRef.current && !cameraErrorRef.current,
        );
      } else if (!el) {
        videoListenersCleanupRef.current?.();
        videoListenersCleanupRef.current = null;
      }
    },
    [syncStreamToVideoElement],
  );

  // Reactively attach MediaStream whenever <video> mounts or active state changes
  useEffect(() => {
    syncStreamToVideoElement(
      videoRef.current,
      streamRef.current,
      uiState.isDetectorActive && !uiState.cameraError,
    );
    return () => {
      videoListenersCleanupRef.current?.();
      videoListenersCleanupRef.current = null;
    };
  }, [
    syncStreamToVideoElement,
    uiState.isDetectorActive,
    uiState.cameraError,
  ]);

  const stopCameraStream = useCallback(() => {
    cameraStartGenRef.current += 1;
    workerSessionGenRef.current += 1;
    isCapturingBitmapRef.current = false;
    isStartingCameraRef.current = false;
    startPromiseRef.current = null;
    isActiveRef.current = false;
    cancelFrameSchedulers();
    bgRefs.current?.clearBackgroundTimersAndSession(false);
    lastAnalysisPerfMsRef.current = 0;
    lastWaitingPollMsRef.current = 0;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    void tryExitPictureInPicture();
    cancelActiveWebDrag();
    processorRef.current?.resetTransientTrackingOnStop(performance.now());
    workerClientRef.current?.reset();
    if (fallbackCoordinatorRef.current?.isRecovering()) {
      fallbackCoordinatorRef.current.reset();
    }
    landmarkerRef.current?.resetTransientStates();
    wandCursorBus.publish({
      visible: false,
      x: 0.5,
      y: 0.5,
      isClickLocked: false,
      isDragging: false,
      actionProgress: 0,
      lastClickTimestamp: 0,
      frameTimeMs: performance.now(),
    });
    cameraHudBus.publish({
      handPoints: [],
      handConnections: HAND_CONNECTIONS,
      frameWidth: 0,
      frameHeight: 0,
      holdProgress: 0,
      isWandActive: false,
      isOnlyIndexPose: false,
      isWandDragging: false,
      isWandClickLocked: false,
      wandEntryProgress: 0,
    });
    lastTelemetryRef.current = null;
    lastProcessedVideoTimeRef.current = -1;
    lastTimeAdvancedAtRef.current = 0;
    setUiState((prev) => {
      const nextTelemetry = createInitialTelemetry();
      nextTelemetry.wandMode = settingsRef.current.wandPointerMode;
      nextTelemetry.mirrorHorizontal = settingsRef.current.mirrorHorizontal;
      return {
        ...prev,
        isDetectorActive: false,
        isBackgroundRunning: false,
        backgroundModeKind: 'none',
        backgroundError: null,
        backgroundFailureReason: null,
        isCameraTransitioning: false,
        userStoppedDetector: true,
        telemetry: nextTelemetry,
      };
    });
  }, [cancelFrameSchedulers]);

  const publishTelemetrySnapshot = useCallback(
    (
      processor: HandInteractionProcessor,
      nowMs: number,
      video: HTMLVideoElement | null,
      mirrorHorizontal: boolean,
    ) => {
      const snapshot = processor.buildTelemetrySnapshot();

      // Push fresh cursor target directly to WandCursorOverlay compositor bus (0ms latency, zero React commit)
      wandCursorBus.publish({
        visible:
          !snapshot.isUserSoftPaused && snapshot.isWandActive && snapshot.pointerPosition !== null,
        x: snapshot.pointerPosition?.x ?? 0.5,
        y: snapshot.pointerPosition?.y ?? 0.5,
        isClickLocked: snapshot.isWandClickLocked,
        isDragging: snapshot.isWandDragging,
        actionProgress: snapshot.wandActionProgress,
        lastClickTimestamp: snapshot.lastWandClickTimestamp,
        frameTimeMs: nowMs,
      });

      // Push 21-point hand skeleton & hold ring directly to CameraHudView canvas without React re-renders
      cameraHudBus.publish({
        handPoints: snapshot.handPoints,
        handConnections: snapshot.handConnections,
        frameWidth: snapshot.frameWidth,
        frameHeight: snapshot.frameHeight,
        holdProgress: snapshot.holdProgress,
        isWandActive: snapshot.isWandActive,
        isOnlyIndexPose: snapshot.isOnlyIndexPose,
        isWandDragging: snapshot.isWandDragging,
        isWandClickLocked: snapshot.isWandClickLocked,
        wandEntryProgress: snapshot.wandEntryProgress,
      });

      // Keep React commits strictly for discrete HUD state edges (pills / banners / mode switches)
      const prevSnap = lastTelemetryRef.current;
      const discreteChanged =
        !prevSnap ||
        prevSnap.isWandActive !== snapshot.isWandActive ||
        prevSnap.isWandClickLocked !== snapshot.isWandClickLocked ||
        prevSnap.isWandDragging !== snapshot.isWandDragging ||
        prevSnap.isOnlyIndexPose !== snapshot.isOnlyIndexPose ||
        (prevSnap.wandEntryProgress > 0.04) !== (snapshot.wandEntryProgress > 0.04) ||
        prevSnap.egoMotionSuppressed !== snapshot.egoMotionSuppressed ||
        prevSnap.isUserSoftPaused !== snapshot.isUserSoftPaused ||
        prevSnap.lastWandClickTimestamp !== snapshot.lastWandClickTimestamp ||
        prevSnap.lastDetectionTimestamp !== snapshot.lastDetectionTimestamp ||
        prevSnap.handsDetectedCount !== snapshot.handsDetectedCount ||
        prevSnap.activeStaticHandPose !== snapshot.activeStaticHandPose ||
        prevSnap.pipelineStage !== snapshot.pipelineStage ||
        prevSnap.frameWidth !== snapshot.frameWidth ||
        prevSnap.frameHeight !== snapshot.frameHeight ||
        prevSnap.isMediaPipeActive !== snapshot.isMediaPipeActive ||
        prevSnap.pipelineBackend !== snapshot.pipelineBackend ||
        prevSnap.activeDelegate !== snapshot.activeDelegate;

      const metricsDue =
        prevSnap !== null &&
        nowMs - lastUiTelemetryAtRef.current >= 400 &&
        (prevSnap.fps !== snapshot.fps ||
          prevSnap.inferenceLatencyP50Ms !== snapshot.inferenceLatencyP50Ms ||
          prevSnap.inferenceLatencyP95Ms !== snapshot.inferenceLatencyP95Ms ||
          prevSnap.inferenceLatencyP99Ms !== snapshot.inferenceLatencyP99Ms ||
          prevSnap.droppedFramesCount !== snapshot.droppedFramesCount ||
          prevSnap.workerStallCount !== snapshot.workerStallCount);

      if (discreteChanged || metricsDue) {
        lastUiTelemetryAtRef.current = nowMs;
        lastTelemetryRef.current = snapshot;
        setUiState((prev) => ({ ...prev, telemetry: snapshot }));
      }

      const bgSession = bgRefs.current?.backgroundSessionRef.current;
      const lastPipSyncAt = bgRefs.current?.lastPipSyncAtRef;
      if (video && bgSession && lastPipSyncAt && nowMs - lastPipSyncAt.current >= 30) {
        lastPipSyncAt.current = nowMs;
        bgSession.syncFrame({
          video,
          telemetry: snapshot,
          isDetectorActive: isActiveRef.current,
          isCameraTransitioning: false,
          cameraError: null,
          mirrorHorizontal,
          handModelState: handModelStateRef.current,
        });
      }
    },
    [],
  );

  const applyDetectionOutput = useCallback(
    (
      processor: HandInteractionProcessor,
      output: ProcessedHandFrameOutput | null,
      nowMs: number,
      settings: ReturnType<typeof minimalistDefaults>,
      video: HTMLVideoElement | null,
    ) => {
      if (output) {
        const { analysis, pointerSpeed } = output;
        processor.updatePredictedRoi(analysis.bounds);
        processor.updateMediaPipeTelemetry({
          points21: analysis.points21,
          handSide: output.primaryHandSide,
          connections: HAND_CONNECTIONS,
          staticPoseLabel: analysis.staticPoseLabel,
          fingerCount: analysis.fingerCount,
          wristAngleDeg: analysis.wristAngleDeg,
          avgZ: analysis.avgZ,
          pinchRatio: analysis.pinchRatio,
          pinchDistanceCm: analysis.pinchDistanceCm,
          speed: pointerSpeed,
        });
        processor.processHandFrame(
          {
            source: DetectionSource.MEDIAPIPE_21,
            smoothX: analysis.palmCenter.x,
            smoothY: analysis.palmCenter.y,
            avgZ: analysis.avgZ,
            palmSpan: analysis.palmSpan,
            wristAngleDeg: analysis.wristAngleDeg,
            wristAngleRad: analysis.wristAngleRad,
            fingerCount: analysis.fingerCount,
            pinchRatio: analysis.pinchRatio,
            isPinched: analysis.isPinched || analysis.pinchRatio < 0.34,
            isOpenPinch: !analysis.isPinched && analysis.pinchRatio > 0.46,
            pinchDistanceCm: analysis.pinchDistanceCm,
            hasPinchDistance: true,
            enforcePalmHoldFingerGate: true,
            staticPose: analysis.staticPose,
            airPushDetected: output.airPushDetected,
            pinchConfidence: analysis.pinchDistanceCm !== null ? 0.96 : 0.94,
            speed: pointerSpeed,
            indexTipX: analysis.primaryIndexTip.x,
            indexTipY: analysis.primaryIndexTip.y,
            indexMcpX: analysis.indexMcp.x,
            indexMcpY: analysis.indexMcp.y,
            middleMcpX: analysis.middleMcp.x,
            middleMcpY: analysis.middleMcp.y,
            rawIndexTipX: analysis.rawIndexTip?.x,
            rawIndexTipY: analysis.rawIndexTip?.y,
            rawIndexMcpX: analysis.rawIndexMcp?.x,
            rawIndexMcpY: analysis.rawIndexMcp?.y,
            rawMiddleMcpX: analysis.rawMiddleMcp?.x,
            rawMiddleMcpY: analysis.rawMiddleMcp?.y,
            indexStraightnessCos: analysis.indexStraightnessCos,
            indexReachRatio: analysis.indexReachRatio,
            isOnlyIndexExtended: analysis.isOnlyIndexExtended,
            isThumbExtended: analysis.isThumbExtended,
            isTwoFingerWand: analysis.isTwoFingerWand,
            isTwoFingerSympathetic: analysis.isTwoFingerSympathetic,
            twoFingerSpreadCos: analysis.twoFingerSpreadCos,
            twoFingerSpreadRatio: analysis.twoFingerSpreadRatio,
            isTwoFingersTogether: analysis.isTwoFingersTogether,
            twoFingerCenterX: analysis.twoFingerCenter.x,
            twoFingerCenterY: analysis.twoFingerCenter.y,
            isOpenPalmNeutral: analysis.isOpenPalmNeutral,
          },
          settings,
          nowMs,
        );
      } else {
        processor.onMediaPipeTransientMiss();
        processor.resetHandTrackingOutputs(nowMs, settings.wandPointerMode);
      }

      publishTelemetrySnapshot(processor, nowMs, video, settings.mirrorHorizontal);
    },
    [publishTelemetrySnapshot],
  );

  const runAnalysisLoop = useCallback(() => {
    cancelFrameSchedulers();

    const processFrameAt = (rawNowMs: number, fromVideoFrameCallback: boolean) => {
      if (!isActiveRef.current) return;
      const nowMs = normalizeAnalysisClockMs({
        rawNowMs,
        lastAnalysisMs: lastAnalysisPerfMsRef.current,
        systemNowMs: performance.now(),
      });
      const processor = processorRef.current;
      const engine = landmarkerRef.current;
      const workerClient = workerClientRef.current;
      const video = videoRef.current;
      const settings = settingsRef.current;

      if (processor && engine && video) {
        const wandEnabled = settings.wandPointerMode !== WandPointerMode.OFF;
        const workerReady = workerClient?.isReady() ?? false;
        const workerReinitializing = workerClient?.isReinitializing() ?? false;
        const engineReady = engine.isReady();
        const ready = workerReady || engineReady;
        const highCadenceWand =
          ready &&
          (processor.isWandCursorActive() ||
            processor.isWandTrackingSoon() ||
            (wandEnabled && processor.hasRecentHandPresence(nowMs, 500)));
        const targetInterval = processor.isUserSoftPaused
          ? 260
          : fromVideoFrameCallback && highCadenceWand
            ? 0
            : highCadenceWand
              ? 6
              : settings.intervalMs;

        const effectiveInterval =
          ready || processor.isUserSoftPaused
            ? targetInterval
            : Math.max(targetInterval, 120);
        const lastGateMs =
          ready || processor.isUserSoftPaused
            ? processor.lastAnalyzedTimeMs()
            : lastWaitingPollMsRef.current;

        if (nowMs - lastGateMs >= effectiveInterval) {
          const trackLive =
            streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live') ?? false;
          const decision = evaluateVideoFrameProcessing({
            readyState: video.readyState,
            videoWidth: video.videoWidth,
            videoHeight: video.videoHeight,
            trackLive,
            currentTime: video.currentTime,
            lastProcessedVideoTime: lastProcessedVideoTimeRef.current,
            lastTimeAdvancedAtMs: lastTimeAdvancedAtRef.current,
            nowMs,
          });

          const route = decideAnalysisFrameRoute({
            isUserSoftPaused: processor.isUserSoftPaused,
            workerReady,
            engineReady,
            workerReinitializing,
            decisionStatus: decision.status,
            fromVideoFrameCallback,
            trackLive,
            videoReadyState: video.readyState,
            videoWidth: video.videoWidth,
          });

          if (route === 'skip') {
            return;
          }

          if (route === 'worker_submit' && workerClient) {
            if (isCapturingBitmapRef.current || workerClient.isInFlight(nowMs)) {
              if (
                shouldCountExternalDrop({
                  currentTime: video.currentTime,
                  lastDroppedVideoTime: lastDroppedVideoTimeRef.current,
                  fromVideoFrameCallback,
                })
              ) {
                lastDroppedVideoTimeRef.current = video.currentTime;
                workerClient.recordExternalFrameDrop();
              }
              return;
            }
            const frameWidth = video.videoWidth;
            const frameHeight = video.videoHeight;
            const captureGen = workerSessionGenRef.current;
            const enableAirPush = defaultActionFor(GestureType.AIR_PUSH) !== DeviceAction.NONE;
            const settingsSnapshot = { ...settings };
            isCapturingBitmapRef.current = true;
            void createImageBitmap(video)
              .then((bitmap) => {
                isCapturingBitmapRef.current = false;
                if (
                  !isActiveRef.current ||
                  captureGen !== workerSessionGenRef.current ||
                  processor.isUserSoftPaused ||
                  !workerClient.isReady()
                ) {
                  bitmap.close();
                  return null;
                }
                const submitNowMs = normalizeAnalysisClockMs({
                  rawNowMs: nowMs,
                  lastAnalysisMs: lastAnalysisPerfMsRef.current,
                  systemNowMs: performance.now(),
                });
                const submitPromise = workerClient.submitBitmapFrame({
                  bitmap,
                  nowMs: submitNowMs,
                  mirrorHorizontal: settingsSnapshot.mirrorHorizontal,
                  enableAirPush,
                  frameWidth,
                  frameHeight,
                });
                if (!submitPromise) {
                  return null;
                }
                lastAnalysisPerfMsRef.current = submitNowMs;
                lastProcessedVideoTimeRef.current = decision.nextProcessedVideoTime;
                lastTimeAdvancedAtRef.current = decision.nextTimeAdvancedAtMs;
                processor.updateViewportMetrics(window.innerWidth, window.innerHeight);
                if (frameWidth > 0 && frameHeight > 0) {
                  processor.updateFrameMetrics(frameWidth, frameHeight, false);
                }
                processor.setMediaPipeActive(true);
                processor.recordCommittedFrame(submitNowMs);
                return submitPromise;
              })
              .then((workerResult) => {
                if (
                  !workerResult ||
                  !isActiveRef.current ||
                  captureGen !== workerSessionGenRef.current ||
                  processor.isUserSoftPaused
                ) {
                  return;
                }
                const completionNowMs = Math.max(workerResult.nowMs, performance.now());
                processor.updateViewportMetrics(window.innerWidth, window.innerHeight);
                if (workerResult.frameWidth > 0 && workerResult.frameHeight > 0) {
                  processor.updateFrameMetrics(
                    workerResult.frameWidth,
                    workerResult.frameHeight,
                    false,
                  );
                }
                processor.updatePipelineDiagnostics({
                  pipelineBackend: 'worker',
                  activeDelegate: workerResult.delegate ?? workerClient.getActiveDelegate(),
                  inferenceLatencyMs:
                    workerResult.inferenceLatencyMs ?? workerClient.getLastInferenceLatencyMs(),
                  recordLatencySample: true,
                  droppedFramesCount:
                    retiredDroppedFramesRef.current + workerClient.getDroppedFramesCount(),
                  workerStallCount:
                    retiredWorkerStallsRef.current + workerClient.getStallCount(),
                });
                applyDetectionOutput(
                  processor,
                  workerResult.output,
                  completionNowMs,
                  settingsSnapshot,
                  videoRef.current,
                );
              })
              .catch(() => {
                isCapturingBitmapRef.current = false;
              });
            return;
          }

          lastAnalysisPerfMsRef.current = nowMs;
          processor.updateViewportMetrics(window.innerWidth, window.innerHeight);
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            processor.updateFrameMetrics(video.videoWidth, video.videoHeight, false);
          }

          if (route === 'main_detect') {
            lastProcessedVideoTimeRef.current = decision.nextProcessedVideoTime;
            lastTimeAdvancedAtRef.current = decision.nextTimeAdvancedAtMs;
            processor.setMediaPipeActive(true);
            processor.recordCommittedFrame(nowMs);
            const enableAirPush = defaultActionFor(GestureType.AIR_PUSH) !== DeviceAction.NONE;
            const output = engine.detectVideoFrame(
              video,
              nowMs,
              settings.mirrorHorizontal,
              enableAirPush,
            );
            processor.updatePipelineDiagnostics({
              pipelineBackend: 'main',
              activeDelegate: engine.getActiveDelegate(),
              inferenceLatencyMs: engine.getLastInferenceLatencyMs(),
              recordLatencySample: true,
              droppedFramesCount:
                retiredDroppedFramesRef.current + (workerClient?.getDroppedFramesCount() ?? 0),
              workerStallCount:
                retiredWorkerStallsRef.current + (workerClient?.getStallCount() ?? 0),
            });
            applyDetectionOutput(processor, output, nowMs, settings, video);
            return;
          }

          const backend =
            route === 'worker_stalled' || route === 'waiting_reinit'
              ? 'worker'
              : engineReady
                ? 'main'
                : 'none';
          processor.setMediaPipeActive(ready);
          processor.updatePipelineDiagnostics({
            pipelineBackend: backend,
            activeDelegate:
              backend === 'worker'
                ? workerClient?.getActiveDelegate() ?? null
                : engineReady
                  ? engine.getActiveDelegate()
                  : null,
            inferenceLatencyMs:
              backend === 'worker'
                ? workerClient?.getLastInferenceLatencyMs() ?? 0
                : engineReady
                  ? engine.getLastInferenceLatencyMs()
                  : 0,
            droppedFramesCount:
              retiredDroppedFramesRef.current + (workerClient?.getDroppedFramesCount() ?? 0),
            workerStallCount:
              retiredWorkerStallsRef.current + (workerClient?.getStallCount() ?? 0),
          });

          if (route === 'soft_paused') {
            processor.recordCommittedFrame(nowMs);
          } else if (route === 'worker_stalled' || route === 'main_stalled') {
            lastWaitingPollMsRef.current = nowMs;
            lastProcessedVideoTimeRef.current = decision.nextProcessedVideoTime;
            lastTimeAdvancedAtRef.current = decision.nextTimeAdvancedAtMs;
            processor.onMediaPipeTransientMiss();
            processor.resetHandTrackingOutputs(nowMs, settings.wandPointerMode);
          } else if (route === 'waiting_reinit') {
            lastWaitingPollMsRef.current = nowMs;
          } else {
            lastWaitingPollMsRef.current = nowMs;
            lastProcessedVideoTimeRef.current = -1;
            lastTimeAdvancedAtRef.current = 0;
            processor.onMediaPipeTransientMiss();
            processor.resetHandTrackingOutputs(nowMs, settings.wandPointerMode);
          }

          publishTelemetrySnapshot(processor, nowMs, video, settings.mirrorHorizontal);
        }
      }
    };

    processFrameRef.current = processFrameAt;

    type VideoWithRvfc = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };

    const scheduleVideoOrRaf = () => {
      if (!isActiveRef.current) return;
      if (rvfcWatchdogTimerRef.current !== null) {
        window.clearTimeout(rvfcWatchdogTimerRef.current);
        rvfcWatchdogTimerRef.current = null;
      }
      const pipWin = bgRefs.current?.backgroundSessionRef.current?.pipWindow;
      const isBgRunning = bgRefs.current?.isBackgroundRunningRef.current ?? false;
      const pipRaf = bgRefs.current?.pipRafRef;
      if (pipWin && !pipWin.closed && isBgRunning && pipRaf) {
        const id = pipWin.requestAnimationFrame(() => {
          pipRaf.current = null;
          processFrameAt(performance.now(), false);
          scheduleVideoOrRaf();
        });
        pipRaf.current = { win: pipWin, id };
        return;
      }

      const vid = videoRef.current as VideoWithRvfc | null;
      if (
        !document.hidden &&
        vid &&
        typeof vid.requestVideoFrameCallback === 'function' &&
        vid.readyState >= 2
      ) {
        const id = vid.requestVideoFrameCallback((now) => {
          if (rvfcWatchdogTimerRef.current !== null) {
            window.clearTimeout(rvfcWatchdogTimerRef.current);
            rvfcWatchdogTimerRef.current = null;
          }
          rvfcHandleRef.current = null;
          processFrameAt(now, true);
          scheduleVideoOrRaf();
        });
        rvfcHandleRef.current = { video: vid, id };
        rvfcWatchdogTimerRef.current = window.setTimeout(() => {
          rvfcWatchdogTimerRef.current = null;
          if (!isActiveRef.current) return;
          if (rvfcHandleRef.current) {
            const stale = rvfcHandleRef.current;
            (stale.video as VideoWithRvfc).cancelVideoFrameCallback?.(stale.id);
            rvfcHandleRef.current = null;
          }
          processFrameAt(performance.now(), false);
          scheduleVideoOrRaf();
        }, 220);
      } else {
        rafRef.current = requestAnimationFrame((now) => {
          processFrameAt(now, false);
          scheduleVideoOrRaf();
        });
      }
    };

    scheduleVideoOrRaf();
  }, [applyDetectionOutput, cancelFrameSchedulers, publishTelemetrySnapshot]);

  const startDetector = useCallback(async (): Promise<{
    active: boolean;
    cameraError: string | null;
    denied: boolean;
  }> => {
    if (isActiveRef.current) {
      return { active: true, cameraError: null, denied: false };
    }
    if (startPromiseRef.current) {
      return startPromiseRef.current;
    }
    if (!isMountedRef.current) {
      return { active: false, cameraError: 'Vista desmontada', denied: false };
    }

    let currentPromise: Promise<{
      active: boolean;
      cameraError: string | null;
      denied: boolean;
    }> | null = null;

    const runStart = async () => {
      isStartingCameraRef.current = true;
      const startGen = ++cameraStartGenRef.current;
      setUiState((prev) => ({
        ...prev,
        isCameraTransitioning: true,
        cameraError: null,
        userStoppedDetector: false,
      }));

      if (!navigator.mediaDevices?.getUserMedia) {
        const errMsg = 'Cámara frontal no disponible en este navegador';
        isStartingCameraRef.current = false;
        setUiState((prev) => ({
          ...prev,
          isCameraTransitioning: false,
          isDetectorActive: false,
          cameraError: errMsg,
        }));
        return { active: false, cameraError: errMsg, denied: false };
      }

      let acquiredStream: MediaStream | null = null;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 60 },
          },
          audio: false,
        });
        acquiredStream = stream;

        if (!isMountedRef.current || cameraStartGenRef.current !== startGen) {
          stream.getTracks().forEach((track) => track.stop());
          return { active: false, cameraError: 'Inicio cancelado', denied: false };
        }

        streamRef.current = stream;
        const facingMode = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
        const mirror = resolveMirrorForFacingMode(facingMode);
        settingsRef.current = { ...settingsRef.current, mirrorHorizontal: mirror };
        processorRef.current?.updateMirrorHorizontal(mirror);
        lastProcessedVideoTimeRef.current = -1;
        lastTimeAdvancedAtRef.current = 0;
        setHasCameraPermission(true);
        setCameraPermissionState('granted');

        syncStreamToVideoElement(videoRef.current, stream, true);

        if (landmarkerRef.current) {
          const cached = await landmarkerRef.current.checkCachedModel();
          if (!isMountedRef.current || cameraStartGenRef.current !== startGen) {
            stream.getTracks().forEach((track) => track.stop());
            if (streamRef.current === stream) {
              streamRef.current = null;
            }
            return { active: false, cameraError: 'Inicio cancelado', denied: false };
          }
          setUiState((prev) => ({ ...prev, handModelState: cached }));
          if (cached.status === 'ready') {
            void initializeEngineWithErrorSync(
              landmarkerRef.current,
              () => !isMountedRef.current || cameraStartGenRef.current !== startGen,
            );
          }
        }

        isStartingCameraRef.current = false;
        isActiveRef.current = true;
        setUiState((prev) => ({
          ...prev,
          isDetectorActive: true,
          isCameraTransitioning: false,
          cameraError: null,
          telemetry: {
            ...prev.telemetry,
            mirrorHorizontal: mirror,
          },
        }));

        runAnalysisLoop();
        return { active: true, cameraError: null, denied: false };
      } catch (err) {
        acquiredStream?.getTracks().forEach((track) => track.stop());
        isStartingCameraRef.current = false;
        if (!isMountedRef.current || cameraStartGenRef.current !== startGen) {
          return { active: false, cameraError: 'Inicio cancelado', denied: false };
        }
        const errName = err instanceof DOMException ? err.name : '';
        const denied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
        if (denied) {
          setHasCameraPermission(false);
          setCameraPermissionState('denied');
        }
        const errMsg = denied
          ? 'Permiso de cámara requerido o revocado'
          : 'Error al iniciar la cámara frontal';
        setUiState((prev) => ({
          ...prev,
          isDetectorActive: false,
          isCameraTransitioning: false,
          cameraError: errMsg,
        }));
        return { active: false, cameraError: errMsg, denied };
      } finally {
        if (currentPromise && startPromiseRef.current === currentPromise) {
          startPromiseRef.current = null;
        }
      }
    };

    currentPromise = runStart();
    startPromiseRef.current = currentPromise;
    return currentPromise;
  }, [
    initializeEngineWithErrorSync,
    runAnalysisLoop,
    setCameraPermissionState,
    setHasCameraPermission,
    syncStreamToVideoElement,
  ]);

  // Support ?autostart=1 for automated flows
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      void startDetector();
    }
  }, [startDetector]);

  const handleToggleSoftPause = useCallback(() => {
    const processor = processorRef.current;
    if (!processor) return;
    const paused = processor.toggleUserSoftPause();
    if (paused) {
      wandCursorBus.publish({
        visible: false,
        x: 0.5,
        y: 0.5,
        isClickLocked: false,
        isDragging: false,
        actionProgress: 0,
        lastClickTimestamp: 0,
      });
    }
    setUiState((prev) => ({
      ...prev,
      telemetry: {
        ...prev.telemetry,
        isUserSoftPaused: paused,
        ...(paused
          ? {
              isWandActive: false,
              isWandClickLocked: false,
              isWandDragging: false,
              pointerPosition: null,
            }
          : {}),
        pipelineStage: paused
          ? PipelineStage.SLEEP_USER_PAUSED
          : PipelineStage.ACTIVE_TRACKING,
      },
    }));
  }, []);

  useEffect(() => {
    toggleSoftPauseRef.current = handleToggleSoftPause;
    stopCameraRef.current = stopCameraStream;
  }, [handleToggleSoftPause, stopCameraStream]);

  const background = useBackgroundSessionController({
    isDetectorActive: uiState.isDetectorActive,
    isUserSoftPaused: uiState.telemetry.isUserSoftPaused,
    isBackgroundRunning: uiState.isBackgroundRunning,
    isMountedRef,
    isActiveRef,
    videoRef,
    settingsRef,
    handModelStateRef,
    lastTelemetryRef,
    processFrameRef,
    startDetector,
    runAnalysisLoop,
    toggleSoftPauseRef,
    stopCameraRef,
    setUiState,
  });

  bgRefs.current = {
    backgroundSessionRef: background.backgroundSessionRef,
    isBackgroundRunningRef: background.isBackgroundRunningRef,
    pipRafRef: background.pipRafRef,
    lastPipSyncAtRef: background.lastPipSyncAtRef,
    clearBackgroundTimersAndSession: background.clearBackgroundTimersAndSession,
  };

  const handleSetAccessibilityEnabled = useCallback((enabled: boolean) => {
    isAccessibilityEnabledRef.current = enabled;
    writeStoredAccessibilityEnabled(enabled);
    setUiState((prev) => ({ ...prev, isAccessibilityEnabled: enabled }));
  }, []);

  const handleChangeWandMode = useCallback((mode: WandPointerMode) => {
    const nextSettings = { ...settingsRef.current, wandPointerMode: mode };
    settingsRef.current = nextSettings;
    writeStoredWandMode(mode);
    writeStoredCalibrationSettings(nextSettings);
    processorRef.current?.updateWandMode(mode);
    setUiState((prev) => ({
      ...prev,
      wandPointerMode: mode,
      telemetry: {
        ...prev.telemetry,
        wandMode: mode,
        ...(mode === WandPointerMode.OFF
          ? {
              isWandActive: false,
              isWandClickLocked: false,
              isWandDragging: false,
              pointerPosition: null,
              wandEntryProgress: 0,
              wandActionProgress: 0,
            }
          : {}),
      },
    }));
    if (mode === WandPointerMode.OFF) {
      wandCursorBus.publish({
        visible: false,
        x: 0.5,
        y: 0.5,
        isClickLocked: false,
        isDragging: false,
        actionProgress: 0,
        lastClickTimestamp: 0,
      });
    }
  }, []);

  return {
    uiState,
    hasCameraPermission,
    cameraPermissionState,
    hasNotificationPermission,
    attachVideoElement,
    startDetector,
    stopCameraStream,
    handleToggleSoftPause,
    handleToggleBackground: background.handleToggleBackground,
    handleSetAccessibilityEnabled,
    requestNotificationPermission,
    handleDownloadHandModel,
    handleCancelDownloadHandModel,
    handleChangeWandMode,
    handleDismissBackgroundError: background.handleDismissBackgroundError,
  };
}
