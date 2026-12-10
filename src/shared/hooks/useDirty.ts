import { useMemo } from 'react';

export function useDirty<T extends Record<string, unknown>>(current: T, initial: T | null): boolean {
  return useMemo(() => {
    if (!initial) return true;
    const keys = Object.keys(current) as (keyof T)[];
    for (const key of keys) {
      if (current[key] !== initial[key]) return true;
    }
    return false;
  }, [current, initial]);
}
