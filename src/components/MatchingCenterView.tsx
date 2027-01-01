import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Loader2,
  Play,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { JobStage, MatchingJob } from '../types';
import { api, type BatchPreviewItem } from '../utils/api';

interface MatchingCenterViewProps {
  onCompleted: () => Promise<void>;
  onGoToTeams: () => void;
}

const STAGES: JobStage[] = [
  'Sırada',
  'Vektör Havuzları',
  'Strata (1 Thread) Eşleştirme',
  'AR Çözümleme',
  'Tamamlandı',
];

export function MatchingCenterView({
  onCompleted,
  onGoToTeams,
}: MatchingCenterViewProps) {
  const [batches, setBatches] = useState<BatchPreviewItem[]>([]);
  const [providerLabel, setProviderLabel] = useState('');
  const [providerMode, setProviderMode] = useState('');
  const [sendUnmasked, setSendUnmasked] = useState(false);
  const [jobs, setJobs] = useState<MatchingJob[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showJsonPreview, setShowJsonPreview] = useState(false);
  const [showAuditDetails, setShowAuditDetails] = useState(false);
  const [selectedAuditIdx, setSelectedAuditIdx] = useState<number>(0);

  const loadData = async () => {
    try {
      const [prev, jobsRes] = await Promise.all([
        api.getMatchingPreview(),
        api.getJobs(),
      ]);
      setBatches(prev.batches);
      setProviderLabel(prev.provider.providerLabel);
      setProviderMode(prev.provider.mode);
      setSendUnmasked(prev.provider.mode === 'strata' && Boolean(prev.provider.sendUnmasked));
      setJobs(jobsRes.jobs);
      setActiveJobId(jobsRes.queue.activeJobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veriler yüklenemedi.');
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Poll sequential 1-thread job status while active or queued
  useEffect(() => {
    const runningJob = jobs.find((j) => j.status === 'queued' || j.status === 'running');
    if (!runningJob && !activeJobId) return;

    const timer = setInterval(async () => {
      try {
        const res = await api.getJobs();
        setJobs(res.jobs);
        setActiveJobId(res.queue.activeJobId);
        const latest = res.jobs[0];
        if (latest && latest.status === 'completed') {
          await onCompleted();
        }
      } catch {
        // retry next tick
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [jobs, activeJobId, onCompleted]);

  const handleStart = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await api.runMatching();
      setJobs((prev) => [res.job, ...prev]);
      setActiveJobId(res.job.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eşleştirme başlatılamadı.');
    } finally {
      setStarting(false);
    }
  };

  const latestJob = jobs[0] || null;
  const isRunning = latestJob?.status === 'queued' || latestJob?.status === 'running';

  const stageMatches = (stageLabel: JobStage, current?: JobStage): boolean => {
    if (!current) return false;
    if (stageLabel === 'Strata (1 Thread) Eşleştirme' && current === 'Gemini Önizleme Eşleştirme') {
      return true;
    }
    return stageLabel === current;
  };

  const activeStageIndex = latestJob
    ? STAGES.findIndex((s) => stageMatches(s, latestJob.stage))
    : -1;

  const previewJson =
    batches[0]?.sanitized_preview_json || 'Henüz parti verisi yok.';

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Eşleştirme Merkezi
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {sendUnmasked
              ? 'Tek iş parçacıklı (1-thread) sıralı kuyruk, maskelemesiz yerel Strata modu ve şeffaf JSON denetimi.'
              : 'Tek iş parçacıklı (1-thread) sıralı kuyruk, anonim CAND_xxxx partileri ve şeffaf JSON denetimi.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleStart}
          disabled={starting || isRunning || batches.length === 0 || providerMode === 'unconfigured'}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {isRunning || starting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Play className="h-4 w-4" />
          )}
          {isRunning ? 'Eşleştirme Sürüyor...' : 'Eşleştirmeyi Başlat'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Sequential 1-thread Progress Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Kuyruk Durumu (Eşzamanlılık: 1 Thread)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aktif motor: {providerLabel || 'Yükleniyor...'}
              </p>
            </div>
          </div>

          {latestJob && (
            <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              %{latestJob.progress_pct}
            </span>
          )}
        </div>

        {/* Stepper */}
        <div className="mt-5 grid gap-2 sm:grid-cols-5">
          {STAGES.map((stage, idx) => {
            const done =
              latestJob?.status === 'completed' ||
              (activeStageIndex !== -1 && idx < activeStageIndex);
            const active =
              latestJob &&
              latestJob.status !== 'completed' &&
              latestJob.status !== 'failed' &&
              idx === activeStageIndex;
            const displayLabel =
              stage === 'Strata (1 Thread) Eşleştirme' && providerMode === 'gemini'
                ? 'Gemini Önizleme'
                : stage;

            return (
              <div
                key={stage}
                className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors ${
                  done
                    ? 'border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-200'
                    : active
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200'
                      : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400'
                }`}
              >
                <span className="font-mono text-[11px] opacity-70">{idx + 1}.</span> {displayLabel}
              </div>
            );
          })}
        </div>

        {latestJob?.status === 'completed' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Tamamlandı: <strong className="font-mono tabular-nums">{latestJob.teams_created}</strong> takım oluşturuldu,{' '}
                <strong className="font-mono tabular-nums">{latestJob.unmatched_student_ids.length}</strong> öğrenci açıkta kaldı,{' '}
                <strong className="font-mono tabular-nums">{latestJob.ephemeral_map_size}</strong> tek kullanımlık CAND kodu yerelde çözümlendi.
              </span>
            </div>
            <button
              type="button"
              onClick={onGoToTeams}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
            >
              <Users className="h-3.5 w-3.5" />
              Takım Sonuçlarını Gör
            </button>
          </div>
        )}

        {latestJob?.status === 'failed' && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{latestJob.error_message || 'Eşleştirme başarısız oldu.'}</span>
          </div>
        )}
      </section>

      {/* Batch Preview */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Planlanan Parti Havuzları ({batches.length} parti)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Sert filtrelere göre ayrılmış havuzlar sırayla işlenir; her partide rastgele yeni CAND_xxxx kodları üretilir.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {batches.map((b) => (
            <div
              key={b.batch_index}
              className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Parti #{b.batch_index} · {b.pool_label}
                </p>
                <span className="font-mono text-xs tabular-nums text-indigo-700 dark:text-indigo-400">
                  {b.student_count} öğr.
                </span>
              </div>
              <p className="mt-2 font-mono text-[11px] leading-relaxed text-teal-700 dark:text-teal-400">
                {b.anon_ids.join(', ')}
              </p>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                RAG: {b.rag_titles.length > 0 ? Array.from(new Set(b.rag_titles)).join(' · ') : 'Yönetmelik yok'}
              </p>
            </div>
          ))}
          {batches.length === 0 && (
            <p className="py-4 text-sm text-slate-500 dark:text-slate-400">
              Eşleştirilecek öğrenci bulunamadı.
            </p>
          )}
        </div>

        {/* Collapsible Sanitized JSON Preview */}
        <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowJsonPreview((v) => !v)}
            aria-expanded={showJsonPreview}
            className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-4 py-2.5 text-left text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              {sendUnmasked
                ? "Yerel Strata'ya Giden Maskelemesiz JSON Önizleme (Ad soyad, kurum ve ham metinler dahil)"
                : "Strata'ya Giden Anonim JSON Önizleme (Sadece CAND_xxxx — Gerçek isim/e-posta/tel yok)"}
            </span>
            {showJsonPreview ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showJsonPreview && (
            <pre className="mt-3 max-h-[420px] overflow-auto rounded-lg bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-teal-100">
              {previewJson}
            </pre>
          )}
        </div>
      </section>

      {/* Latest Audit Log (collapsible for teacher simplicity) */}
      {latestJob && latestJob.audit_logs.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setShowAuditDetails((v) => !v)}
            aria-expanded={showAuditDetails}
            className="flex w-full items-center justify-between text-left"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Teknik Ayrıntılar (İsteğe Bağlı)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Son eşleştirme çalıştırmasının istek ve yanıt kayıtlarını inceleyin.
              </p>
            </div>
            {showAuditDetails ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {showAuditDetails && (
            <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  Kayıt: {latestJob.id}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {latestJob.audit_logs.map((log, i) => (
                    <button
                      key={log.batch_index}
                      type="button"
                      onClick={() => setSelectedAuditIdx(i)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        selectedAuditIdx === i
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Parti #{log.batch_index}
                    </button>
                  ))}
                </div>
              </div>

              {latestJob.audit_logs[selectedAuditIdx] && (() => {
                const log = latestJob.audit_logs[selectedAuditIdx];
                return (
                  <div className="mt-4 space-y-4">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                      <span>{log.pool_label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{log.provider_used} ({log.model_used})</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{log.duration_ms} ms</span>
                      <span aria-hidden="true">·</span>
                      <span>Deneme: {log.attempt_count}</span>
                      <span aria-hidden="true">·</span>
                      <span>{log.teams_created} takım</span>
                    </div>
                    <div className="grid gap-4 lg:grid-cols-2">
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                          {sendUnmasked
                            ? 'Gönderilen İstek (Maskelemesiz Yerel Mod)'
                            : 'Gönderilen Anonim İstek (CAND_xxxx)'}
                        </p>
                        <pre className="max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                          {log.sanitized_request_json}
                        </pre>
                      </div>
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                          Ham Model Yanıtı
                        </p>
                        <pre className="max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-teal-100">
                          {log.raw_response_json}
                        </pre>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
