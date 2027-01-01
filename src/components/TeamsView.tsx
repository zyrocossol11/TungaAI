import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Loader2,
  Play,
  PlusCircle,
  RotateCcw,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { GradeBand, MatchingJob, PrivacyViewMode, StaffRole, TeamViewRecord, TrackType } from '../types';
import { ALL_GRADE_BANDS, ALL_ROLES, ALL_TRACKS } from '../types';
import { api, type StudentWithMask, type UnmatchedStudentView } from '../utils/api';

interface TeamsViewProps {
  isAdmin: boolean;
  userRole: StaffRole;
  students: StudentWithMask[];
  studentCount: number;
  privacyView: PrivacyViewMode;
  onChangePrivacyView: (v: PrivacyViewMode) => void;
  teams: TeamViewRecord[];
  unmatched: UnmatchedStudentView[];
  onRefresh: (view?: PrivacyViewMode) => Promise<void>;
  onMatchingCompleted: () => Promise<void>;
  onOpenApprovedTeam: (teamId: string) => void;
}

export function TeamsView({
  isAdmin,
  userRole,
  students,
  studentCount,
  privacyView,
  onChangePrivacyView,
  teams,
  unmatched,
  onRefresh,
  onMatchingCompleted,
  onOpenApprovedTeam,
}: TeamsViewProps) {
  const isStudent = userRole === 'student';

  const [assignState, setAssignState] = useState<
    Record<string, { studentId: string; role: string }>
  >({});
  const [busyTeamId, setBusyTeamId] = useState<string | null>(null);
  const [downloadingMode, setDownloadingMode] = useState<PrivacyViewMode | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual Team Builder modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualProjectTitle, setManualProjectTitle] = useState('');
  const [manualProjectPurpose, setManualProjectPurpose] = useState('');
  const [manualProjectTopic, setManualProjectTopic] = useState('');
  const [manualTrack, setManualTrack] = useState<TrackType>('Teknofest');
  const [manualGradeBand, setManualGradeBand] = useState<GradeBand>('Lise');
  const [manualAutoApprove, setManualAutoApprove] = useState(false);
  const [manualSelectedIds, setManualSelectedIds] = useState<string[]>([]);
  const [manualRoles, setManualRoles] = useState<Record<string, string>>({});
  const [manualBusy, setManualBusy] = useState(false);

  // Inline Matching state
  const [jobs, setJobs] = useState<MatchingJob[]>([]);
  const [startingMatch, setStartingMatch] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (isStudent) return;
    void api
      .getJobs()
      .then((res) => setJobs(res.jobs))
      .catch(() => {
        // silent for clean UI
      });
  }, [isStudent]);

  const latestJob = jobs[0] || null;
  const isMatchingRunning =
    !isStudent && (latestJob?.status === 'queued' || latestJob?.status === 'running');

  useEffect(() => {
    if (!isMatchingRunning) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getJobs();
        setJobs(res.jobs);
        const latest = res.jobs[0];
        if (latest && latest.status === 'completed') {
          await onMatchingCompleted();
        }
      } catch {
        // retry next tick
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isMatchingRunning, onMatchingCompleted]);

  const handleStartMatching = async () => {
    setStartingMatch(true);
    setError(null);
    try {
      const res = await api.runMatching();
      setJobs((prev) => [res.job, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eşleştirme başlatılamadı.');
    } finally {
      setStartingMatch(false);
    }
  };

  const resetManualForm = () => {
    setManualName('');
    setManualProjectTitle('');
    setManualProjectPurpose('');
    setManualProjectTopic('');
    setManualTrack('Teknofest');
    setManualGradeBand('Lise');
    setManualAutoApprove(false);
    setManualSelectedIds([]);
    setManualRoles({});
  };

  const handleCreateManualTeam = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setManualBusy(true);
    setError(null);
    try {
      await api.createManualTeam({
        team_name: manualName.trim() || undefined,
        project_title: manualProjectTitle.trim() || undefined,
        project_purpose: manualProjectPurpose.trim() || undefined,
        project_topic: manualProjectTopic.trim() || undefined,
        track: manualTrack,
        grade_band: manualGradeBand,
        member_ids: manualSelectedIds,
        roles: manualRoles,
        auto_approve: manualAutoApprove,
        view: privacyView,
      });
      resetManualForm();
      setManualOpen(false);
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manuel takım oluşturulamadı.');
    } finally {
      setManualBusy(false);
    }
  };

  const toggleManualStudent = (id: string) => {
    setManualSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // Always sort teams descending from %100 down
  const sortedTeams = useMemo(
    () =>
      [...teams].sort((a, b) => {
        const diff = (b.shared_vision_score || 0) - (a.shared_vision_score || 0);
        if (diff !== 0) return diff;
        return a.team_name.localeCompare(b.team_name, 'tr-TR');
      }),
    [teams],
  );

  const handleDownloadCsv = async (mode: PrivacyViewMode) => {
    setExportMenuOpen(false);
    setDownloadingMode(mode);
    setError(null);
    try {
      await api.downloadTeamsCsv(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dosya indirilemedi.');
    } finally {
      setDownloadingMode(null);
    }
  };

  const handleStatus = async (teamId: string, status: 'approved' | 'hold' | 'proposed') => {
    setBusyTeamId(teamId);
    setError(null);
    try {
      await api.patchTeam(teamId, { action: 'set_status', status, view: privacyView });
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Durum güncellenemedi.');
    } finally {
      setBusyTeamId(null);
    }
  };

  const handleRemoveMember = async (teamId: string, studentId: string) => {
    setBusyTeamId(teamId);
    setError(null);
    try {
      await api.patchTeam(teamId, {
        action: 'remove_member',
        student_id: studentId,
        view: privacyView,
      });
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Üye çıkarılamadı.');
    } finally {
      setBusyTeamId(null);
    }
  };

  const handleAddMember = async (teamId: string) => {
    const selection = assignState[teamId];
    if (!selection?.studentId) return;
    setBusyTeamId(teamId);
    setError(null);
    try {
      await api.patchTeam(teamId, {
        action: 'add_member',
        student_id: selection.studentId,
        role: selection.role || 'Araştırma',
        view: privacyView,
      });
      setAssignState((prev) => ({
        ...prev,
        [teamId]: { studentId: '', role: 'Araştırma' },
      }));
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Üye eklenemedi.');
    } finally {
      setBusyTeamId(null);
    }
  };

  const studentDisplayLabel = (s: StudentWithMask) => {
    if (privacyView === 'anon') return s.filter_payload.anon_id;
    if (privacyView === 'local') return s.private_vault.real_name || s.masked_name;
    return s.masked_name;
  };

  const approvedCount = teams.filter((t) => t.status === 'approved').length;

  return (
    <div className="animate-tunga-fade-up space-y-6">
      {/* Compact Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isStudent ? 'Takımlarım' : 'Takımlar'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {!isStudent && (
              <>
                <span className="font-mono tabular-nums">{studentCount}</span> öğrenci ·{' '}
              </>
            )}
            <span className="font-mono tabular-nums">{teams.length}</span> takım ·{' '}
            <span className="font-mono tabular-nums">{approvedCount}</span> onaylı
            {teams.length > 0 && ' · %100 → %0 sıralı'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Privacy switcher */}
          <div
            className="inline-flex items-center gap-0.5 rounded-xl bg-slate-200/70 p-0.5 dark:bg-[#131B2E]"
            role="tablist"
            aria-label="İsim görünüm modu"
          >
            {[
              { id: 'anon' as PrivacyViewMode, label: 'Anonim' },
              { id: 'masked' as PrivacyViewMode, label: 'Maskeli' },
              { id: 'local' as PrivacyViewMode, label: 'İsimli' },
            ].map((tab) => {
              const active = privacyView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangePrivacyView(tab.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0B0E14] dark:text-teal-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* CSV Export Dropdown */}
          {teams.length > 0 && (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                disabled={downloadingMode !== null}
                onClick={() => setExportMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                İndir
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
              {exportMenuOpen && (
                <div className="absolute right-0 z-20 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-[#1E293B] dark:bg-[#131B2E]">
                  <button
                    type="button"
                    onClick={() => void handleDownloadCsv('anon')}
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Anonim CSV (CAND)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadCsv('masked')}
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Maskeli CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadCsv('local')}
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Gerçek İsimli CSV
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Manual Team Create Button (Staff / Admin only) */}
          {!isStudent && studentCount > 0 && (
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-50/70 px-3.5 py-2 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-[#D4AF37]/45 dark:bg-[#D4AF37]/10 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/20 whitespace-nowrap"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              Manuel Takım Oluştur
            </button>
          )}

          {/* Run Automatic AI Matching (Staff / Admin only) */}
          {!isStudent && (isAdmin || studentCount > 0) && (
            <button
              type="button"
              disabled={startingMatch || isMatchingRunning || studentCount === 0}
              onClick={() => void handleStartMatching()}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-all hover:bg-teal-700 disabled:opacity-50 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
            >
              {startingMatch || isMatchingRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {isMatchingRunning ? 'Eşleştiriliyor...' : 'Eşleştirmeyi Başlat'}
            </button>
          )}
        </div>
      </div>

      {/* Flexible Manual Team Builder Panel */}
      {manualOpen && !isStudent && (
        <section className="animate-tunga-fade-up rounded-2xl border border-amber-300/70 bg-white p-6 tunga-glow-gold dark:border-[#D4AF37]/40 dark:bg-[#131B2E]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Sparkles className="h-4 w-4 text-amber-600 dark:text-[#D4AF37]" />
                Esnek Manuel Takım Oluşturucu
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                İsterseniz hiçbir alanı doldurmadan doğrudan <strong>Takım Oluştur</strong> düğmesine basın; ya da yalnızca bir öğrenci ve konu seçip gerisini otomatik tamamlatın.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              aria-label="Kapat"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleCreateManualTeam} className="mt-4 space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Takım Adı (Opsiyonel)
                </label>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Boşsa otomatik oluşturulur"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Yarışma / Kategori
                </label>
                <select
                  value={manualTrack}
                  onChange={(e) => setManualTrack(e.target.value as TrackType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
                >
                  {ALL_TRACKS.map((tr) => (
                    <option key={tr} value={tr}>
                      {tr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Kademe
                </label>
                <select
                  value={manualGradeBand}
                  onChange={(e) => setManualGradeBand(e.target.value as GradeBand)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
                >
                  {ALL_GRADE_BANDS.map((gb) => (
                    <option key={gb} value={gb}>
                      {gb}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Proje Başlığı (Opsiyonel)
                </label>
                <input
                  type="text"
                  value={manualProjectTitle}
                  onChange={(e) => setManualProjectTitle(e.target.value)}
                  placeholder="Örn: Akıllı Tarım Sulama Asistanı"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Proje Konusu (Opsiyonel)
                </label>
                <input
                  type="text"
                  value={manualProjectTopic}
                  onChange={(e) => setManualProjectTopic(e.target.value)}
                  placeholder="Örn: Yapay Zeka & IoT Sensör Ağı"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Proje Amacı (Opsiyonel)
              </label>
              <textarea
                rows={2}
                value={manualProjectPurpose}
                onChange={(e) => setManualProjectPurpose(e.target.value)}
                placeholder="Projenin çözdüğü problem ve hedefi (boş bırakılırsa seçilen konu veya öğrencilere göre otomatik üretilir)..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-[#1E293B] dark:bg-[#0B0E14]"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Üye Seçimi (Opsiyonel · 1 veya daha fazla seçebilir ya da boş bırakabilirsiniz)
                </span>
                <span className="font-mono text-xs text-teal-700 dark:text-teal-400">
                  {manualSelectedIds.length} seçili
                </span>
              </div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#0B0E14]/70">
                {students.map((stu) => {
                  const checked = manualSelectedIds.includes(stu.id);
                  return (
                    <div
                      key={stu.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-white dark:hover:bg-[#131B2E]"
                    >
                      <label className="flex flex-1 cursor-pointer items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleManualStudent(stu.id)}
                          className="h-3.5 w-3.5 rounded accent-teal-600"
                        />
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {studentDisplayLabel(stu)}
                        </span>
                        <span className="text-slate-400">
                          ({stu.filter_payload.grade_band} · {stu.filter_payload.track})
                        </span>
                      </label>
                      {checked && (
                        <select
                          value={manualRoles[stu.id] || stu.filter_payload.role_preferences[0] || 'Araştırma'}
                          onChange={(e) =>
                            setManualRoles((prev) => ({ ...prev, [stu.id]: e.target.value }))
                          }
                          aria-label={`${studentDisplayLabel(stu)} rolü`}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-[#1E293B] dark:bg-[#131B2E]"
                        >
                          {ALL_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={manualAutoApprove}
                  onChange={(e) => setManualAutoApprove(e.target.checked)}
                  className="h-4 w-4 rounded accent-teal-600"
                />
                Oluşturulduktan sonra doğrudan Onaylanan Takımlar’a ekle
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1E293B] dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={manualBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-60 dark:bg-[#D4AF37] dark:text-[#0B0E14] dark:hover:bg-[#E2B714]"
                >
                  {manualBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PlusCircle className="h-3.5 w-3.5" />
                  )}
                  Takım Oluştur
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Inline Matching Progress Bar */}
      {isMatchingRunning && latestJob && (
        <div className="rounded-2xl border border-teal-300/70 bg-teal-50/70 p-4 tunga-glow-soft dark:border-teal-800 dark:bg-teal-950/35">
          <div className="flex items-center justify-between gap-3 text-xs font-medium text-teal-900 dark:text-teal-200">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {latestJob.stage}
            </span>
            <span className="font-mono tabular-nums">%{latestJob.progress_pct}</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-teal-200/70 dark:bg-teal-900/70">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-300 dark:bg-teal-400"
              style={{ width: `${Math.max(8, latestJob.progress_pct)}%` }}
            />
          </div>
        </div>
      )}

      {!isStudent && latestJob?.status === 'failed' && !error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{latestJob.error_message || 'Eşleştirme başarısız oldu.'}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {/* Teams Grid */}
      {sortedTeams.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-[#1E293B] dark:bg-[#131B2E]">
          <Users className="h-8 w-8 text-slate-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            {isStudent ? 'Henüz dahil olduğunuz bir takım görünmüyor' : 'Henüz takım oluşturulmadı'}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            {isStudent
              ? 'Öğretmeniniz sizi bir takıma eklediğinde yalnızca yer aldığınız takımlar burada listelenir.'
              : studentCount === 0
                ? 'Erişiminize öğrenci listesi tanımlandığında takımlarınız burada listelenecek.'
                : '“Eşleştirmeyi Başlat” ile otomatik veya “Manuel Takım Oluştur” ile istediğiniz gibi takım kurabilirsiniz.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {sortedTeams.map((team) => {
            const sel = assignState[team.id] || { studentId: '', role: 'Araştırma' };
            const isApproved = team.status === 'approved';
            const isHold = team.status === 'hold';

            return (
              <article
                key={team.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-5 transition-all dark:bg-[#131B2E] ${
                  isApproved
                    ? 'border-teal-300/80 tunga-glow-soft dark:border-teal-700/70'
                    : 'border-slate-200 dark:border-[#1E293B]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {team.track} · {team.grade_band}
                        {isApproved && (
                          <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-400">
                            Onaylandı
                          </span>
                        )}
                        {isHold && (
                          <span className="ml-2 font-medium text-amber-700 dark:text-[#D4AF37]">
                            Beklemede
                          </span>
                        )}
                      </p>
                      <h2 className="mt-0.5 truncate text-lg font-semibold text-slate-900 dark:text-slate-100">
                        {team.team_name}
                      </h2>
                      {(team.project_title || team.project_topic) && (
                        <p className="mt-1 text-xs font-medium text-teal-700 dark:text-teal-300">
                          {team.project_title || team.project_topic}
                          {team.project_title &&
                          team.project_topic &&
                          team.project_topic !== team.project_title
                            ? ` · ${team.project_topic}`
                            : ''}
                        </p>
                      )}
                    </div>
                    <span className="font-mono text-xl font-semibold tabular-nums text-teal-700 dark:text-teal-400 shrink-0">
                      %{team.shared_vision_score}
                    </span>
                  </div>

                  <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {team.project_purpose || team.rationale}
                  </p>

                  <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-[#1E293B] dark:border-[#1E293B]">
                    {team.members.map((m) => (
                      <li
                        key={m.student_id}
                        className="flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {m.display_name}
                          </span>
                          <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {m.assigned_role}
                          </span>
                        </div>
                        {!isStudent && (
                          <button
                            type="button"
                            disabled={busyTeamId === team.id}
                            onClick={() => handleRemoveMember(team.id, m.student_id)}
                            aria-label={`${m.display_name} üyesini takımdan çıkar`}
                            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-950/40"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-3.5 dark:border-[#1E293B]">
                  {!isStudent && unmatched.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={sel.studentId}
                        onChange={(e) =>
                          setAssignState((prev) => ({
                            ...prev,
                            [team.id]: { ...sel, studentId: e.target.value },
                          }))
                        }
                        aria-label={`${team.team_name} takımına eklenecek öğrenci`}
                        className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-[#1E293B] dark:bg-[#0B0E14]"
                      >
                        <option value="">+ Öğrenci ekle</option>
                        {unmatched.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.display_name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={sel.role}
                        onChange={(e) =>
                          setAssignState((prev) => ({
                            ...prev,
                            [team.id]: { ...sel, role: e.target.value },
                          }))
                        }
                        aria-label="Rol seç"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs dark:border-[#1E293B] dark:bg-[#0B0E14]"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!sel.studentId || busyTeamId === team.id}
                        onClick={() => handleAddMember(team.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-[#1E293B] dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Ekle
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {!isStudent && !isApproved && (
                      <button
                        type="button"
                        disabled={busyTeamId === team.id}
                        onClick={() => handleStatus(team.id, 'hold')}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                          isHold
                            ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-[#D4AF37]/60 dark:bg-[#D4AF37]/15 dark:text-[#E2B714]'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-[#1E293B] dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Beklet
                      </button>
                    )}

                    {isApproved ? (
                      <>
                        {!isStudent && (
                          <button
                            type="button"
                            disabled={busyTeamId === team.id}
                            onClick={() => handleStatus(team.id, 'proposed')}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/80 px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-50 disabled:opacity-50 dark:border-[#D4AF37]/40 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/10"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Onayı Geri Çek
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenApprovedTeam(team.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary"
                        >
                          <span>Yol Haritası</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : !isStudent ? (
                      <button
                        type="button"
                        disabled={busyTeamId === team.id}
                        onClick={() => handleStatus(team.id, 'approved')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Onayla
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Collapsible Unmatched Pool (hidden for students) */}
      {!isStudent && unmatched.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white dark:border-[#1E293B] dark:bg-[#131B2E]">
          <button
            type="button"
            onClick={() => setShowUnmatched((v) => !v)}
            aria-expanded={showUnmatched}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left"
          >
            <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Takıma atanmamış öğrenciler ({unmatched.length})
            </span>
            {showUnmatched ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {showUnmatched && (
            <div className="overflow-x-auto border-t border-slate-100 px-5 pb-4 pt-2 dark:border-[#1E293B]">
              <table className="w-full text-left text-xs">
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E293B]">
                  {unmatched.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 pr-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {u.display_name}
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {u.grade_band} · {u.track}
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                        {u.role_preferences.join(', ')}
                      </td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {u.weekly_hours} sa
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
