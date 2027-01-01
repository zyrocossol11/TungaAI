import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { AuthStatusResponse, PublicStaffUser } from '../types';
import { api, setAuthToken } from '../utils/api';

interface AuthGateViewProps {
  authStatus: AuthStatusResponse;
  darkMode: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (user: PublicStaffUser) => void;
}

export function AuthGateView({
  authStatus,
  darkMode,
  onToggleTheme,
  onAuthenticated,
}: AuthGateViewProps) {
  const isSetup = authStatus.needsSetup;
  const [username, setUsername] = useState(isSetup ? 'Admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim()) {
      setError('Lütfen kullanıcı adınızı yazın.');
      return;
    }
    if (!password) {
      setError('Lütfen şifrenizi yazın.');
      return;
    }

    if (isSetup) {
      if (password.length < 6) {
        setError('Yönetici şifresi en az 6 karakter olmalıdır.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Girilen şifreler eşleşmiyor.');
        return;
      }
    }

    setBusy(true);
    try {
      const res = isSetup
        ? await api.setupAdmin(username.trim(), password)
        : await api.login(username.trim(), password);
      if (!res.user) {
        throw new Error('Kullanıcı bilgisi alınamadı.');
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş yapılamadı.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12 text-slate-900 dark:bg-slate-950 dark:text-slate-100 tunga-ambient-bg">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={darkMode ? 'Açık temaya geç' : 'Koyu temaya geç'}
        className="absolute right-5 top-5 rounded-lg border border-slate-200 bg-white/90 p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="animate-tunga-fade-up w-full max-w-md rounded-2xl border border-slate-200/90 bg-white/95 p-8 backdrop-blur tunga-glow-soft dark:border-slate-800/90 dark:bg-slate-900/95">
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <div
              className="pointer-events-none absolute -inset-2 rounded-full bg-teal-400/20 blur-lg dark:bg-teal-400/25"
              aria-hidden="true"
            />
            <img
              src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
              alt="Tunga AI logosu"
              className="relative h-16 w-16 rounded-full object-cover ring-2 ring-teal-400/40"
            />
          </div>

          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isSetup ? 'Tunga AI · İlk Yönetici Kurulumu' : 'Tunga AI · Personel Girişi'}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            {isSetup
              ? 'Bu sistem yalnızca onaylı personel içindir. İlk yönetici hesabınızı oluşturun.'
              : 'Devam etmek için yönetici tarafından verilen kullanıcı adı ve şifrenizi girin.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <div>
            <label
              htmlFor="auth-username"
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              Kullanıcı Adı
            </label>
            <input
              id="auth-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              placeholder={isSetup ? 'Admin' : 'Kullanıcı adınız'}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              Şifre
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {isSetup && (
            <div>
              <label
                htmlFor="auth-password-confirm"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Şifre Tekrar
              </label>
              <input
                id="auth-password-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-teal-700 disabled:opacity-60 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isSetup ? (
              <ShieldCheck className="h-4 w-4" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
            <span>{isSetup ? 'Yönetici Hesabını Oluştur ve Başla' : 'Giriş Yap'}</span>
            {!busy && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Şifreleriniz güvenli özetleme ile saklanır. Yetkili personel dışındaki erişimler kapalıdır.
        </p>
      </div>
    </div>
  );
}
