import React from 'react';
import {
  ArrowRight,
  Database,
  FileUp,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import type { HealthResponse, RegulationDoc, TeamViewRecord } from '../types';
import type { StudentWithMask, UnmatchedStudentView } from '../utils/api';

type NavTab = 'overview' | 'student' | 'import' | 'matching' | 'teams';

interface OverviewViewProps {
  health: HealthResponse | null;
  students: StudentWithMask[];
  regulations: RegulationDoc[];
  teams: TeamViewRecord[];
  unmatched: UnmatchedStudentView[];
  onNavigate: (tab: NavTab) => void;
  onOpenSettings: () => void;
}

export function OverviewView({
  health,
  students,
  regulations,
  teams,
  unmatched,
  onNavigate,
  onOpenSettings,
}: OverviewViewProps) {
  const vectorReadyCount = students.filter((s) => s.vector_ready).length;
  const totalChunks = regulations.reduce((sum, r) => sum + r.chunks.length, 0);
  const demoCount = students.filter((s) => s.is_demo).length;
  const isStrata = health?.mode === 'strata';
  const isGemini = health?.mode === 'gemini';

  const kpis = [
    {
      label: 'Toplam Öğrenci',
      value: students.length,
      sub: demoCount > 0 ? `${demoCount} örnek kayıt` : 'Yerel kayıtlar',
    },
    {
      label: 'Hazır Vektör (1:1)',
      value: vectorReadyCount,
      sub: '1 öğrenci = 1 vektör',
    },
    {
      label: 'Oluşturulan Takım',
      value: teams.length,
      sub: `${teams.filter((t) => t.status === 'approved').length} onaylandı`,
    },
    {
      label: 'Açıkta Kalan',
      value: teams.length > 0 ? unmatched.length : students.length,
      sub: teams.length > 0 ? 'Manuel atamaya hazır' : 'Eşleştirme bekleniyor',
    },
    {
      label: 'RAG Yönetmelik',
      value: regulations.length,
      sub: `${totalChunks} parça (500–800 krk)`,
    },
  ];

  const roleCounts = students.reduce<Record<string, number>>((acc, s) => {
    for (const r of s.filter_payload.role_preferences) {
      acc[r] = (acc[r] || 0) + 1;
    }
    return acc;
  }, {});

  const trackCounts = students.reduce<Record<string, number>>((acc, s) => {
    const t = s.filter_payload.track;
    acc[t] = (acc[t] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Genel Bakış
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            BİLSEM, Teknofest ve TÜBİTAK proje takımlarını kişisel veri paylaşmadan oluşturun.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileUp className="h-4 w-4" />
            CSV İçe Aktar
          </button>
          <button
            type="button"
            onClick={() => onNavigate('matching')}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4" />
            Eşleştirme Merkezi
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {kpi.label}
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {kpi.sub}
            </p>
          </div>
        ))}
      </div>

      {/* AI & KVKK Guarantee Panel */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-5 w-5 text-teal-600 dark:text-teal-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Üç Katmanlı KVKK ve AR İzolasyonu
              </h2>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 whitespace-nowrap shrink-0"
            >
              Bağlantı Ayarları
            </button>
          </div>

          <div className="mt-5 divide-y divide-slate-100 dark:divide-slate-800">
            <div className="flex items-start gap-3 py-3 first:pt-0">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  1. Kimlik Kasası (private_vault) — Yalnızca Bu Mac
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Ad-soyad, e-posta, telefon ve kurum adı yalnızca yerel <span className="font-mono">./data/store.json</span> dosyasında tutulur; hiçbir uzak sunucuya gönderilmez.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3">
              <Layers className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  2. Yerel TF-IDF Vektör ve Kural Havuzları
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Türkçe uyumlu kosinüs benzerlik motoru doğrudan Node.js içinde çalışır. Qdrant, Ollama veya harici embedding API'si gerekmez.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3 last:pb-0">
              <Database className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  3. Tek Yönlü AR Çözümleme (CAND_xxxx → Yerel İsim)
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Her eşleştirme partisinde rastgele <span className="font-mono">CAND_xxxx</span> kodları üretilir. Yanıt döndüğünde gerçek isimler sadece yerel diskte eşleştirilir; modele geri gönderilmez.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3 text-xs dark:bg-slate-800/60">
            <div className="space-y-0.5">
              <span className="text-slate-500 dark:text-slate-400">Aktif Sağlayıcı: </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {health?.providerLabel || 'Yükleniyor...'}
              </span>
              {health?.model && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">{health.model}</span>
                </>
              )}
              {isStrata && health?.maskedStrataUrl && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                  <span className="font-mono text-teal-700 dark:text-teal-400">{health.maskedStrataUrl}</span>
                </>
              )}
            </div>
            <span className="text-slate-500 dark:text-slate-400">
              {isStrata
                ? 'Bulut yedeği kapalı (KVKK modu)'
                : isGemini
                  ? 'Yalnızca kurgusal önizleme verisi'
                  : 'Mac üzerinde Strata bağlantısı bekleniyor'}
            </span>
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Hızlı Dağılım ve Kısayollar
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Mevcut havuzdaki rol tercihleri ve yarışma kategorileri.
            </p>

            <div className="mt-4 space-y-3">
              {Object.entries(roleCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([role, count]) => {
                  const pct = students.length > 0 ? Math.round((count / students.length) * 100) : 0;
                  return (
                    <div key={role} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">{role}</span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {count} öğrenci · %{pct}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-indigo-600 transition-all dark:bg-indigo-500"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              {students.length === 0 && (
                <p className="py-4 text-center text-sm text-slate-500 dark:text-slate-400">
                  Henüz öğrenci kaydı bulunmuyor.
                </p>
              )}
            </div>

            {students.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                <span className="font-medium text-slate-900 dark:text-slate-200">Kategoriler:</span>
                {Object.entries(trackCounts).map(([track, count], idx) => (
                  <React.Fragment key={track}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span>
                      {track} <span className="font-mono tabular-nums">({count})</span>
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onNavigate('student')}
              className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span>Öğrenci Ekle / İncele</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('teams')}
              className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span>Takım Sonuçları</span>
              <Users className="h-3.5 w-3.5 text-slate-400" />
            </button>
          </div>
        </section>
      </div>

      {/* Compact Student Table Preview */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Kayıtlı Öğrenci Havuzu (Maskeli Görünüm)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Gerçek isimler ve iletişim bilgileri yalnızca Öğrenci Formu ve yerel dışa aktarımda görünür.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('student')}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
          >
            Tümünü yönet
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-6 py-3">Maskeli Ad</th>
                <th className="px-4 py-3">Anonim Kod</th>
                <th className="px-4 py-3">Kademe · Kategori</th>
                <th className="px-4 py-3">Roller</th>
                <th className="px-4 py-3">Kurum</th>
                <th className="px-6 py-3 text-right">Haftalık</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {students.slice(0, 8).map((s) => (
                <tr
                  key={s.id}
                  className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <td className="px-6 py-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {s.masked_name}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-teal-700 dark:text-teal-400 whitespace-nowrap">
                    {s.filter_payload.anon_id}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {s.filter_payload.grade_band} · {s.filter_payload.track}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {s.filter_payload.role_preferences.join(', ')}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {s.filter_payload.institution_code}
                  </td>
                  <td className="px-6 py-2.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {s.filter_payload.weekly_hours} sa
                  </td>
                </tr>
              ))}
              {students.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Henüz öğrenci yok. “CSV İçe Aktar” veya “Öğrenci Formu” ekranından kayıt ekleyin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
