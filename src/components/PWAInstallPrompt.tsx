import React, { useState } from 'react';
import { Download, Smartphone, CheckCircle2, X, Share } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWA';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    if (variant === 'full') {
      return (
        <div className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-950/5 border border-emerald-900/15 text-emerald-950 text-xs font-semibold flex items-center justify-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-800" />
          <span>Running as Installed Standalone PWA</span>
        </div>
      );
    }
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuideModal(true);
  };

  return (
    <>
      {variant === 'full' ? (
        <button
          type="button"
          onClick={handleInstallClick}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors flex items-center justify-center gap-2"
        >
          <Download className="w-4 h-4" />
          <span>
            {isInstallable
              ? 'Install KAAMNOTE App (1-Tap Homescreen)'
              : isIOS
              ? 'Install KAAMNOTE on iPhone / iPad'
              : 'Install KAAMNOTE Progressive Web App'}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleInstallClick}
          aria-label="Install KAAMNOTE Progressive Web App"
          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-800 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-emerald-800" />
          <span className="hidden sm:inline">Install App</span>
        </button>
      )}

      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/45 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white border border-stone-200 p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-stone-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-950/10 text-emerald-900 flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-xs font-semibold text-emerald-900">
                    Mobile-First Field Companion
                  </span>
                  <h3 id="pwa-install-guide-title" className="text-base font-bold text-stone-900">
                    Install KAAMNOTE on Your Device
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close installation guide"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-stone-200 flex items-center justify-center text-stone-600 hover:bg-stone-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-stone-700 leading-relaxed">
              <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-1.5">
                <div className="font-semibold text-stone-900">
                  Android Chrome / Desktop Chrome & Edge
                </div>
                <p>
                  1. Open the browser menu (three dots) or look for the install icon in the address
                  bar.
                  <br />
                  2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong> for
                  full-screen standalone access and offline IndexedDB field caching.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-1.5">
                <div className="font-semibold text-stone-900 flex items-center gap-1.5">
                  <Share className="w-3.5 h-3.5 text-emerald-900" />
                  <span>iOS Safari (iPhone & iPad)</span>
                </div>
                <p>
                  1. Tap the <strong>Share</strong> button in the Safari bottom toolbar.
                  <br />
                  2. Scroll down and select <strong>Add to Home Screen</strong>.
                </p>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
