import { useState } from 'react';
import { CheckCircle2, Cloud, HardDrive, Share2, ShieldCheck } from 'lucide-react';
import { signInWithGoogleFirebase, type GlobalQuotaInfo } from '../services/vaultApi';
import type { UserProfile } from '../types/storage';

interface AuthViewProps {
  onAuthenticated: (payload: { user: UserProfile; quota?: GlobalQuotaInfo }) => void;
}

function GoogleIcon() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleContinue = async () => {
    if (googleLoading) return;
    setErrorMsg(null);
    setGoogleLoading(true);
    try {
      const result = await signInWithGoogleFirebase();
      onAuthenticated({ user: result.user, quota: result.quota });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not complete Google sign-in.');
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-5xl grid lg:grid-cols-2 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xl shadow-slate-900/5 dark:shadow-black/40">
        {/* Left Architectural Visual Panel */}
        <div className="relative hidden lg:flex flex-col justify-between p-10 bg-slate-900 text-white">
          <img
            src="/src/assets/images/vault_login_backdrop_1796127767994.jpg"
            alt="StrataVault layered cloud architecture"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-900/60 to-slate-950/40" />

          <div className="relative z-10 flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center shadow-sm">
              <Cloud className="h-5 w-5 text-white" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight">StrataVault</span>
          </div>

          <div className="relative z-10 space-y-6">
            <h1 className="font-display text-3xl font-bold leading-tight text-balance">
              Persistent cloud storage built for clarity and speed.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed max-w-md">
              Sign in with Google to access your encrypted vault from any device. Upload files and nested folders, preview media in-browser, package ZIP exports, and publish to Global.
            </p>
            <div className="grid grid-cols-1 gap-3 pt-2 text-sm text-slate-200">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-blue-400 shrink-0" />
                <span>Persistent cloud files surviving logouts &amp; cache clears</span>
              </div>
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" />
                <span>Verified Google authentication with automatic session persistence</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Authentication Panel */}
        <div className="p-6 sm:p-10 lg:p-12 flex flex-col justify-center">
          <div className="flex lg:hidden items-center gap-2.5 mb-8">
            <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center">
              <Cloud className="h-5 w-5 text-white" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              StrataVault
            </span>
          </div>

          <div className="mb-8">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
              Sign in to your vault
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Continue with your Google account to unlock persistent cloud files, shared links, and Global discovery across all your devices.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGoogleContinue}
            disabled={googleLoading}
            className="w-full min-h-[52px] flex items-center justify-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/90 text-slate-900 dark:text-slate-100 px-5 py-3 text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            <GoogleIcon />
            <span>{googleLoading ? 'Signing in with Google...' : 'Continue with Google'}</span>
          </button>

          {errorMsg && (
            <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300 leading-relaxed break-words">
              {errorMsg}
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-start gap-2.5">
              <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Files &amp; folders sync automatically to your cloud vault</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Share2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Session stays signed in securely across browser restarts</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
