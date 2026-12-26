import React, { useState } from 'react';
import { Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'card' | 'section' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const guideModal = showGuide && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={() => setShowGuide(false)}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            {isIOS ? 'Install on iPhone / iPad' : 'Install App Shortcut'}
          </h3>
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isIOS ? (
          <ol className="mt-3 space-y-2.5 text-sm text-slate-600">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">1.</span>
              <span>
                Tap the <Share className="inline h-3.5 w-3.5 text-teal-700" />{' '}
                <strong>Share</strong> button in Safari.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">2.</span>
              <span>
                Scroll down and tap <strong>Add to Home Screen</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">3.</span>
              <span>
                Tap <strong>Add</strong> to open Payroll offline as an app.
              </span>
            </li>
          </ol>
        ) : (
          <ol className="mt-3 space-y-2.5 text-sm text-slate-600">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">1.</span>
              <span>
                In Chrome, tap the <MoreVertical className="inline h-3.5 w-3.5 text-teal-700" />{' '}
                <strong>3-dots menu</strong> ({isAndroid ? 'top-right corner' : 'address bar / top-right'}).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">2.</span>
              <span>
                Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 font-semibold text-slate-900">3.</span>
              <span>
                Confirm <strong>Install</strong> — Payroll shortcut will appear on your home screen.
              </span>
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={() => setShowGuide(false)}
          className="mt-5 min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
        >
          Got it
        </button>
      </div>
    </div>
  );

  if (variant === 'section') {
    return (
      <>
        <div className="no-print mt-4 rounded-2xl border border-teal-200/80 bg-teal-50/70 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Install Payroll on Home Screen
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Add a shortcut from Chrome to open Payroll fullscreen and offline anytime.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap"
            >
              <Download className="h-4 w-4 text-white" />
              <span>{isInstallable ? 'Install App' : 'Add Shortcut'}</span>
            </button>
          </div>
        </div>
        {guideModal}
      </>
    );
  }

  if (variant === 'card') {
    return (
      <>
        <button
          type="button"
          onClick={handleInstallClick}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap"
        >
          <Download className="h-4 w-4 text-white" />
          <span>{isInstallable ? 'Install App' : 'Add Shortcut'}</span>
        </button>
        {guideModal}
      </>
    );
  }

  // Compact header variant: show only when one-tap install is ready or on iOS
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex h-[36px] lg:h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-2.5 sm:px-3 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100 whitespace-nowrap"
        title="Install Payroll app on your home screen"
      >
        <Download className="h-3.5 w-3.5 shrink-0 text-teal-700" />
        <span className="hidden sm:inline">Install App</span>
        <span className="sm:hidden">Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex h-[36px] lg:h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
        >
          <Smartphone className="h-3.5 w-3.5 shrink-0 text-teal-700" />
          <span className="hidden sm:inline">Install on iOS</span>
          <span className="sm:hidden">Install</span>
        </button>
        {guideModal}
      </>
    );
  }

  return null;
};
