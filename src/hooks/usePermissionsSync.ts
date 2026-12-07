import { useCallback, useEffect, useState } from 'react';

export type CameraPermissionState = 'granted' | 'denied' | 'prompt';

export function usePermissionsSync() {
  const [hasCameraPermission, setHasCameraPermission] = useState(false);
  const [cameraPermissionState, setCameraPermissionState] =
    useState<CameraPermissionState>('prompt');
  const [hasNotificationPermission, setHasNotificationPermission] = useState<boolean>(() =>
    typeof Notification !== 'undefined' && Notification.permission === 'granted',
  );

  // Sync live browser camera & notification permission state when supported (single query per permission)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let active = true;
    const cleanups: Array<() => void> = [];

    navigator.permissions
      .query({ name: 'camera' as PermissionName })
      .then((status) => {
        if (!active) return;
        const apply = () => {
          const s: CameraPermissionState =
            status.state === 'granted' || status.state === 'denied' ? status.state : 'prompt';
          setCameraPermissionState(s);
          setHasCameraPermission(s === 'granted');
        };
        apply();
        status.onchange = apply;
        cleanups.push(() => {
          status.onchange = null;
        });
      })
      .catch(() => {});

    navigator.permissions
      .query({ name: 'notifications' as PermissionName })
      .then((status) => {
        if (!active) return;
        const apply = () => {
          setHasNotificationPermission(status.state === 'granted');
        };
        apply();
        status.onchange = apply;
        cleanups.push(() => {
          status.onchange = null;
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const syncNotificationOnVisible = () => {
      if (typeof Notification !== 'undefined') {
        setHasNotificationPermission(Notification.permission === 'granted');
      }
    };
    document.addEventListener('visibilitychange', syncNotificationOnVisible);
    return () => {
      document.removeEventListener('visibilitychange', syncNotificationOnVisible);
    };
  }, []);

  const requestNotificationPermission = useCallback(async (): Promise<boolean> => {
    if (typeof Notification === 'undefined') {
      setHasNotificationPermission(false);
      return false;
    }
    if (Notification.permission === 'granted') {
      setHasNotificationPermission(true);
      return true;
    }
    if (Notification.permission === 'denied') {
      setHasNotificationPermission(false);
      return false;
    }
    try {
      const status = await Notification.requestPermission();
      const granted = status === 'granted';
      setHasNotificationPermission(granted);
      return granted;
    } catch {
      setHasNotificationPermission(false);
      return false;
    }
  }, []);

  return {
    hasCameraPermission,
    setHasCameraPermission,
    cameraPermissionState,
    setCameraPermissionState,
    hasNotificationPermission,
    requestNotificationPermission,
  };
}
