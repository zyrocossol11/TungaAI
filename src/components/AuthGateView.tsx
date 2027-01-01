import React, { useState } from 'react';
import {
  ArrowRight,
  Cloud,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { AuthStatusResponse, PublicStaffUser } from '../types';
import { api, setAuthToken } from '../utils/api';
import {
  CloudBackupAuthError,
  fetchEncryptedWorkspaceVault,
  FIREBASE_AUTH_SETTINGS_URL,
  signInCloudBackup,
} from '../lib/firebase';

interface AuthGateViewProps {
  authStatus: AuthStatusResponse;
  darkMode: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (user: PublicStaffUser) => void;
  onRestoredWorkspace: () => Promise<void>;
}

export function AuthGateView({
  authStatus,
  darkMode,
  onToggleTheme,
  onAuthenticated,
  onRestoredWorkspace,
}: AuthGateViewProps) {
  const isSetup = authStatus.needsSetup;
  const [username, setUsername] = useState(isSetup ? 'Admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cross-computer Encrypted Cloud Vault Restore
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [fbEmail, setFbEmail] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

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

  const handleRestoreFromCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setUnauthorizedDomain(null);

    if (!vaultPassphrase.trim()) {
      setError('Lütfen bulut kasasını şifrelerken belirlediğiniz kasa şifresini girin.');
      return;
    }

    setRestoreBusy(true);
    try {
      const user = await signInCloudBackup();
      setFbEmail(user.email);
      const vault = await fetchEncryptedWorkspaceVault(vaultPassphrase.trim());
      if (!vault.exists || !vault.decryptedStore) {
        throw new Error('Bu Google hesabında kayıtlı şifreli çalışma alanı kasası bulunamadı.');
      }
      const restored = await api.restoreEncryptedVault(vault.decryptedStore);
      await onRestoredWorkspace();
      setUsername(restored.restoredAdminUsername || 'Admin');
      setPassword('');
      setRestoreOpen(false);
      setNotice(
        `Çalışma alanı geri yüklendi (${restored.counts.students} öğrenci, ${restored.counts.teams} takım, ${restored.counts.staff} hesap). Kayıtlı hesabınızla giriş yapabilirsiniz.`,
      );
    } catch (err) {
      if (err instanceof CloudBackupAuthError && err.code === 'auth/unauthorized-domain') {
        setUnauthorizedDomain(err.domain || window.location.hostname);
      }
      setError(err instanceof Error ? err.message : 'Bulut kasasından geri yükleme başarısız oldu.');
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2500);
    } catch {
      setCopiedDomain(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-12 text-slate-900 dark:bg-[#0B0E14] dark:text-[#F8FAFC] tunga-ambient-bg">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={darkMode ? 'Açık temaya geç' : 'Koyu temaya geç'}
        className="absolute right-5 top-5 rounded-lg border border-slate-200 bg-white/90 p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-[#1E293B] dark:bg-[#131B2E]/90 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="animate-tunga-fade-up w-full max-w-md rounded-2xl border border-slate-200/90 bg-white/95 p-8 backdrop-blur tunga-glow-soft dark:border-[#1E293B] dark:bg-[#131B2E]/95">
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <div
              className="pointer-events-none absolute -inset-2 rounded-full bg-teal-400/20 blur-lg dark:bg-[#D4AF37]/20"
              aria-hidden="true"
            />
            <img
              src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
              alt="Tunga AI logosu"
              className="relative h-16 w-16 rounded-full object-cover ring-2 ring-teal-500/45 dark:ring-[#D4AF37]/50"
            />
          </div>

          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isSetup ? 'Tunga AI · İlk Yönetici Kurulumu' : 'Tunga AI · Kullanıcı Girişi'}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            {isSetup
              ? 'Bu sistem yalnızca onaylı personel ve öğrenciler içindir. İlk yönetici hesabınızı oluşturun veya başka bilgisayardaki yedeğinizi geri yükleyin.'
              : 'Devam etmek için yönetici tarafından verilen kullanıcı adı ve şifrenizi girin.'}
          </p>
        </div>

        {notice && (
          <div className="mt-5 rounded-xl border border-teal-300 bg-teal-50/90 px-3.5 py-2.5 text-xs text-teal-900 dark:border-teal-700/70 dark:bg-teal-950/50 dark:text-teal-200">
            {notice}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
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
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14] dark:text-slate-100"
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
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14] dark:text-slate-100"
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
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14] dark:text-slate-100"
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

        {/* Cross-Computer Encrypted Vault Restore */}
        {isSetup && (
          <div className="mt-5 border-t border-slate-200/80 pt-4 dark:border-[#1E293B]">
            <button
              type="button"
              onClick={() => setRestoreOpen((v) => !v)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-50/60 px-3.5 py-2 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100/70 dark:border-[#D4AF37]/40 dark:bg-[#D4AF37]/10 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/20"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>Başka Bilgisayardaki Yedeği ve Hesapları Geri Yükle</span>
            </button>

            {restoreOpen && (
              <form onSubmit={handleRestoreFromCloud} className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-[#1E293B] dark:bg-[#0B0E14]/90">
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  Diğer bilgisayardaki Yönetici Paneli → Bulut Yedeği bölümünden şifrelediğiniz tam kasayı (hesaplar, maskesiz öğrenci kayıtları, takımlar ve sohbetler) Google hesabınızla geri yükler.
                </p>
                {fbEmail && (
                  <p className="text-[11px] text-teal-700 dark:text-teal-300">
                    Bağlı Google hesabı: <strong>{fbEmail}</strong>
                  </p>
                )}
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Kasa Şifreniz"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={restoreBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-60 dark:bg-[#D4AF37] dark:text-[#0B0E14] dark:hover:bg-[#E2B714]"
                >
                  {restoreBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Cloud className="h-3.5 w-3.5" />
                  )}
                  Google ile Doğrula ve Geri Yükle
                </button>
              </form>
            )}

            {unauthorizedDomain && (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-[11px] leading-relaxed text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="font-semibold">Bu alan adı için Firebase’de tek seferlik izin gerekiyor:</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="rounded border border-amber-300/80 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200">
                    {unauthorizedDomain}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyDomain(unauthorizedDomain)}
                    className="inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2 py-1 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedDomain ? 'Kopyalandı' : 'Kopyala'}
                  </button>
                  <a
                    href={FIREBASE_AUTH_SETTINGS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded bg-amber-700 px-2 py-1 font-medium text-white hover:bg-amber-800"
                  >
                    Firebase Ayarları
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Şifreleriniz güvenli özetleme ile saklanır. Yetkili kullanıcılar dışındaki erişimler kapalıdır.
        </p>
      </div>
    </div>
  );
}
