import { useEffect, useState } from 'react';

export function useWakeLock(active: boolean): {
  supported: boolean;
  locked: boolean;
} {
  const supported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof navigator.wakeLock?.request === 'function';

  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!active || !supported) {
      setLocked(false);
      return;
    }

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
        setLocked(true);
        lock.addEventListener('release', () => {
          if (!cancelled) {
            setLocked(false);
          }
        });
      } catch {
        if (!cancelled) {
          setLocked(false);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && (!sentinel || sentinel.released)) {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {
          // ignore
        });
      }
      setLocked(false);
    };
  }, [active, supported]);

  return { supported, locked };
}
