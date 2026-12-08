import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

const DISMISSED_KEY = 'skatequest:pwa-install-dismissed';
const configuredBaseUrl = (process.env.EXPO_PUBLIC_BASE_URL ?? '').replace(/\/$/, '');

export function isGitHubPagesHostname(hostname: string): boolean {
  const labels = hostname.toLowerCase().replace(/\.$/, '').split('.');

  return (
    labels.length === 3 &&
    Boolean(labels[0]) &&
    labels[1] === 'github' &&
    labels[2] === 'io'
  );
}

function getRuntimeBaseUrl(): string {
  if (configuredBaseUrl) return configuredBaseUrl;
  if (typeof window === 'undefined') return '';

  // GitHub project Pages serves SkateQuest below /SkateQuest-Mobile.
  // The custom SkateQuest.me domain serves from /. Support both automatically.
  if (isGitHubPagesHostname(window.location.hostname)) {
    const firstSegment = window.location.pathname.split('/').filter(Boolean)[0];
    return firstSegment ? `/${firstSegment}` : '';
  }

  return '';
}

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export default function PwaInstallGuide() {
  const [visible, setVisible] = useState(false);
  const dismissedRef = useRef(false);
  const [apple, setApple] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);

  function dismiss() {
    dismissedRef.current = true;
    setInstallPrompt(null);
    try {
      localStorage.setItem(DISMISSED_KEY, 'true');
    } catch {
      // Private browsing may block storage.
    }
    setVisible(false);
  }

  async function install() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setVisible(false);
    } catch {
      // Keep manual browser installation instructions available.
    } finally {
      setInstallPrompt(null);
    }
  }

  useEffect(() => {
    const runtimeBaseUrl = getRuntimeBaseUrl();
    const serviceWorkerPath = `${runtimeBaseUrl}/service-worker.js`;
    const serviceWorkerScope = `${runtimeBaseUrl || ''}/`;

    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker
        .register(serviceWorkerPath, { scope: serviceWorkerScope, updateViaCache: 'none' })
        .then(registration => registration.update())
        .catch(error => console.error('Service worker registration failed', error));
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone;
    const isiOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/i.test(navigator.userAgent);
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISSED_KEY) === 'true';
    } catch {
      // Installation remains available when local storage is blocked.
    }
    dismissedRef.current = dismissed;
    setApple(isiOS);
    setVisible(Boolean((isiOS || android) && !standalone && !dismissed));

    const onInstallPrompt = (event: Event) => {
      if (standalone || dismissedRef.current) return;
      event.preventDefault();
      setInstallPrompt(event as InstallPrompt);
      setVisible(true);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setVisible(false);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!visible) return null;

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel="Install SkateQuest"
      style={{
        position: 'fixed' as any,
        left: 12,
        right: 12,
        bottom: 'calc(84px + env(safe-area-inset-bottom))' as any,
        zIndex: 1000,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: '#4B5563',
        backgroundColor: '#10151D',
        padding: 16,
        boxShadow: '0 16px 48px rgba(0,0,0,.55)',
      }}
    >
      <Text selectable style={{ color: 'white', fontWeight: '900', fontSize: 17 }}>
        Add SkateQuest to your Home Screen
      </Text>
      <Text selectable style={{ color: '#D1D5DB', marginTop: 7, lineHeight: 20 }}>
        {apple
          ? 'In Safari, tap Share, then “Add to Home Screen” for a full-screen app experience.'
          : 'Open your browser menu and choose Install app or Add to Home screen.'}
      </Text>
      {installPrompt && (
        <Pressable
          accessibilityRole="button"
          onPress={install}
          style={{ marginTop: 12, borderRadius: 10, backgroundColor: '#D2673D', padding: 12 }}
        >
          <Text style={{ color: '#05070B', fontWeight: '900', textAlign: 'center' }}>
            Install SkateQuest
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={dismiss}
        style={{ alignSelf: 'flex-end', marginTop: 12, padding: 10 }}
      >
        <Text style={{ color: '#F09A78', fontWeight: '800' }}>Not now</Text>
      </Pressable>
    </View>
  );
}
