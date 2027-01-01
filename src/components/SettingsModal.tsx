import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, X, Server, ShieldCheck, Loader2, Trash2 } from 'lucide-react';
import type { PublicSettingsResponse } from '../types';
import { api } from '../utils/api';
import { UpdatePanel } from './UpdatePanel';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: PublicSettingsResponse | null;
  onUpdated: () => Promise<void>;
}

export function SettingsModal({ open, onClose, settings, onUpdated }: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'strata' | 'update'>('strata');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [sendUnmasked, setSendUnmasked] = useState(false);
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<'test' | 'save' | 'clear' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open || !settings) return;
    setBaseUrl(settings.strata.baseUrl || '');
    setModel(settings.strata.model || '');
    setApiKey(settings.strata.hasApiKey ? settings.strata.maskedApiKey : '');
    setSendUnmasked(Boolean(settings.strata.sendUnmasked));
    setFeedback(null);
    setDetectedModels([]);
    setActiveTab('strata');
  }, [open, settings]);

  if (!open) return null;

  const isLoopback = settings?.isLoopbackRequest ?? false;

  const handleTest = async () => {
    setBusy('test');
    setFeedback(null);
    try {
      const res = await api.testStrata(baseUrl, apiKey, sendUnmasked);
      setBaseUrl(res.baseUrl);
      setModel(res.detectedModel);
      setApiKey(res.maskedApiKey);
      setDetectedModels(res.models);
      setFeedback({ type: 'ok', text: res.message });
      await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Bağlantı testi başarısız.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    setBusy('save');
    setFeedback(null);
    try {
      await api.saveStrata(baseUrl, model, apiKey, sendUnmasked);
      setFeedback({
        type: 'ok',
        text: 'Strata bağlantısı .local-config.json dosyasına kaydedildi.',
      });
      await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Kaydedilemedi.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    setBusy('clear');
    setFeedback(null);
    try {
      await api.clearStrata();
      setBaseUrl('');
      setApiKey('');
      setModel('');
      setSendUnmasked(false);
      setDetectedModels([]);
      setFeedback({
        type: 'ok',
        text: 'Yerel Strata ayarı kaldırıldı.',
      });
      await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ayar kaldırılamadı.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 id="settings-modal-title" className="text-base font-semibold">
              Bağlantı Ayarları (Strata / Tailscale)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bağlantı ayarlarını kapat"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-6 py-2.5 dark:border-slate-800">
          <div
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
            role="tablist"
            aria-label="Ayar sekmeleri"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'strata'}
              onClick={() => setActiveTab('strata')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'strata'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Strata Bağlantısı
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'update'}
              onClick={() => setActiveTab('update')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'update'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Otomatik Güncelleme
            </button>
          </div>
        </div>

        {activeTab === 'update' ? (
          <div className="px-6 py-5">
            <UpdatePanel isLoopback={isLoopback} />
          </div>
        ) : (
        <>
        <div className="space-y-5 px-6 py-5">
          <div
            className={`rounded-lg border p-3.5 text-sm ${
              sendUnmasked
                ? 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-teal-200 bg-teal-50/70 text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {sendUnmasked ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
              ) : (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
              )}
              <div className="space-y-1">
                <p className="font-medium">
                  {sendUnmasked
                    ? 'Maskelemesiz yerel mod etkin: Öğrenci adları, kurum ve ham metinler yalnızca yerel Strata sunucunuza gönderilir.'
                    : "Unmasked CSV yalnızca bu Mac'te kalır; Strata'ya sadece anonim CAND_xxxx gider."}
                </p>
                <p
                  className={`text-xs ${
                    sendUnmasked
                      ? 'text-amber-800/90 dark:text-amber-300/90'
                      : 'text-teal-800/90 dark:text-teal-300/90'
                  }`}
                >
                  Strata etkinleştirildiğinde sistem otomatik olarak Gemini veya başka bir bulut API'sine asla geri dönmez.
                </p>
              </div>
            </div>
          </div>

          {!isLoopback && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs leading-relaxed">
                  Şu an bulut önizleme ortamındasınız. Strata bağlantı ayarları güvenlik gereği yalnızca uygulamayı kendi Mac'inizde <span className="font-mono">http://localhost:3000</span> adresinde çalıştırdığınızda kaydedilebilir.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label
                htmlFor="strata-url"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Tailscale MagicDNS Strata Adresi
              </label>
              <input
                id="strata-url"
                type="text"
                inputMode="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://sunucu.tail12345.ts.net/v1"
                disabled={!isLoopback}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                MagicDNS alan adınızı (ör. <span className="font-mono">sunucu.tailxxxx.ts.net:8080</span>) <span className="font-mono">http://</span> veya <span className="font-mono">https://</span> ile yazabilirsiniz; <span className="font-mono">/v1</span> yoksa otomatik eklenir.
              </p>
            </div>

            <div>
              <label
                htmlFor="strata-key"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Strata Bearer API Anahtarı
              </label>
              <input
                id="strata-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-strata-..."
                autoComplete="off"
                disabled={!isLoopback}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Anahtar yalnızca git dışındaki <span className="font-mono">.local-config.json</span> dosyasında saklanır; arayüze açık halde geri dönmez.
              </p>
            </div>

            <div>
              <label
                htmlFor="strata-model"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Model Kimliği (Otomatik veya Manuel)
              </label>
              {detectedModels.length > 1 ? (
                <select
                  id="strata-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  disabled={!isLoopback}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {detectedModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="strata-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Test Et & Modeli Bul ile otomatik algılanır (ör. Qwen4-35B-A3B)"
                  disabled={!isLoopback}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              )}
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <input
                type="checkbox"
                checked={sendUnmasked}
                onChange={(e) => setSendUnmasked(e.target.checked)}
                disabled={!isLoopback}
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600 disabled:opacity-60"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  Yerel Strata sunucusuna maskelemesiz gönder
                </span>
                <span className="mt-0.5 block text-slate-500 dark:text-slate-400">
                  Ad soyad, kurum ve ham proje metinleri doğrudan yerel Strata'ya gider (takım eşleştirme anahtarı olarak benzersiz CAND_xxxx kodu korunur). Bulut önizlemede (Gemini) bu ayar asla etkinleşmez.
                </span>
              </span>
            </label>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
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

          <div className="text-xs text-slate-500 dark:text-slate-400">
            Aktif veri dosyası: <span className="font-mono break-all">{settings?.storagePath || './data/store.json'}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            {settings?.strata.enabled && (
              <button
                type="button"
                onClick={handleClear}
                disabled={!isLoopback || busy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-900/70 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Strata Bağlantısını Kaldır
              </button>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleTest}
              disabled={!isLoopback || busy !== null}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {busy === 'test' && <Loader2 className="h-4 w-4 animate-spin" />}
              Test Et & Modeli Bul
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!isLoopback || busy !== null}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}
              Bağlantıyı Kaydet
            </button>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
