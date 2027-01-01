import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';

export interface AppUpdatePrefs {
  autoUpdate: boolean;
  apkUpdateUrl: string;
  lastCheckedAt: string | null;
}

export interface RemoteVersionInfo {
  version: string;
  buildNumber?: string | null;
  buildTime?: string | null;
  downloadUrl?: string | null;
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'updating'
  | 'offline'
  | 'error';

interface UpdateState {
  status: AppUpdateStatus;
  message: string | null;
  remoteVersion: RemoteVersionInfo | null;
  hasWaitingSw: boolean;
  prefs: AppUpdatePrefs;
}

const PREFS_STORAGE_KEY = 'payroll_update_prefs_v1';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
const APP_BUILD = typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : '';
const APP_BUILD_TIME = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : '';
const FALLBACK_GITHUB_REPO = 'iimranchughtaii-alt/Salary-Calculator-';
const DEFAULT_GITHUB_REPO =
  (typeof __GITHUB_REPO__ !== 'undefined' ? __GITHUB_REPO__.trim() : '') ||
  FALLBACK_GITHUB_REPO;

function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function loadPrefs(): AppUpdatePrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return { autoUpdate: true, apkUpdateUrl: DEFAULT_GITHUB_REPO, lastCheckedAt: null };
    }
    const parsed = JSON.parse(raw) as Partial<AppUpdatePrefs>;
    const savedUrl = typeof parsed.apkUpdateUrl === 'string' ? parsed.apkUpdateUrl.trim() : '';
    return {
      autoUpdate: parsed.autoUpdate !== false,
      apkUpdateUrl: savedUrl || DEFAULT_GITHUB_REPO,
      lastCheckedAt: typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : null,
    };
  } catch {
    return { autoUpdate: true, apkUpdateUrl: DEFAULT_GITHUB_REPO, lastCheckedAt: null };
  }
}

function savePrefs(prefs: AppUpdatePrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function parseReleaseTag(tag: string): { semver: string; build: number } {
  const clean = tag.trim().replace(/^v/i, '');
  const match = clean.match(/^(\d+(?:\.\d+)*)(?:[-._]b(\d+))?/i);
  if (!match) return { semver: clean, build: 0 };
  return {
    semver: match[1],
    build: match[2] ? parseInt(match[2], 10) || 0 : 0,
  };
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function isRemoteTagNewer(
  remoteTag: string,
  localVersion: string,
  localBuild: string,
  native: boolean
): boolean {
  const remote = parseReleaseTag(remoteTag);
  const cmp = compareSemver(remote.semver, localVersion);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  const localBuildNum = localBuild ? parseInt(localBuild, 10) || 0 : 0;
  if (remote.build > 0 && localBuildNum > 0) {
    return remote.build > localBuildNum;
  }
  return native && remote.build > 0 && localBuildNum === 0;
}

function parseGitHubRepo(input: string): string | null {
  const clean = input.trim();
  if (!clean) return null;
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean)) {
    return clean;
  }
  const match = clean.match(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i);
  if (match) {
    return match[1].replace(/\.git$/i, '').replace(/\/+$/, '');
  }
  return null;
}

function normalizeExternalUrl(input: string): string | null {
  const clean = input.trim();
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean)) return clean;
  const repo = parseGitHubRepo(clean);
  if (repo) return `https://github.com/${repo}/releases/latest`;
  return null;
}

let swRegistration: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;

let sharedState: UpdateState = {
  status: 'idle',
  message: null,
  remoteVersion: null,
  hasWaitingSw: false,
  prefs:
    typeof window !== 'undefined'
      ? loadPrefs()
      : { autoUpdate: true, apkUpdateUrl: DEFAULT_GITHUB_REPO, lastCheckedAt: null },
};

const listeners = new Set<() => void>();

function emit(next: Partial<UpdateState>): void {
  sharedState = { ...sharedState, ...next };
  listeners.forEach((fn) => fn());
}

function updatePrefs(patch: Partial<AppUpdatePrefs>): void {
  const nextPrefs = { ...sharedState.prefs, ...patch };
  savePrefs(nextPrefs);
  emit({ prefs: nextPrefs });
}

let lastAutoCheckMs = 0;
const AUTO_CHECK_COOLDOWN_MS = 15 * 60 * 1000;

function runSilentAutoCheck(force = false): void {
  if (!sharedState.prefs.autoUpdate) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const now = Date.now();
  if (!force && now - lastAutoCheckMs < AUTO_CHECK_COOLDOWN_MS) return;
  lastAutoCheckMs = now;
  void checkForAppUpdate({ silent: true });
}

export function initAppUpdateMonitor(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const native = isNativeApp();

  if (!native) {
    try {
      updateSWFn = registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          swRegistration = registration || null;
        },
        onNeedRefresh() {
          emit({
            hasWaitingSw: true,
            status: 'available',
            message: 'New update ready to install.',
          });
          if (sharedState.prefs.autoUpdate) {
            void applyAppUpdate();
          }
        },
        onOfflineReady() {
          // Offline cache is ready silently
        },
      });
    } catch {
      // Service worker unavailable in restricted environments
    }
  }

  // Automatically check GitHub Releases (APK) / live version.json (Web) on startup
  window.setTimeout(() => runSilentAutoCheck(true), 2200);

  // Re-check when app comes back online or returns to foreground
  window.addEventListener('online', () => runSilentAutoCheck(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runSilentAutoCheck(false);
    }
  });
}

export async function applyAppUpdate(): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isNativeApp()) {
    const targetUrl =
      sharedState.remoteVersion?.downloadUrl ||
      normalizeExternalUrl(sharedState.prefs.apkUpdateUrl || DEFAULT_GITHUB_REPO);
    if (targetUrl) {
      const a = document.createElement('a');
      a.href = targetUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    return;
  }

  emit({ status: 'updating', message: 'Applying update — your saved data will stay safe...' });

  try {
    if (sharedState.hasWaitingSw && updateSWFn) {
      await updateSWFn(true);
      return;
    }
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      await new Promise((r) => setTimeout(r, 300));
    }
    window.location.reload();
  } catch {
    window.location.reload();
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      cache: 'no-store',
      signal: controller?.signal,
    });
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

export async function checkForAppUpdate(
  options: { silent?: boolean } = {}
): Promise<{ status: AppUpdateStatus; message: string }> {
  const silent = Boolean(options.silent);
  if (typeof window === 'undefined') {
    return { status: 'idle', message: 'Ready' };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const msg = 'Offline mode — connect to internet to check for updates.';
    if (!silent) emit({ status: 'offline', message: msg });
    return { status: 'offline', message: msg };
  }

  if (!silent) {
    emit({ status: 'checking', message: 'Checking for updates...' });
  }
  const checkedAt = new Date().toISOString();
  const native = isNativeApp();

  try {
    // 1. Check Service Worker update on Web / Chrome PWA
    if (!native && 'serviceWorker' in navigator) {
      const reg = swRegistration || (await navigator.serviceWorker.getRegistration().catch(() => null));
      if (reg) {
        swRegistration = reg;
        await reg.update().catch(() => undefined);
        if (reg.waiting) {
          const msg = 'New update ready — tap Update Now to refresh.';
          updatePrefs({ lastCheckedAt: checkedAt });
          emit({ status: 'available', hasWaitingSw: true, message: msg });
          return { status: 'available', message: msg };
        }
      }
    }

    // 2. Check configured or auto-linked GitHub repo / version.json
    const customInput = (sharedState.prefs.apkUpdateUrl || DEFAULT_GITHUB_REPO).trim();
    if (customInput && (native || !silent)) {
      const ghRepo = parseGitHubRepo(customInput);
      if (ghRepo) {
        const res = await fetchJsonWithTimeout(`https://api.github.com/repos/${ghRepo}/releases/latest`);
        if (res.ok) {
          const data = (await res.json()) as {
            tag_name?: string;
            html_url?: string;
            assets?: { name?: string; browser_download_url?: string }[];
          };
          const tag = (data.tag_name || '').trim();
          const apkAsset = (data.assets || []).find((a) =>
            (a.name || '').toLowerCase().endsWith('.apk')
          );
          const downloadUrl = apkAsset?.browser_download_url || data.html_url || `https://github.com/${ghRepo}/releases`;
          const parsedRemote = parseReleaseTag(tag);
          if (tag && isRemoteTagNewer(tag, APP_VERSION, APP_BUILD, native)) {
            const msg = `New APK update ${tag} is ready — tap Download Update to install.`;
            updatePrefs({ lastCheckedAt: checkedAt });
            emit({
              status: 'available',
              remoteVersion: {
                version: parsedRemote.semver || tag.replace(/^v/i, ''),
                buildNumber: parsedRemote.build ? String(parsedRemote.build) : null,
                downloadUrl,
              },
              message: msg,
            });
            return { status: 'available', message: msg };
          }
          const msg = `You are on the latest version (v${APP_VERSION}${APP_BUILD ? ` · Build #${APP_BUILD}` : ''}).`;
          updatePrefs({ lastCheckedAt: checkedAt });
          if (!silent) {
            emit({ status: 'up-to-date', remoteVersion: null, message: msg });
          }
          return { status: 'up-to-date', message: msg };
        }
      } else if (/^https?:\/\/.+\.json(\?.*)?$/i.test(customInput)) {
        const sep = customInput.includes('?') ? '&' : '?';
        const res = await fetchJsonWithTimeout(`${customInput}${sep}t=${Date.now()}`);
        if (res.ok) {
          const data = (await res.json()) as RemoteVersionInfo;
          const remoteVer = String(data.version || '').trim();
          const remoteBuild = data.buildNumber ? parseInt(String(data.buildNumber), 10) : 0;
          const localBuild = APP_BUILD ? parseInt(APP_BUILD, 10) : 0;
          const isNewer =
            (remoteVer && compareSemver(remoteVer, APP_VERSION) > 0) ||
            (remoteBuild > 0 && localBuild > 0 && remoteBuild > localBuild);
          if (isNewer) {
            const msg = `New version v${remoteVer || APP_VERSION}${remoteBuild ? ` (Build #${remoteBuild})` : ''} is available.`;
            updatePrefs({ lastCheckedAt: checkedAt });
            emit({
              status: 'available',
              remoteVersion: {
                ...data,
                downloadUrl: data.downloadUrl || null,
              },
              message: msg,
            });
            return { status: 'available', message: msg };
          }
          const msg = `You are on the latest version (v${APP_VERSION}).`;
          updatePrefs({ lastCheckedAt: checkedAt });
          emit({ status: 'up-to-date', remoteVersion: null, message: msg });
          return { status: 'up-to-date', message: msg };
        }
      }
    }

    // 3. On Web / PWA, check live /version.json
    if (!native) {
      const res = await fetchJsonWithTimeout(`/version.json?t=${Date.now()}`).catch(() => null);
      if (res && res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const data = (await res.json()) as RemoteVersionInfo;
        const remoteVer = String(data.version || '').trim();
        const remoteBuildTime = String(data.buildTime || '').trim();
        const isNewer =
          (remoteVer && compareSemver(remoteVer, APP_VERSION) > 0) ||
          Boolean(remoteBuildTime && APP_BUILD_TIME && remoteBuildTime !== APP_BUILD_TIME);
        if (isNewer) {
          const msg = `New update available (v${remoteVer || APP_VERSION}). Tap Update Now.`;
          updatePrefs({ lastCheckedAt: checkedAt });
          emit({
            status: 'available',
            remoteVersion: data,
            message: msg,
          });
          return { status: 'available', message: msg };
        }
      }
    }

    const msg = native
      ? `Running v${APP_VERSION}${APP_BUILD ? ` (Build #${APP_BUILD})` : ''}. New GitHub APK builds are detected automatically when online.`
      : `Payroll v${APP_VERSION} is up to date.`;
    updatePrefs({ lastCheckedAt: checkedAt });
    if (!silent) {
      emit({ status: 'up-to-date', remoteVersion: null, message: msg });
    }
    return { status: 'up-to-date', message: msg };
  } catch {
    const msg = 'Could not check for updates right now. Please try again.';
    if (!silent) {
      emit({ status: 'error', message: msg });
    }
    return { status: 'error', message: msg };
  }
}

export function useAppUpdate() {
  const [state, setState] = useState<UpdateState>(sharedState);

  useEffect(() => {
    const onChange = () => setState(sharedState);
    listeners.add(onChange);
    setState(sharedState);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const setAutoUpdate = useCallback((enabled: boolean) => {
    updatePrefs({ autoUpdate: enabled });
  }, []);

  const setApkUpdateUrl = useCallback((url: string) => {
    updatePrefs({ apkUpdateUrl: url });
  }, []);

  return {
    ...state,
    appVersion: APP_VERSION,
    appBuild: APP_BUILD,
    defaultGithubRepo: DEFAULT_GITHUB_REPO,
    isNative: isNativeApp(),
    setAutoUpdate,
    setApkUpdateUrl,
    checkForUpdate: checkForAppUpdate,
    applyUpdate: applyAppUpdate,
    resolvedUpdateLink:
      state.remoteVersion?.downloadUrl ||
      normalizeExternalUrl(state.prefs.apkUpdateUrl || DEFAULT_GITHUB_REPO),
  };
}
