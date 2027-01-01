import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  PencilLine,
  Printer,
  RotateCcw,
  Sparkles,
  Users,
} from 'lucide-react';
import type { PrivacyViewMode, StaffRole, TeamViewRecord } from '../types';
import { api } from '../utils/api';

interface ApprovedTeamsViewProps {
  userRole: StaffRole;
  teams: TeamViewRecord[];
  privacyView: PrivacyViewMode;
  selectedTeamId: string | null;
  onSelectTeamId: (id: string | null) => void;
  onRefresh: (view?: PrivacyViewMode) => Promise<void>;
  onGoToTeams: () => void;
}

const COMPETITION_PRESETS = ['Teknofest', 'TÜBİTAK 2204-A', 'TÜBİTAK 2204-B', 'BİLSEM', 'FRC Robotik'];

export function ApprovedTeamsView({
  userRole,
  teams,
  privacyView,
  selectedTeamId,
  onSelectTeamId,
  onRefresh,
  onGoToTeams,
}: ApprovedTeamsViewProps) {
  const isStudent = userRole === 'student';

  const approvedTeams = useMemo(
    () =>
      teams
        .filter((t) => t.status === 'approved')
        .sort((a, b) => b.shared_vision_score - a.shared_vision_score),
    [teams],
  );

  const activeTeam = approvedTeams.find((t) => t.id === selectedTeamId) || null;

  const [competitionName, setCompetitionName] = useState('');
  const [category, setCategory] = useState('');
  const [customNotes, setCustomNotes] = useState('');
  const [detailTab, setDetailTab] = useState<'roadmap' | 'members' | 'template'>('roadmap');
  const [generating, setGenerating] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Project Title / Purpose / Topic editing state
  const [editingProject, setEditingProject] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  const [projectPurpose, setProjectPurpose] = useState('');
  const [projectTopic, setProjectTopic] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  useEffect(() => {
    if (!activeTeam) return;
    setCompetitionName(activeTeam.roadmap?.competition_name || activeTeam.track);
    setCategory(activeTeam.roadmap?.category || activeTeam.grade_band);
    setCustomNotes('');
    setProjectTitle(activeTeam.project_title || '');
    setProjectPurpose(activeTeam.project_purpose || '');
    setProjectTopic(activeTeam.project_topic || '');
    setEditingProject(false);
    setError(null);
    setDetailTab('roadmap');
  }, [activeTeam?.id]);

  const handleGenerate = async () => {
    if (!activeTeam || isStudent) return;
    if (!competitionName.trim()) {
      setError('Lütfen yarışma veya konferans adını girin.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      await api.generateRoadmap(activeTeam.id, {
        competition_name: competitionName.trim(),
        category: category.trim() || activeTeam.grade_band,
        custom_notes: customNotes.trim(),
        view: privacyView,
      });
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yol haritası oluşturulamadı.');
    } finally {
      setGenerating(false);
    }
  };

  const handleWithdrawApproval = async (teamId: string) => {
    if (isStudent) return;
    setWithdrawingId(teamId);
    setError(null);
    try {
      await api.patchTeam(teamId, {
        action: 'set_status',
        status: 'proposed',
        view: privacyView,
      });
      if (selectedTeamId === teamId) {
        onSelectTeamId(null);
      }
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Takım onayı geri çekilemedi.');
    } finally {
      setWithdrawingId(null);
    }
  };

  const handleSaveProject = async (andRegenerate: boolean) => {
    if (!activeTeam || isStudent) return;
    setSavingProject(true);
    setError(null);
    try {
      await api.patchTeam(activeTeam.id, {
        action: 'update_project',
        project_title: projectTitle.trim(),
        project_purpose: projectPurpose.trim(),
        project_topic: projectTopic.trim(),
        view: privacyView,
      });
      if (andRegenerate) {
        await api.generateRoadmap(activeTeam.id, {
          competition_name: competitionName.trim() || activeTeam.roadmap?.competition_name || activeTeam.track,
          category: category.trim() || activeTeam.roadmap?.category || activeTeam.grade_band,
          custom_notes: customNotes.trim(),
          view: privacyView,
        });
      }
      setEditingProject(false);
      await onRefresh(privacyView);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proje bilgileri güncellenemedi.');
    } finally {
      setSavingProject(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!activeTeam?.roadmap) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      await api.downloadRoadmapPdf(activeTeam.id, privacyView, activeTeam.team_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (approvedTeams.length === 0) {
    return (
      <div className="animate-tunga-fade-up space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isStudent ? 'Onaylanan Takımlarım' : 'Onaylanan Takımlar'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Yol haritası, sıralı görev planı ve ön değerlendirme şablonu yalnızca onaylanan takımlarda üretilir.
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-[#1E293B] dark:bg-[#131B2E]">
          <CheckCircle2 className="h-9 w-9 text-teal-600/70 dark:text-teal-400/70" />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Henüz onaylanmış bir takım yok
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            {isStudent
              ? 'Takımınız öğretmeniniz tarafından onaylandığında yol haritası ve şablonlar burada açılır.'
              : 'Takımlar sayfasından beğendiğiniz bir takımı onayladığınızda burada listelenir.'}
          </p>
          <button
            type="button"
            onClick={onGoToTeams}
            className="mt-5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {isStudent ? 'Takımlarıma Git' : 'Takımlara Git'}
          </button>
        </div>
      </div>
    );
  }

  // Team Detail Workspace
  if (activeTeam) {
    const roadmap = activeTeam.roadmap;

    return (
      <div className="animate-tunga-fade-up space-y-6">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectTeamId(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Tüm Onaylanan Takımlar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {!isStudent && (
              <button
                type="button"
                disabled={withdrawingId === activeTeam.id}
                onClick={() => void handleWithdrawApproval(activeTeam.id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/80 bg-amber-50/70 px-3.5 py-2 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:border-[#D4AF37]/45 dark:bg-[#D4AF37]/10 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/20"
              >
                {withdrawingId === activeTeam.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Onayı Geri Çek
              </button>
            )}

            {roadmap && (
              <>
                <button
                  type="button"
                  disabled={downloadingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-50 tunga-glow-gold dark:bg-[#D4AF37] dark:text-[#0B0E14] dark:hover:bg-[#E2B714]"
                >
                  {downloadingPdf ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Yol Haritasını PDF İndir
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Yazdır
                </button>
              </>
            )}
          </div>
        </div>

        {/* Team Summary Header */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 tunga-glow-soft dark:border-[#1E293B] dark:bg-[#131B2E]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeTeam.track} · {activeTeam.grade_band} · Onaylandı
              </p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {activeTeam.team_name}
              </h1>

              {(activeTeam.project_title || activeTeam.project_topic || activeTeam.project_purpose) && !editingProject && (
                <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs space-y-1 dark:border-[#1E293B] dark:bg-[#0B0E14]/70">
                  {activeTeam.project_title && (
                    <p>
                      <strong className="text-teal-700 dark:text-teal-300">Proje Başlığı:</strong>{' '}
                      <span className="text-slate-900 dark:text-slate-100">{activeTeam.project_title}</span>
                    </p>
                  )}
                  {activeTeam.project_topic &&
                    activeTeam.project_topic !== activeTeam.project_title && (
                      <p>
                        <strong className="text-teal-700 dark:text-teal-300">Konu:</strong>{' '}
                        <span className="text-slate-700 dark:text-slate-300">{activeTeam.project_topic}</span>
                      </p>
                    )}
                  {activeTeam.project_purpose && (
                    <p>
                      <strong className="text-teal-700 dark:text-teal-300">Amaç:</strong>{' '}
                      <span className="text-slate-700 dark:text-slate-300">{activeTeam.project_purpose}</span>
                    </p>
                  )}
                </div>
              )}

              <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {activeTeam.rationale}
              </p>
            </div>

            <div className="flex flex-col items-end gap-2 shrink-0">
              <div className="text-right">
                <p className="font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                  %{activeTeam.shared_vision_score}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Uyum Puanı</p>
              </div>
              {!isStudent && (
                <button
                  type="button"
                  onClick={() => setEditingProject((v) => !v)}
                  className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-[#1E293B] dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <PencilLine className="h-3.5 w-3.5" />
                  {editingProject ? 'Düzenlemeyi Kapat' : 'Proje Bilgilerini Düzenle'}
                </button>
              )}
            </div>
          </div>

          {editingProject && !isStudent && (
            <div className="no-print mt-4 space-y-3 rounded-xl border border-teal-300/70 bg-slate-50/70 p-4 dark:border-teal-700/60 dark:bg-[#0B0E14]/90">
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Proje Başlığı
                  </label>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="Örn: Otonom Sera İzleme"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#131B2E]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Proje Konusu
                  </label>
                  <input
                    type="text"
                    value={projectTopic}
                    onChange={(e) => setProjectTopic(e.target.value)}
                    placeholder="Örn: Yapay Zeka Görüntü İşleme"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#131B2E]"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Proje Amacı
                </label>
                <textarea
                  rows={2}
                  value={projectPurpose}
                  onChange={(e) => setProjectPurpose(e.target.value)}
                  placeholder="Projenin amacı ve hedef çıktısı..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#131B2E]"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={savingProject}
                  onClick={() => void handleSaveProject(false)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-200"
                >
                  Sadece Kaydet
                </button>
                <button
                  type="button"
                  disabled={savingProject}
                  onClick={() => void handleSaveProject(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  {savingProject && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Kaydet ve Yol Haritasını Yeniden Oluştur
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-[#1E293B] dark:text-slate-300">
            {activeTeam.members.map((m) => (
              <span key={m.student_id}>
                <strong className="text-slate-900 dark:text-slate-100">{m.display_name}</strong>{' '}
                · {m.assigned_role}
              </span>
            ))}
          </div>
        </section>

        {/* Web-Grounded Competition Format Generator (Hidden for Student role) */}
        {!isStudent && (
          <section className="no-print rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#1E293B] dark:bg-[#131B2E]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Yarışma / Konferans Formatı ve Yol Haritası Oluşturucu
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Yalnızca yarışma adı internette aranır; öğrenci verileriniz dışarı gönderilmez.
                </p>
              </div>
              <Globe className="h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              {COMPETITION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCompetitionName(preset)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    competitionName === preset
                      ? 'border-teal-400 bg-teal-50 text-teal-900 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-[#1E293B] dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div>
                <label
                  htmlFor="comp-name-input"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Yarışma / Konferans Adı
                </label>
                <input
                  id="comp-name-input"
                  type="text"
                  value={competitionName}
                  onChange={(e) => setCompetitionName(e.target.value)}
                  placeholder="Örn: Teknofest, IEEE Konferansı, FRC..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>

              <div>
                <label
                  htmlFor="comp-cat-input"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Kategori / Alan
                </label>
                <input
                  id="comp-cat-input"
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Örn: Sağlıkta Yapay Zeka, Lise"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>

              <div>
                <label
                  htmlFor="comp-notes-input"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Ek Öğretmen Notu (İsteğe Bağlı)
                </label>
                <input
                  id="comp-notes-input"
                  type="text"
                  value={customNotes}
                  onChange={(e) => setCustomNotes(e.target.value)}
                  placeholder="Örn: 6 haftalık plan olsun"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#0B0E14]"
                />
              </div>
            </div>

            {error && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {roadmap
                  ? `Son üretim: ${new Date(roadmap.generated_at).toLocaleString('tr-TR')} · ${roadmap.web_grounded ? 'Web formatı doğrulandı' : 'Standart şablon'}`
                  : 'Henüz bu takım için yol haritası oluşturulmadı.'}
              </p>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-teal-700 disabled:opacity-60 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                {generating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {generating
                  ? 'Format Aranıyor ve Hazırlanıyor...'
                  : roadmap
                    ? 'Yol Haritasını Yeniden Oluştur'
                    : 'Yol Haritası & Şablon Oluştur'}
              </button>
            </div>
          </section>
        )}

        {/* Notice if student opens team without generated roadmap yet */}
        {isStudent && !roadmap && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-400">
            Öğretmeniniz henüz bu takım için yarışma yol haritasını oluşturmadı. Oluşturulduğunda adım adım görevlerinizi burada görebileceksiniz.
          </div>
        )}

        {/* Generated Roadmap Content */}
        {roadmap && (
          <div className="space-y-5">
            {/* Section Tabs */}
            <div
              className="no-print inline-flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-[#131B2E]"
              role="tablist"
              aria-label="Yol haritası sekmeleri"
            >
              {[
                { id: 'roadmap' as const, label: 'Genel Yol Haritası', icon: Calendar },
                { id: 'members' as const, label: 'Kişi Bazlı Sıralı Görevler', icon: Users },
                { id: 'template' as const, label: 'Ön Değerlendirme Şablonu', icon: FileText },
              ].map((t) => {
                const Icon = t.icon;
                const active = detailTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setDetailTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-all ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm tunga-glow-active dark:bg-[#0B0E14] dark:text-teal-200'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Tab 1: General Roadmap */}
            <section
              className={`${detailTab === 'roadmap' ? 'block' : 'hidden print:block'} space-y-5`}
            >
              <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#1E293B] dark:bg-[#131B2E]">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {roadmap.competition_name} · {roadmap.category}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {roadmap.summary}
                </p>

                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  {roadmap.phases.map((phase) => (
                    <div
                      key={phase.order}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#1E293B] dark:bg-[#0B0E14]/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {phase.order}. {phase.title}
                        </p>
                        <span className="font-mono text-xs text-teal-700 dark:text-teal-400 whitespace-nowrap">
                          {phase.duration}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        {phase.goal}
                      </p>
                      {phase.deliverables.length > 0 && (
                        <ul className="mt-2.5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                          {phase.deliverables.map((d, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-500" />
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {roadmap.web_sources.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#1E293B] dark:bg-[#131B2E]">
                  <p className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <BookOpen className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                    Yararlanılan Güncel Web Kaynakları
                  </p>
                  <ul className="mt-2.5 space-y-1.5 text-xs">
                    {roadmap.web_sources.map((src, i) => (
                      <li key={i}>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-teal-700 hover:underline dark:text-teal-400"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">{src.title}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Tab 2: Member-by-member ordered tasks */}
            <section
              className={`${detailTab === 'members' ? 'block' : 'hidden print:block'} space-y-4`}
            >
              {roadmap.member_tasks.map((mt) => {
                const liveMember = activeTeam.members.find((m) => m.student_id === mt.student_id);
                const label = liveMember?.display_name || mt.display_name;
                return (
                  <div
                    key={mt.student_id}
                    className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#1E293B] dark:bg-[#131B2E]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-[#1E293B]">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {label}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Rol: {mt.role} · <span className="font-mono">{mt.anon_id}</span>
                        </p>
                      </div>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {mt.steps.length} sıralı adım
                      </span>
                    </div>

                    <ol className="mt-4 space-y-3">
                      {mt.steps.map((step) => (
                        <li
                          key={step.order}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#1E293B] dark:bg-[#0B0E14]/70"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              <span className="mr-1.5 font-mono text-teal-700 dark:text-teal-400">
                                {step.order}.
                              </span>
                              {step.action}
                            </p>
                            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {step.duration}
                            </span>
                          </div>
                          <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                            <strong className="text-slate-800 dark:text-slate-200">
                              Araştıracağı Konu:
                            </strong>{' '}
                            {step.research_topic}
                          </p>
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                            <strong className="text-slate-800 dark:text-slate-200">
                              Teslim Çıktısı:
                            </strong>{' '}
                            {step.deliverable}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </section>

            {/* Tab 3: Pre-evaluation report template */}
            <section
              className={`${detailTab === 'template' ? 'block' : 'hidden print:block'} space-y-5`}
            >
              <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#1E293B] dark:bg-[#131B2E]">
                <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  Belge Türü: {roadmap.format_overview.document_type}
                </p>

                {roadmap.format_overview.evaluation_criteria.length > 0 && (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
                          <th className="py-2 pr-4">Değerlendirme Kriteri</th>
                          <th className="px-3 py-2">Ağırlık</th>
                          <th className="py-2 pl-3">İpucu</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#1E293B]">
                        {roadmap.format_overview.evaluation_criteria.map((c, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100">
                              {c.criterion}
                            </td>
                            <td className="px-3 py-2.5 font-mono tabular-nums text-teal-700 dark:text-teal-400">
                              {c.weight}
                            </td>
                            <td className="py-2.5 pl-3 text-slate-600 dark:text-slate-400">
                              {c.tip}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {roadmap.format_overview.disqualification_warnings.length > 0 && (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                    <p className="font-semibold">Dikkat Edilmesi Gereken Kritik Kurallar</p>
                    <ul className="mt-1.5 space-y-1">
                      {roadmap.format_overview.disqualification_warnings.map((w, i) => (
                        <li key={i}>• {w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {roadmap.pre_evaluation_template.map((sec, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#1E293B] dark:bg-[#131B2E]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {sec.section}
                    </h4>
                    {sec.limit_note && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {sec.limit_note}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                    {sec.guidance}
                  </p>
                  <div className="mt-3 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 dark:bg-[#0B0E14] dark:text-slate-300">
                    {sec.starter_text}
                  </div>
                  {sec.checklist.length > 0 && (
                    <ul className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                      {sec.checklist.map((item, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <span className="inline-block h-3.5 w-3.5 rounded border border-slate-300 dark:border-slate-600" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </section>
          </div>
        )}
      </div>
    );
  }

  // Approved Teams Grid List
  return (
    <div className="animate-tunga-fade-up space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {isStudent ? 'Onaylanan Takımlarım' : 'Onaylanan Takımlar'}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Bir takıma tıklayarak yarışmaya özel yol haritasını, kişi bazlı sıralı görevleri ve ön değerlendirme şablonunu açın.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        {approvedTeams.map((team) => (
          <div
            key={team.id}
            onClick={() => onSelectTeamId(team.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onSelectTeamId(team.id);
            }}
            className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 text-left transition-all hover:border-teal-400/70 hover:tunga-glow-soft dark:border-[#1E293B] dark:bg-[#131B2E] dark:hover:border-teal-500/50"
          >
            <div className="w-full">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {team.track} · {team.grade_band} ·{' '}
                    <span className="font-medium text-teal-700 dark:text-teal-400">Onaylandı</span>
                  </p>
                  <h2 className="mt-1 text-lg font-semibold text-slate-900 transition-colors group-hover:text-teal-700 dark:text-slate-100 dark:group-hover:text-teal-300">
                    {team.team_name}
                  </h2>
                  {team.project_title && (
                    <p className="mt-0.5 text-xs font-medium text-amber-700 dark:text-[#D4AF37]">
                      {team.project_title}
                    </p>
                  )}
                </div>
                <span className="font-mono text-xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                  %{team.shared_vision_score}
                </span>
              </div>

              <p className="mt-2.5 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">
                {team.project_purpose || team.rationale}
              </p>
            </div>

            <div className="mt-4 flex w-full flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5 text-xs dark:border-[#1E293B]">
              <span className="text-slate-500 dark:text-slate-400">
                {team.members.length} üye
              </span>
              <div className="flex items-center gap-3">
                {!isStudent && (
                  <button
                    type="button"
                    disabled={withdrawingId === team.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleWithdrawApproval(team.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300/70 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-50 dark:border-[#D4AF37]/40 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/10"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Onayı Geri Çek
                  </button>
                )}
                <span className="font-medium text-teal-700 dark:text-teal-400">
                  {team.roadmap
                    ? `${team.roadmap.competition_name} planı hazır →`
                    : 'Yol haritası oluştur →'}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
