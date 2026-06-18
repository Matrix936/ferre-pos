import { useEffect, useRef } from 'react';

interface SerialPollingOptions {
  enabled?: boolean;
  runImmediately?: boolean;
  pauseWhenHidden?: boolean;
}

export function useSerialPolling(
  task: (signal: AbortSignal) => void | Promise<void>,
  delayMs: number,
  {
    enabled = true,
    runImmediately = true,
    pauseWhenHidden = true,
  }: SerialPollingOptions = {},
) {
  const taskRef = useRef(task);

  useEffect(() => {
    taskRef.current = task;
  }, [task]);

  useEffect(() => {
    if (!enabled || delayMs <= 0) return undefined;

    let active = true;
    let running = false;
    let timeoutId: number | null = null;
    const controller = new AbortController();

    const clearScheduledRun = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const schedule = () => {
      if (!active) return;
      clearScheduledRun();
      timeoutId = window.setTimeout(() => {
        void run();
      }, delayMs);
    };

    const run = async () => {
      if (!active || running) return;
      if (pauseWhenHidden && document.visibilityState === 'hidden') {
        schedule();
        return;
      }

      running = true;
      try {
        await taskRef.current(controller.signal);
      } finally {
        running = false;
        schedule();
      }
    };

    const handleVisibilityChange = () => {
      if (
        active
        && pauseWhenHidden
        && document.visibilityState === 'visible'
        && !running
      ) {
        clearScheduledRun();
        void run();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (runImmediately) {
      void run();
    } else {
      schedule();
    }

    return () => {
      active = false;
      controller.abort();
      clearScheduledRun();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [delayMs, enabled, pauseWhenHidden, runImmediately]);
}
