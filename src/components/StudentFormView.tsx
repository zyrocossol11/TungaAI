import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  Lock,
  Plus,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ALL_GRADE_BANDS,
  ALL_ROLES,
  ALL_TRACKS,
  type GradeBand,
  type RoleType,
  type TrackType,
} from '../types';
import { api, type StudentWithMask } from '../utils/api';
import {
  makePreviewAnonId,
  maskTurkishNameClient,
  scrubPiiClient,
} from '../utils/clientPrivacy';

interface StudentFormViewProps {
  students: StudentWithMask[];
  onRefresh: () => Promise<void>;
}

interface FormState {
  real_name: string;
  email: string;
  phone: string;
  institution_name: string;
  grade_band: GradeBand;
  track: TrackType;
  role_preferences: RoleType[];
  skills_text: string;
  weekly_hours: number;
  project_idea: string;
  problem_interest: string;
  team_expectation: string;
  portfolio_summary: string;
  kvkk_consent: boolean;
}

const EMPTY_FORM: FormState = {
  real_name: '',
  email: '',
  phone: '',
  institution_name: '',
  grade_band: 'Lise',
  track: 'Teknofest',
  role_preferences: ['Yazılım'],
  skills_text: '',
  weekly_hours: 6,
  project_idea: '',
  problem_interest: '',
  team_expectation: '',
  portfolio_summary: '',
  kvkk_consent: false,
};

export function StudentFormView({ students, onRefresh }: StudentFormViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [showCleanPreview, setShowCleanPreview] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedId) || null,
    [students, selectedId],
  );

  const loadStudentIntoForm = (s: StudentWithMask) => {
    setSelectedId(s.id);
    setConfirmDeleteDoc(false);
    setFeedback(null);
    setForm({
      real_name: s.private_vault.real_name,
      email: s.private_vault.email,
      phone: s.private_vault.phone,
      institution_name: s.private_vault.institution_name,
      grade_band: s.filter_payload.grade_band,
      track: s.filter_payload.track,
      role_preferences: s.filter_payload.role_preferences,
      skills_text: s.filter_payload.skills.join(', '),
      weekly_hours: s.filter_payload.weekly_hours,
      project_idea: s.raw_vector_text_fields?.project_idea ?? s.vector_text_fields.project_idea,
      problem_interest:
        s.raw_vector_text_fields?.problem_interest ?? s.vector_text_fields.problem_interest,
      team_expectation:
        s.raw_vector_text_fields?.team_expectation ?? s.vector_text_fields.team_expectation,
      portfolio_summary:
        s.raw_vector_text_fields?.portfolio_summary ?? s.vector_text_fields.portfolio_summary,
      kvkk_consent: true,
    });
  };

  const handleResetNew = () => {
    setSelectedId(null);
    setConfirmDeleteDoc(false);
    setForm(EMPTY_FORM);
    setFeedback(null);
  };

  const toggleRole = (role: RoleType) => {
    setForm((prev) => {
      const exists = prev.role_preferences.includes(role);
      if (exists && prev.role_preferences.length === 1) return prev;
      return {
        ...prev,
        role_preferences: exists
          ? prev.role_preferences.filter((r) => r !== role)
          : [...prev.role_preferences, role],
      };
    });
  };

  // Live client-side PII scrub preview
  const liveScrub = useMemo(() => {
    const opts = { realName: form.real_name, institutionName: form.institution_name };
    const idea = scrubPiiClient(form.project_idea, opts);
    const problem = scrubPiiClient(form.problem_interest, opts);
    const expectation = scrubPiiClient(form.team_expectation, opts);
    const portfolio = scrubPiiClient(form.portfolio_summary, opts);
    const warnings = Array.from(
      new Set([
        ...idea.warnings,
        ...problem.warnings,
        ...expectation.warnings,
        ...portfolio.warnings,
      ]),
    );
    return {
      cleaned: {
        project_idea: idea.cleaned,
        problem_interest: problem.cleaned,
        team_expectation: expectation.cleaned,
        portfolio_summary: portfolio.cleaned,
      },
      warnings,
    };
  }, [
    form.real_name,
    form.institution_name,
    form.project_idea,
    form.problem_interest,
    form.team_expectation,
    form.portfolio_summary,
  ]);

  const previewAnonId = selectedStudent
    ? selectedStudent.filter_payload.anon_id
    : makePreviewAnonId(form.real_name || 'yeni-ogrenci');
  const previewMaskedName = maskTurkishNameClient(form.real_name || 'Örnek Öğrenci');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!form.real_name.trim()) {
      setFeedback({ type: 'error', text: 'Lütfen öğrenci ad soyad alanını doldurun.' });
      return;
    }
    if (!selectedId && !form.kvkk_consent) {
      setFeedback({ type: 'error', text: 'Kayıt öncesi KVKK onay kutusunu işaretleyin.' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        real_name: form.real_name,
        email: form.email,
        phone: form.phone,
        institution_name: form.institution_name,
        grade_band: form.grade_band,
        track: form.track,
        role_preferences: form.role_preferences,
        skills: form.skills_text,
        weekly_hours: form.weekly_hours,
        project_idea: form.project_idea,
        problem_interest: form.problem_interest,
        team_expectation: form.team_expectation,
        portfolio_summary: form.portfolio_summary,
        kvkk_consent: form.kvkk_consent,
      };
      if (selectedId) {
        await api.updateStudent(selectedId, payload);
        setFeedback({ type: 'ok', text: 'Öğrenci profili güncellendi ve 1:1 vektör yeniden temizlendi.' });
      } else {
        const res = await api.createStudent(payload);
        setSelectedId(res.student.id);
        setFeedback({ type: 'ok', text: 'Öğrenci yerel kasaya eklendi ve anonim vektör oluşturuldu.' });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Kayıt sırasında hata oluştu.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setFeedback(null);
    try {
      await api.deleteStudent(id);
      if (selectedId === id) handleResetNew();
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Öğrenci kaydı yerel depodan silindi.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Silme işlemi başarısız.',
      });
    }
  };

  const handleDocUpload = async (file: File) => {
    if (!selectedId) {
      setFeedback({
        type: 'error',
        text: 'Portfolyo belgesi yüklemek için önce öğrenciyi kaydedin veya listeden seçin.',
      });
      return;
    }
    setUploadingDoc(true);
    setFeedback(null);
    try {
      const res = await api.uploadStudentDoc(selectedId, file);
      loadStudentIntoForm(res.student);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Portfolyo metni (${res.extractedLength} krk) çıkarıldı, PII temizlendi ve 1:1 vektöre eklendi.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Belge okunamadı.',
      });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDocDelete = async () => {
    if (!selectedId) return;
    setDeletingDoc(true);
    setFeedback(null);
    try {
      const res = await api.deleteStudentDoc(selectedId);
      setConfirmDeleteDoc(false);
      loadStudentIntoForm(res.student);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: 'Yüklenen portfolyo belgesi ve ilgili özet metni silindi.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Belge silinemedi.',
      });
    } finally {
      setDeletingDoc(false);
    }
  };

  const outboundPayloadPreview = {
    anon_id: previewAnonId,
    role_preferences: form.role_preferences,
    skills: form.skills_text
      .split(/[,;]+/)
      .map((s) => s.trim().toLocaleLowerCase('tr-TR'))
      .filter(Boolean),
    grade_band: form.grade_band,
    track: form.track,
    institution_code: selectedStudent?.filter_payload.institution_code || 'Kurum_Yeni',
    weekly_hours: form.weekly_hours,
    vector_text_fields: showCleanPreview
      ? liveScrub.cleaned
      : {
          project_idea: form.project_idea,
          problem_interest: form.problem_interest,
          team_expectation: form.team_expectation,
          portfolio_summary: form.portfolio_summary,
        },
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Öğrenci Formu & Profil
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            3 katmanlı kayıt formu, canlı kişisel veri tarayıcısı ve yan yana Payload Inspector.
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetNew}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Yeni Öğrenci
        </button>
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left student selector */}
        <aside className="rounded-xl border border-slate-200 bg-white xl:col-span-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Kayıtlı Öğrenciler ({students.length})
            </h2>
          </div>
          <div className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {students.map((s) => {
              const active = s.id === selectedId;
              return (
                <div
                  key={s.id}
                  className={`flex items-center justify-between gap-2 px-4 py-2.5 transition-colors ${
                    active
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => loadStudentIntoForm(s)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {s.private_vault.real_name}
                    </p>
                    <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                      {s.masked_name} · {s.filter_payload.anon_id}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(s.id)}
                    aria-label={`${s.private_vault.real_name} kaydını sil`}
                    className="rounded p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            {students.length === 0 && (
              <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Liste boş. Sağdaki formdan ilk öğrenciyi ekleyin.
              </p>
            )}
          </div>
        </aside>

        {/* Center 3-layer form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 xl:col-span-5 dark:border-slate-800 dark:bg-slate-900"
        >
          {/* Layer 1 */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Katman 1 · Kimlik Kasası (Yalnızca Bu Mac)
              </h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="stu-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ad Soyad *
                </label>
                <input
                  id="stu-name"
                  type="text"
                  required
                  value={form.real_name}
                  onChange={(e) => setForm({ ...form, real_name: e.target.value })}
                  placeholder="Ör. Çınar Uysal"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="stu-inst" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Okul / BİLSEM Kurum Adı
                </label>
                <input
                  id="stu-inst"
                  type="text"
                  value={form.institution_name}
                  onChange={(e) => setForm({ ...form, institution_name: e.target.value })}
                  placeholder="Ör. Kuzeyşehir BİLSEM"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="stu-email" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  E-posta
                </label>
                <input
                  id="stu-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="ornek@okul.edu.tr"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="stu-phone" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Telefon
                </label>
                <input
                  id="stu-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="05XX XXX XX XX"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />

          {/* Layer 2 */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Katman 2 · Sert Filtre Alanları (1 Öğrenci = 1 Kayıt)
            </h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="stu-grade" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Kademe
                </label>
                <select
                  id="stu-grade"
                  value={form.grade_band}
                  onChange={(e) => setForm({ ...form, grade_band: e.target.value as GradeBand })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {ALL_GRADE_BANDS.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="stu-track" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Kategori
                </label>
                <select
                  id="stu-track"
                  value={form.track}
                  onChange={(e) => setForm({ ...form, track: e.target.value as TrackType })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {ALL_TRACKS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="stu-hours" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Haftalık Saat
                </label>
                <input
                  id="stu-hours"
                  type="number"
                  min={1}
                  max={40}
                  value={form.weekly_hours}
                  onChange={(e) => setForm({ ...form, weekly_hours: Number(e.target.value) || 1 })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tercih Edilen Roller
              </span>
              <div className="flex flex-wrap gap-2">
                {ALL_ROLES.map((role) => {
                  const selected = form.role_preferences.includes(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => toggleRole(role)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {role}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="stu-skills" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Beceriler (virgülle ayırın)
              </label>
              <input
                id="stu-skills"
                type="text"
                value={form.skills_text}
                onChange={(e) => setForm({ ...form, skills_text: e.target.value })}
                placeholder="Python, OpenCV, Arduino, SolidWorks"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />

          {/* Layer 3 */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Katman 3 · Vektör Metinleri (PII Otomatik Temizlenir)
              </h2>
              <button
                type="button"
                onClick={() => setShowCleanPreview((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 dark:text-teal-400"
              >
                <Eye className="h-3.5 w-3.5" />
                {showCleanPreview ? 'Ön Temizlik Açık' : 'Ön Temizlik Önizle'}
              </button>
            </div>

            {liveScrub.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <ul className="space-y-0.5">
                    {liveScrub.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="stu-idea" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Proje Fikri
              </label>
              <textarea
                id="stu-idea"
                rows={2}
                value={form.project_idea}
                onChange={(e) => setForm({ ...form, project_idea: e.target.value })}
                placeholder="Ör. Orman yangınlarını erken tespit eden otonom keşif İHA..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="stu-problem" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Çözmek İstediği Problem
              </label>
              <textarea
                id="stu-problem"
                rows={2}
                value={form.problem_interest}
                onChange={(e) => setForm({ ...form, problem_interest: e.target.value })}
                placeholder="Ör. Afet bölgesinde kesintisiz iletişim..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="stu-exp" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Takım Beklentisi
              </label>
              <textarea
                id="stu-exp"
                rows={2}
                value={form.team_expectation}
                onChange={(e) => setForm({ ...form, team_expectation: e.target.value })}
                placeholder="Ör. Donanım ve tasarım konusunda düzenli çalışan ekip..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="stu-port" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Portfolyo Özeti
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingDoc}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-50 dark:text-indigo-400"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingDoc ? 'Okunuyor...' : 'PDF / DOCX / TXT Yükle'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleDocUpload(file);
                    e.target.value = '';
                  }}
                />
              </div>
              <textarea
                id="stu-port"
                rows={2}
                value={form.portfolio_summary}
                onChange={(e) => setForm({ ...form, portfolio_summary: e.target.value })}
                placeholder="Önceki yarışma, proje veya atölye deneyimleri..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {selectedStudent?.portfolio_file_name && (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex min-w-0 items-center gap-1 truncate">
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      Yüklenen belge: {selectedStudent.portfolio_file_name}
                    </span>
                  </span>
                  {confirmDeleteDoc ? (
                    <span className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={deletingDoc}
                        onClick={() => void handleDocDelete()}
                        className="rounded bg-red-600 px-2 py-0.5 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {deletingDoc ? 'Siliniyor...' : 'Evet, Sil'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingDoc}
                        onClick={() => setConfirmDeleteDoc(false)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-slate-700 dark:border-slate-700 dark:text-slate-300"
                      >
                        Vazgeç
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDoc(true)}
                      aria-label={`${selectedStudent.portfolio_file_name} belgesini sil`}
                      className="inline-flex items-center gap-1 font-medium text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Belgeyi Sil
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <label className="flex items-start gap-2.5 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.kvkk_consent}
              onChange={(e) => setForm({ ...form, kvkk_consent: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
            />
            <span>
              KVKK kapsamında açık rıza metninin alındığını ve gerçek kimlik bilgilerinin yalnızca bu yerel bilgisayarda tutulacağını onaylıyorum.
            </span>
          </label>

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

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving
              ? 'Kaydediliyor...'
              : selectedId
                ? 'Profili Güncelle & Vektörü Yenile'
                : 'Yerel Kasaya Kaydet'}
          </button>
        </form>

        {/* Right Side-by-Side Payload Inspector */}
        <section className="space-y-4 xl:col-span-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Mac'te Kalan Kimlik Kasası
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Bu alan hiçbir LLM sunucusuna (Strata veya Gemini) gönderilmez.
            </p>
            <div className="mt-3 space-y-1.5 rounded-lg bg-slate-50 p-3 font-mono text-xs dark:bg-slate-950">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">real_name</span>
                <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                  {form.real_name || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">masked_name</span>
                <span className="text-teal-700 dark:text-teal-400">{previewMaskedName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">email</span>
                <span className="truncate text-slate-700 dark:text-slate-300">{form.email || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">phone</span>
                <span className="text-slate-700 dark:text-slate-300">{form.phone || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">institution_name</span>
                <span className="truncate text-slate-700 dark:text-slate-300">
                  {form.institution_name || '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-teal-200 bg-white p-5 dark:border-teal-900/60 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Send className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Strata'ya Giden Anonim Veri
                </h3>
              </div>
              <span className="font-mono text-xs text-teal-700 dark:text-teal-400">
                {previewAnonId}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {showCleanPreview
                ? 'Canlı PII temizliği uygulanmış son JSON çıktısı:'
                : 'Ön temizlik önizlemesini açmak için soldaki düğmeyi kullanın.'}
            </p>
            <pre className="mt-3 max-h-[360px] overflow-auto rounded-lg bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-teal-100">
              {JSON.stringify(outboundPayloadPreview, null, 2)}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
