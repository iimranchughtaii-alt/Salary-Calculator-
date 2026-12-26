import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Capture install prompt globally at module load so early Chrome events are never missed
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalInstalled = false;
const listeners = new Set<() => void>();

function notifySubscribers() {
  listeners.forEach((cb) => cb());
}

function detectStandaloneOrNative(): boolean {
  if (import.meta.env.VITE_IS_NATIVE_BUILD === 'true') {
    return true;
  }
  try {
    if (Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'web') {
      return true;
    }
  } catch {
    // Ignore when Capacitor bridge is absent
  }
  if (typeof window === 'undefined') {
    return false;
  }
  const { protocol } = window.location;
  if (protocol === 'capacitor:' || protocol === 'file:' || protocol === 'app:') {
    return true;
  }
  if (document.referrer.startsWith('android-app://')) {
    return true;
  }
  if ((window.navigator as unknown as { standalone?: boolean }).standalone === true) {
    return true;
  }
  if (
    window.matchMedia?.(
      '(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)'
    )?.matches
  ) {
    return true;
  }
  return false;
}

if (typeof window !== 'undefined') {
  globalInstalled = detectStandaloneOrNative();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    globalInstalled = true;
    globalDeferredPrompt = null;
    notifySubscribers();
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => globalDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' ? globalInstalled || detectStandaloneOrNative() : false
  );
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDeferredPrompt(globalDeferredPrompt);
      setIsInstalled(globalInstalled || detectStandaloneOrNative());
    };

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));
    setIsAndroid(/android/.test(userAgent));

    listeners.add(sync);
    sync();

    return () => {
      listeners.delete(sync);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const promptEvent = globalDeferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      // Chromium consumes the event after one prompt call regardless of outcome
      globalDeferredPrompt = null;
      if (outcome === 'accepted') {
        globalInstalled = true;
      }
      notifySubscribers();
      return outcome === 'accepted';
    } catch {
      globalDeferredPrompt = null;
      notifySubscribers();
      return false;
    }
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    isAndroid,
    install,
  };
}
