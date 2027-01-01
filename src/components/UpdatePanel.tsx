import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Loader2,
  RefreshCw,
  Download,
} from 'lucide-react';
import { api, type UpdateStatusResponse } from '../utils/api';

interface UpdatePanelProps {
  isLoopback: boolean;
}

export function UpdatePanel({ isLoopback }: UpdatePanelProps) {
  const [status, setStatus] = useState<UpdateStatusResponse | null>(null);
  const [repoUrl, setRepoUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<'check' | 'connect' | 'apply' | 'prefs' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadStatus = async (fetchRemote = false) => {
    if (!isLoopback) return;
    if (fetchRemote) setBusy('check');
    else setLoading(true);
    setFeedback(null);
    try {
      const res = await api.getUpdateStatus(fetchRemote);
      setStatus(res);
      if (res.remoteUrl) setRepoUrl(res.remoteUrl);
      if (res.error) setFeedback({ type: 'error', text: res.error });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Güncelleme durumu kontrol edilemedi.',
      });
    } finally {
      setLoading(false);
      setBusy(null);
    }
  };

  useEffect(() => {
    void loadStatus(false);
  }, [isLoopback]);

  const handleConnect = async () => {
    setBusy('connect');
    setFeedback(null);
    try {
      const res = await api.connectUpdateRepo(repoUrl);
      setStatus(res.status);
      setFeedback({
        type: 'ok',
        text: 'GitHub deposu bağlandı. Artık ZIP indirmeden tek tıkla veya açılışta otomatik güncelleyebilirsiniz.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Depo bağlanamadı.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleApply = async () => {
    setBusy('apply');
    setFeedback(null);
    try {
      const res = await api.applyUpdate();
      setFeedback({ type: 'ok', text: res.message });
      if (res.willRestart) {
        // Wait for start-mac.command restart loop to bring the new build back up, then reload
        setTimeout(() => {
          window.location.reload();
        }, 4000);
      } else {
        await loadStatus(false);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Güncelleme uygulanamadı.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handlePrefToggle = async (key: 'autoCheckOnLaunch' | 'autoApplyOnLaunch', value: boolean) => {
    if (!status) return;
    setBusy('prefs');
    try {
      const res = await api.saveUpdatePreferences({ [key]: value });
      setStatus({ ...status, preferences: res.preferences });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Tercih kaydedilemedi.',
      });
    } finally {
      setBusy(null);
    }
  };

  if (!isLoopback) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p>
            Otomatik güncelleme yalnızca kendi Mac'inizde <span className="font-mono">http://localhost:3000</span> adresinden çalıştırıldığında etkinleşir. Bir kez GitHub deponuzu bağladıktan sonra <span className="font-mono">start-mac.command</span> her açılışta güncellemeleri otomatik çeker ve yalnızca <span className="font-mono">package.json</span> değiştiğinde <span className="font-mono">npm install</span> çalıştırır.
          </p>
        </div>
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        Güncelleme durumu okunuyor...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
        <p className="font-medium text-slate-900 dark:text-slate-100">
          Akıllı Güncelleme (<span className="font-mono">data/</span> ve <span className="font-mono">.local-config.json</span> korunur)
        </p>
        <p className="mt-1 text-slate-600 dark:text-slate-400">
          Yeni sürümler tek tıkla veya <span className="font-mono">start-mac.command</span> açılışında çekilir. Bağımlılıklar değişmediği sürece <span className="font-mono">npm install</span> atlanır.
        </p>
      </div>

      {!status?.isGitRepo ? (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
            <GitBranch className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span>Tek Seferlik GitHub Bağlantısı</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Bu klasör ZIP olarak indirildiği için henüz Git bağlantısı yok. Bir kez GitHub depo adresinizi girerseniz sonraki tüm güncellemeler otomatik iner.
          </p>
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/kullanici/tunga-ai.git"
            aria-label="GitHub depo adresi"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={handleConnect}
            disabled={busy !== null || !repoUrl.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            {busy === 'connect' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Otomatik Güncellemeyi Bağla
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-1.5 rounded-lg border border-slate-200 p-3.5 text-xs dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Mevcut Sürüm</span>
              <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {status.currentCommit || '—'} · {status.branch || 'main'}
              </span>
            </div>
            {status.currentMessage && (
              <p className="truncate text-slate-600 dark:text-slate-400">
                {status.currentMessage} {status.currentDate ? `(${status.currentDate})` : ''}
              </p>
            )}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-slate-500 dark:text-slate-400">Durum</span>
              {status.updateAvailable ? (
                <span className="font-medium text-indigo-700 dark:text-indigo-400">
                  {status.commitsBehind} yeni güncelleme var
                  {status.depsWillChange ? ' (npm install gerekli)' : ' (npm install atlanacak)'}
                </span>
              ) : (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  Güncel
                </span>
              )}
            </div>
          </div>

          {status.pendingChanges.length > 0 && (
            <div className="space-y-1 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/30">
              <p className="font-medium text-indigo-900 dark:text-indigo-200">
                Gelecek Değişiklikler
              </p>
              <ul className="space-y-1 text-indigo-800 dark:text-indigo-300">
                {status.pendingChanges.map((c) => (
                  <li key={c.hash} className="truncate">
                    <span className="font-mono opacity-80">{c.hash}</span> · {c.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {status.dirtyTrackedFiles > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {status.dirtyTrackedFiles} kaynak dosyada yerel değişiklik var. Veri kaybını önlemek için otomatik güncelleme bekletildi.
              </span>
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={status.preferences.autoCheckOnLaunch}
                disabled={busy === 'prefs'}
                onChange={(e) => handlePrefToggle('autoCheckOnLaunch', e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Açılışta güncellemeleri otomatik kontrol et</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={status.preferences.autoApplyOnLaunch}
                disabled={busy === 'prefs' || !status.preferences.autoCheckOnLaunch}
                onChange={(e) => handlePrefToggle('autoApplyOnLaunch', e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 disabled:opacity-50"
              />
              <span>Yeni sürüm varsa açılışta otomatik indir & derle</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadStatus(true)}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {busy === 'check' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Güncellemeleri Kontrol Et
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={busy !== null || !status.updateAvailable || status.dirtyTrackedFiles > 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy === 'apply' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Şimdi Güncelle
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
