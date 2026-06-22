import { useMemo } from 'react';

export function useDirty<T extends Record<string, unknown>>(current: T, initial: T | null): boolean {
  return useMemo(() => {
    if (!initial) return true;
    return JSON.stringify(current) !== JSON.stringify(initial);
  }, [current, initial]);
}
