import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAppUpdate } from '../hooks/useAppUpdate';

interface AppUpdateSettingsProps {
  onNotify?: (message: string) => void;
}

function formatCheckedTime(iso: string | null): string {
  if (!iso) return 'Not checked yet';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not checked yet';
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AppUpdateSettings: React.FC<AppUpdateSettingsProps> = ({ onNotify }) => {
  const {
    status,
    message,
    appVersion,
    appBuild,
    defaultGithubRepo,
    isNative,
    prefs,
    resolvedUpdateLink,
    setAutoUpdate,
    setApkUpdateUrl,
    checkForUpdate,
    applyUpdate,
  } = useAppUpdate();

  const [urlDraft, setUrlDraft] = useState(prefs.apkUpdateUrl || defaultGithubRepo);
  const [urlSaved, setUrlSaved] = useState(false);

  const isChecking = status === 'checking' || status === 'updating';

  const handleCheck = async () => {
    const res = await checkForUpdate();
    onNotify?.(res.message);
  };

  const handleSaveUrl = (e: React.FormEvent) => {
    e.preventDefault();
    setApkUpdateUrl(urlDraft.trim());
    setUrlSaved(true);
    onNotify?.(urlDraft.trim() ? 'Update link saved.' : 'Update link cleared.');
    window.setTimeout(() => setUrlSaved(false), 2000);
  };

  return (
    <section className="no-print mt-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-teal-400">
            <RefreshCw className={`h-5 w-5 ${isChecking ? 'animate-spin' : ''}`} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              App Update Settings
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Installed:{' '}
              <span className="font-mono font-semibold text-slate-800">
                v{appVersion}
                {appBuild ? ` (Build #${appBuild})` : ''}
              </span>{' '}
              · {isNative ? 'Android APK' : 'Web / Chrome App'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(status === 'available' || status === 'updating') && (
            resolvedUpdateLink && isNative ? (
              <a
                href={resolvedUpdateLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Update</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void applyUpdate()}
                disabled={status === 'updating'}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{status === 'updating' ? 'Updating...' : 'Update Now'}</span>
              </button>
            )
          )}

          <button
            type="button"
            disabled={isChecking}
            onClick={() => void handleCheck()}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            <span>{isChecking ? 'Checking...' : 'Check for Update'}</span>
          </button>
        </div>
      </div>

      {/* Status feedback strip */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs">
        <div className="flex items-center gap-2 text-slate-700">
          {status === 'up-to-date' && (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span>{message || 'Update checks never delete your saved payroll records.'}</span>
        </div>
        <span className="font-mono text-[11px] text-slate-400 shrink-0">
          Last checked: {formatCheckedTime(prefs.lastCheckedAt)}
        </span>
      </div>

      {/* Auto-Update toggle */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3">
        <div>
          <div className="text-xs font-semibold text-slate-900">
            Auto-Check &amp; Update
          </div>
          <p className="text-[11px] text-slate-500">
            Automatically detects new GitHub APK releases and Web updates when online.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={prefs.autoUpdate}
          aria-label="Toggle automatic updates"
          onClick={() => {
            const next = !prefs.autoUpdate;
            setAutoUpdate(next);
            onNotify?.(
              next
                ? 'Auto-Update turned ON.'
                : 'Auto-Update turned OFF — you will be prompted before updating.'
            );
          }}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${
            prefs.autoUpdate ? 'bg-teal-700' : 'bg-slate-300'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
              prefs.autoUpdate ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      {/* Auto-Linked APK / GitHub Release Update Source */}
      <form onSubmit={handleSaveUrl} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="apk-update-url-input"
            className="block text-xs font-semibold text-slate-800"
          >
            APK Update Source (GitHub)
          </label>
          {defaultGithubRepo && (
            <span className="text-[11px] font-medium text-emerald-700">
              Auto-saved in APK
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="apk-update-url-input"
            type="text"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="owner/repo or https://.../version.json"
            className="min-h-[42px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              {urlSaved ? 'Saved' : 'Save Link'}
            </button>
            {resolvedUpdateLink && (
              <a
                href={resolvedUpdateLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50 transition-colors"
              >
                <span>Open</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      </form>

      {/* In-Place APK Update Note */}
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-3 text-[11px] leading-relaxed text-emerald-950">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <p>
          <strong>Install APK updates without uninstalling:</strong> Save your signing keystore once in GitHub Secrets (<code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[10px]">ANDROID_KEYSTORE_BASE64</code>). Every new APK will then install directly over the old app and keep all your records. You can also install via Chrome for automatic updates.
        </p>
      </div>
    </section>
  );
};
