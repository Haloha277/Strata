import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  FileArchive,
  FolderKanban,
  HardDrive,
  Moon,
  Share2,
  ShieldCheck,
  Sun,
  UserPlus,
  LogIn,
} from 'lucide-react';
import { signInWithGoogleFirebase, type GlobalQuotaInfo } from '../services/vaultApi';
import type { UserProfile } from '../types/storage';

interface AuthViewProps {
  onAuthenticated: (payload: { user: UserProfile; quota?: GlobalQuotaInfo }) => void;
}

type AuthTabMode = 'login' | 'signup';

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
  const [mode, setMode] = useState<AuthTabMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const [isDark, setIsDark] = useState<boolean>(() =>
    document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
  }, []);

  const handleToggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('sv_auth_theme', nextDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  };

  const handleGoogleContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (googleLoading) return;
    setErrorMsg(null);
    setGoogleLoading(true);
    try {
      const overrides =
        mode === 'signup' && (displayName.trim() || username.trim())
          ? {
              displayName: displayName.trim() || undefined,
              username: username.trim() || undefined,
            }
          : undefined;

      const result = await signInWithGoogleFirebase(overrides);
      onAuthenticated({ user: result.user, quota: result.quota });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not complete Google sign-in.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const isUnauthorizedDomainError = Boolean(errorMsg?.includes('Authorized domains'));

  const handleCopyHost = async () => {
    try {
      await navigator.clipboard.writeText(window.location.hostname);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex flex-col justify-center p-4 sm:p-6 lg:p-10">
      <div className="w-full max-w-5xl mx-auto grid lg:grid-cols-12 items-stretch rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xl shadow-slate-900/5 dark:shadow-black/40">
        {/* Left Architectural Showcase Panel */}
        <div className="relative lg:col-span-6 flex flex-col justify-between p-7 sm:p-10 bg-slate-900 text-white min-h-[240px] lg:min-h-[620px]">
          <img
            src="/src/assets/images/vault_login_backdrop_1796127767994.jpg"
            alt="StrataVault layered cloud architecture"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/35" />

          {/* Top Brand Lockup */}
          <div className="relative z-10 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
                <Cloud className="h-5 w-5 text-white" />
              </div>
              <span className="font-display text-xl font-bold tracking-tight whitespace-nowrap">
                StrataVault
              </span>
            </div>

            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="lg:hidden min-h-[40px] min-w-[40px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>

          {/* Value Proposition & Real Capabilities */}
          <div className="relative z-10 mt-8 lg:mt-0 space-y-6">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl lg:text-[34px] font-bold leading-tight text-balance">
                Private cloud storage with instant MediaFire-style sharing.
              </h1>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed max-w-md">
                Store files of any size within your 9 GiB free quota, organize nested folders, and share direct download pages with anyone—even when publications stay private.
              </p>
            </div>

            <div className="hidden sm:grid grid-cols-1 gap-3 pt-4 border-t border-white/15 text-xs sm:text-sm text-slate-200">
              <div className="flex items-center gap-3">
                <HardDrive className="h-4 w-4 text-blue-400 shrink-0" />
                <span className="tabular-nums">9 GiB persistent storage per account, synced across devices</span>
              </div>
              <div className="flex items-center gap-3">
                <Share2 className="h-4 w-4 text-blue-400 shrink-0" />
                <span>Dedicated `/s/` download pages for single files &amp; folders</span>
              </div>
              <div className="flex items-center gap-3">
                <FolderKanban className="h-4 w-4 text-blue-400 shrink-0" />
                <span>Fast chunked uploads, inline previews, and one-click ZIP export</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Interactive Login & Sign Up Panel */}
        <div className="lg:col-span-6 p-6 sm:p-10 lg:p-12 flex flex-col justify-between">
          <div>
            {/* Top Utility Row: Segmented Sign In / Create Account + Theme Switch */}
            <div className="flex items-center justify-between gap-3 mb-7">
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'login'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'signup'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Create Account
                </button>
              </div>

              <button
                type="button"
                onClick={handleToggleTheme}
                aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                className="hidden lg:inline-flex min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 items-center justify-center transition-colors shrink-0"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>

            {/* Mode Heading */}
            <div className="mb-6">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 text-balance">
                {mode === 'login' ? 'Welcome back to your vault' : 'Create your StrataVault account'}
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {mode === 'login'
                  ? 'Continue with Google to restore your encrypted vault, folders, and active share links automatically.'
                  : 'Set your vault display profile below (optional), then continue with Google to activate 9 GiB of persistent cloud storage.'}
              </p>
            </div>

            {/* Auth Form */}
            <form onSubmit={handleGoogleContinue} className="space-y-4">
              {mode === 'signup' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pb-1">
                  <div>
                    <label
                      htmlFor="signup-display-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Display name (optional)
                    </label>
                    <input
                      id="signup-display-name"
                      type="text"
                      maxLength={100}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Alex Rivera"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="signup-username"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Public handle (optional)
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400 pointer-events-none">
                        @
                      </span>
                      <input
                        id="signup-username"
                        type="text"
                        maxLength={40}
                        value={username}
                        onChange={(e) =>
                          setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
                        }
                        placeholder="alex_vault"
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 pl-7 pr-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={googleLoading}
                className="w-full min-h-[52px] flex items-center justify-center gap-3 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white px-5 py-3.5 text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
              >
                {googleLoading ? (
                  <span className="h-4.5 w-4.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                ) : (
                  <span className="h-6 w-6 rounded-md bg-white flex items-center justify-center shrink-0">
                    <GoogleIcon />
                  </span>
                )}
                <span>
                  {googleLoading
                    ? mode === 'signup'
                      ? 'Creating your vault...'
                      : 'Signing in with Google...'
                    : mode === 'signup'
                    ? 'Sign up with Google'
                    : 'Continue with Google'}
                </span>
              </button>
            </form>

            {errorMsg && (
              <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-4 text-xs text-red-700 dark:text-red-300 leading-relaxed space-y-2.5">
                <p className="break-words">{errorMsg}</p>
                {isUnauthorizedDomainError && (
                  <button
                    type="button"
                    onClick={handleCopyHost}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-100 dark:bg-red-900/50 hover:bg-red-200 dark:hover:bg-red-900 px-3 py-1.5 font-mono text-[11px] font-medium text-red-900 dark:text-red-100 transition-colors"
                  >
                    {copiedDomain ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedDomain
                      ? 'Domain copied'
                      : `Copy domain: ${window.location.hostname}`}
                  </button>
                )}
              </div>
            )}

            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login' ? (
                <>
                  New to StrataVault?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setErrorMsg(null);
                    }}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have a vault?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setErrorMsg(null);
                    }}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                  >
                    Sign in instead
                  </button>
                </>
              )}
            </p>
          </div>

          {/* Clean Hairline Account Highlights */}
          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Verified Google session stays signed in securely across restarts</span>
            </div>
            <div className="flex items-start gap-2.5">
              <FileArchive className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Upload large files, share direct links, or export folders as ZIP</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
