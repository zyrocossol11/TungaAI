import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { PublicSettingsResponse, PublicStaffUser } from '../types';
import { api, type DatasetOption } from '../utils/api';
import {
  auth,
  CloudBackupAuthError,
  fetchAnonymizedBackup,
  FIREBASE_AUTH_SETTINGS_URL,
  pushAnonymizedBackup,
  signInCloudBackup,
  signOutCloudBackup,
  type RemoteBackupSummary,
} from '../lib/firebase';

interface AdminPanelViewProps {
  settings: PublicSettingsResponse | null;
  onOpenSettings: () => void;
}

export function AdminPanelView({ settings, onOpenSettings }: AdminPanelViewProps) {
  const [tab, setTab] = useState<'staff' | 'cloud' | 'connection'>('staff');
  const [staff, setStaff] = useState<PublicStaffUser[]>([]);
  const [datasets, setDatasets] = useState<DatasetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New Client account form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Confirm delete state (no window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Firebase Cloud Backup state
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [remoteSummary, setRemoteSummary] = useState<RemoteBackupSummary | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const loadStaff = useCallback(async () => {
    try {
      const res = await api.adminGetStaff();
      setStaff(res.staff);
      setDatasets(res.datasets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Personel listesi alınamadı.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaff();
    const timer = window.setInterval(() => void loadStaff(), 15000);
    return () => window.clearInterval(timer);
  }, [loadStaff]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return unsub;
  }, []);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
    window.setTimeout(() => setNotice(null), 4000);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !newPassword) {
      setError('Kullanıcı adı ve şifre zorunludur.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      await api.adminCreateStaff({
        username: newUsername.trim(),
        display_name: newDisplayName.trim() || newUsername.trim(),
        password: newPassword,
        allowed_file_ids: [],
        allow_all_files: false,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      await loadStaff();
      showNotice('Yeni personel hesabı oluşturuldu.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hesap oluşturulamadı.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleFile = async (member: PublicStaffUser, fileId: string) => {
    const current = new Set(member.allowed_file_ids);
    if (member.allow_all_files) {
      // Switching off "all" to granular selection
      datasets.forEach((d) => current.add(d.id));
      current.delete(fileId);
    } else if (current.has(fileId)) {
      current.delete(fileId);
    } else {
      current.add(fileId);
    }
    try {
      await api.adminUpdateStaff(member.id, {
        allow_all_files: false,
        allowed_file_ids: Array.from(current),
      });
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yetki güncellenemedi.');
    }
  };

  const handleGrantAll = async (member: PublicStaffUser) => {
    try {
      await api.adminGrantAllFiles(member.id);
      await loadStaff();
      showNotice(`${member.display_name} için tüm dosyalara izin verildi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İzinler güncellenemedi.');
    }
  };

  const handleDeleteStaff = async (id: string) => {
    try {
      await api.adminDeleteStaff(id);
      setConfirmDeleteId(null);
      await loadStaff();
      showNotice('Personel hesabı silindi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hesap silinemedi.');
    }
  };

  const handleCloudConnect = async () => {
    setCloudBusy(true);
    setError(null);
    setUnauthorizedDomain(null);
    setCopiedDomain(false);
    try {
      const user = await signInCloudBackup();
      setFbUser(user);
      const summary = await fetchAnonymizedBackup();
      setRemoteSummary(summary);
      showNotice('Anonim bulut yedeği hesabı bağlandı.');
    } catch (err) {
      if (err instanceof CloudBackupAuthError && err.code === 'auth/unauthorized-domain') {
        setUnauthorizedDomain(err.domain || window.location.hostname);
      }
      setError(err instanceof Error ? err.message : 'Google ile bağlantı kurulamadı.');
    } finally {
      setCloudBusy(false);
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

  const handleCloudPush = async () => {
    setCloudBusy(true);
    setError(null);
    try {
      const payload = await api.adminGetBackupPayload();
      const result = await pushAnonymizedBackup(payload);
      const summary = await fetchAnonymizedBackup();
      setRemoteSummary(summary);
      showNotice(
        `Anonim bulut yedeği güncellendi (${result.candidateCount} anonim aday · ${result.teamCount} takım).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulut yedeği gönderilemedi.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudRefresh = async () => {
    setCloudBusy(true);
    setError(null);
    try {
      const summary = await fetchAnonymizedBackup();
      setRemoteSummary(summary);
      showNotice('Bulut yedeği özeti yenilendi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulut yedeği okunamadı.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudDisconnect = async () => {
    await signOutCloudBackup();
    setFbUser(null);
    setRemoteSummary(null);
  };

  return (
    <div className="animate-tunga-fade-up space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Yönetim Paneli
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Personel hesaplarını, çevrimiçi durumlarını, dosya erişim izinlerini ve anonim bulut yedeğini yönetin.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStaff()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Durumları Yenile
        </button>
      </div>

      {/* Tabs */}
      <div
        className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800/80"
        role="tablist"
      >
        {[
          { id: 'staff' as const, label: 'Personel & İzinler', icon: Users },
          { id: 'cloud' as const, label: 'Anonim Bulut Yedeği', icon: Cloud },
          { id: 'connection' as const, label: 'Bağlantı & Güncelleme', icon: Server },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-all ${
                active
                  ? 'bg-white text-slate-900 shadow-sm tunga-glow-active dark:bg-slate-900 dark:text-teal-200'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {/* TAB 1: STAFF & FILE PERMISSIONS */}
      {tab === 'staff' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <UserPlus className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              Yeni Öğretmen / Personel Hesabı Ekle
            </h2>
            <form onSubmit={handleCreateStaff} className="mt-4 grid gap-3 md:grid-cols-4">
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Kullanıcı adı (ör. ayse)"
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="Görünen ad (ör. Ayşe Öğretmen)"
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Şifre (en az 4 krk)"
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-teal-700 disabled:opacity-60 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Hesap Ekle
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Kayıtlı Personel ve Dosya Erişim Yetkileri ({staff.length})
            </h2>

            {loading ? (
              <div className="mt-4 h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
            ) : staff.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                Henüz eklenmiş bir personel hesabı yok. Yukarıdan ilk öğretmen hesabını oluşturabilirsiniz.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {staff.map((member) => (
                  <div
                    key={member.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span
                          title={member.is_online ? 'Çevrimiçi' : 'Çevrimdışı'}
                          className={`h-2.5 w-2.5 rounded-full ${
                            member.is_online
                              ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]'
                              : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        />
                        <div>
                          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                            <span>{member.display_name}</span>
                            <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                              @{member.username}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {member.is_online
                              ? 'Şu an çevrimiçi'
                              : member.last_seen_at
                                ? `Son görülme: ${new Date(member.last_seen_at).toLocaleString('tr-TR')}`
                                : 'Henüz giriş yapmadı'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleGrantAll(member)}
                          className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
                        >
                          Hepsine İzin Ver
                        </button>

                        {confirmDeleteId === member.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteStaff(member.id)}
                              className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                            >
                              Silmeyi Onayla
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                            >
                              Vazgeç
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(member.id)}
                            aria-label={`${member.display_name} hesabını sil`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Per-file permissions */}
                    <div className="mt-3.5 border-t border-slate-200/70 pt-3 dark:border-slate-800">
                      <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                        Erişebildiği Dosyalar:{' '}
                        {member.allow_all_files && (
                          <span className="text-teal-700 dark:text-teal-400">Tümü Açık</span>
                        )}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {datasets.map((ds) => {
                          const enabled =
                            member.allow_all_files || member.allowed_file_ids.includes(ds.id);
                          return (
                            <label
                              key={ds.id}
                              className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                                enabled
                                  ? 'border-teal-300 bg-white text-teal-900 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-200'
                                  : 'border-slate-200 bg-slate-100/70 text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={() => void handleToggleFile(member, ds.id)}
                                className="h-3.5 w-3.5 rounded border-slate-300 bg-white accent-teal-600 focus:ring-teal-500 dark:border-slate-600 dark:bg-slate-800 dark:accent-teal-400"
                              />
                              <span className="truncate">{ds.label}</span>
                              <span className="font-mono text-[11px] opacity-75">({ds.count})</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: ANONYMIZED FIREBASE CLOUD BACKUP */}
      {tab === 'cloud' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Anonimleştirilmiş Bulut Yedeği (Firebase Firestore)
                </h2>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Veriler yerelde maskesiz yüklense bile buluta yalnızca anonimleştirilmiş kodlar (CAND_xxxx), kurum kodları, takımlar ve yol haritası özetleri gönderilir. Gerçek ad, e-posta, telefon ve okul adı buluta asla çıkmaz.
                </p>
              </div>
            </div>

            {fbUser ? (
              <button
                type="button"
                onClick={() => void handleCloudDisconnect()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <CloudOff className="h-3.5 w-3.5" />
                Bağlantıyı Kes
              </button>
            ) : null}
          </div>

          {!fbUser ? (
            <div className="mt-6 space-y-4">
              <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-5 dark:border-slate-700 dark:bg-slate-950/60">
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  Başka bilgisayarlardan anonim takım ve yol haritası yedeğine ulaşmak için yönetici Google hesabınızı bağlayın.
                </p>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handleCloudConnect()}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-60 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  {cloudBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Cloud className="h-4 w-4" />
                  )}
                  Google ile Bulut Yedeğini Bağla
                </button>
              </div>

              {unauthorizedDomain && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-5 text-xs leading-relaxed text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-100">
                  <p className="text-sm font-semibold">
                    Bu adres için Firebase’de tek seferlik izin gerekiyor
                  </p>
                  <p className="mt-1 opacity-90">
                    Firebase Authentication, güvenlik nedeniyle yalnızca izin verdiğiniz alan adlarından Google ile girişe izin verir. Aşağıdaki alan adını ekleyip tekrar deneyin:
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <code className="rounded-lg border border-amber-300/80 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200">
                      {unauthorizedDomain}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyDomain(unauthorizedDomain)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-900/50"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedDomain ? 'Kopyalandı' : 'Alan Adını Kopyala'}
                    </button>
                    <a
                      href={FIREBASE_AUTH_SETTINGS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500"
                    >
                      Firebase Ayarlarını Aç
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                  <ol className="mt-3 list-decimal space-y-1 pl-4 opacity-90">
                    <li>Açılan sayfada <strong>Authorized domains (Yetkili alan adları)</strong> bölümüne gelin.</li>
                    <li><strong>Add domain</strong> düğmesine basıp yukarıdaki alan adını yapıştırın ve kaydedin.</li>
                    <li>Ardından bu ekrana dönüp <strong>Google ile Bulut Yedeğini Bağla</strong> düğmesine tekrar basın.</li>
                  </ol>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-teal-50/70 px-4 py-3 text-xs text-teal-900 dark:bg-teal-950/40 dark:text-teal-200">
                <span>
                  Bağlı hesap: <strong>{fbUser.email}</strong>
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void handleCloudRefresh()}
                    className="rounded-lg border border-teal-300 bg-white px-3 py-1.5 font-medium text-teal-800 hover:bg-teal-50 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-200"
                  >
                    Özeti Yenile
                  </button>
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void handleCloudPush()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                  >
                    {cloudBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Anonim Yedek Gönder
                  </button>
                </div>
              </div>

              {remoteSummary?.exists && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs text-slate-500">Yedeklenen Anonim Aday</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                      {remoteSummary.studentCount}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs text-slate-500">Yedeklenen Takım</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                      {remoteSummary.teamCount}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs text-slate-500">Onaylı Takım Planı</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                      {remoteSummary.approvedTeamCount}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: CONNECTION & UPDATES (ADMIN-ONLY) */}
      {tab === 'connection' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Sunucu Bağlantısı ve Otomatik Güncelleme
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Bu bölüm yalnızca yönetici hesabına açıktır. Öğretmen hesapları bağlantı ayarlarını görmez.
          </p>

          <div className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-700 dark:bg-slate-950/60 dark:text-slate-300">
            <p>
              <strong>Aktif Mod:</strong>{' '}
              {settings?.mode === 'strata'
                ? `Yerel Strata (${settings.strata.model || 'Otomatik'})`
                : settings?.mode === 'gemini'
                  ? 'Bulut Önizleme (Gemini)'
                  : 'Bağlantı bekleniyor'}
            </p>
            {settings?.strata.sendUnmasked && (
              <p className="mt-1 text-amber-700 dark:text-amber-300">
                Yerel maskelemesiz mod etkin (bulut yedeği her zaman anonim kalır).
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            <Server className="h-4 w-4" />
            Strata / Tailscale ve Güncelleme Penceresini Aç
          </button>
        </section>
      )}
    </div>
  );
}
