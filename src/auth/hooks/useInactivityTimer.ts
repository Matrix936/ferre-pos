import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'];
const RESET_THROTTLE_MS = 1000;
const CHECK_INTERVAL_MS = 1000;
export const SESSION_LOCK_KEY = 'ferre-pos:session-locked';

export function useInactivityTimer(timeoutMs: number, enabled: boolean) {
  const [locked, setLocked] = useState<boolean>(
    () => enabled && sessionStorage.getItem(SESSION_LOCK_KEY) !== null,
  );
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const lastActivityRef = useRef(Date.now());
  const lastResetRef = useRef(0);

  useEffect(() => {
    void invoke('set_session_lock_blocker', { enabled: locked }).catch(() => undefined);
    if (locked) {
      sessionStorage.setItem(SESSION_LOCK_KEY, Date.now().toString());
    }
    return () => {
      if (locked) {
        void invoke('set_session_lock_blocker', { enabled: false }).catch(() => undefined);
      }
    };
  }, [locked]);

  useEffect(() => {
    if (!enabled) {
      sessionStorage.removeItem(SESSION_LOCK_KEY);
      return;
    }

    lastActivityRef.current = Date.now();

    const handleActivity = () => {
      if (lockedRef.current) return;
      const now = Date.now();
      if (now - lastResetRef.current < RESET_THROTTLE_MS) return;
      lastResetRef.current = now;
      lastActivityRef.current = now;
    };

    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, handleActivity, { passive: true }));

    const interval = window.setInterval(() => {
      if (lockedRef.current) return;
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        setLocked(true);
      }
    }, CHECK_INTERVAL_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, handleActivity));
      window.clearInterval(interval);
    };
  }, [enabled, timeoutMs]);

  const unlock = () => {
    const now = Date.now();
    lastActivityRef.current = now;
    lastResetRef.current = now;
    sessionStorage.removeItem(SESSION_LOCK_KEY);
    setLocked(false);
  };

  return { locked, unlock };
}