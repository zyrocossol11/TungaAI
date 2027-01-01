import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  FileUp,
  LayoutDashboard,
  Menu,
  Moon,
  Settings,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  HardFilterRules,
  HealthResponse,
  ImportedFileRecord,
  PrivacyViewMode,
  PublicSettingsResponse,
  RegulationDoc,
  TeamViewRecord,
} from './types';
import { api, type StudentWithMask, type UnmatchedStudentView } from './utils/api';
import { OverviewView } from './components/OverviewView';
import { StudentFormView } from './components/StudentFormView';
import { ImportRulesView } from './components/ImportRulesView';
import { MatchingCenterView } from './components/MatchingCenterView';
import { TeamsView } from './components/TeamsView';
import { SettingsModal } from './components/SettingsModal';

type NavTab = 'overview' | 'student' | 'import' | 'matching' | 'teams';

const DEFAULT_RULES_UI: HardFilterRules = {
  min_team_size: 2,
  max_team_size: 4,
  same_grade_band: true,
  same_institution: false,
  require_complementary_roles: true,
  match_track: true,
  advisor_required: true,
  batch_size: 18,
};

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Genel Bakış', icon: LayoutDashboard },
  { id: 'student', label: 'Öğrenci Formu & Profil', icon: UserPlus },
  { id: 'import', label: 'Veri İçe Aktar & Kurallar', icon: FileUp },
  { id: 'matching', label: 'Eşleştirme Merkezi', icon: Cpu },
  { id: 'teams', label: 'Takım Sonuçları', icon: Users },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('takimesle_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [settings, setSettings] = useState<PublicSettingsResponse | null>(null);
  const [students, setStudents] = useState<StudentWithMask[]>([]);
  const [importedFiles, setImportedFiles] = useState<ImportedFileRecord[]>([]);
  const [demoCount, setDemoCount] = useState(0);
  const [regulations, setRegulations] = useState<RegulationDoc[]>([]);
  const [rules, setRules] = useState<HardFilterRules>(DEFAULT_RULES_UI);
  const [privacyView, setPrivacyView] = useState<PrivacyViewMode>('masked');
  const [teams, setTeams] = useState<TeamViewRecord[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedStudentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('takimesle_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const refreshTeams = useCallback(
    async (view: PrivacyViewMode = privacyView) => {
      const res = await api.getTeams(view);
      setTeams(res.teams);
      setUnmatched(res.unmatched);
    },
    [privacyView],
  );

  const refreshAll = useCallback(async () => {
    try {
      setLoadError(null);
      const [h, s, stu, imp, reg, ru, t] = await Promise.all([
        api.health(),
        api.getSettings(),
        api.getStudents(),
        api.getImports(),
        api.getRegulations(),
        api.getRules(),
        api.getTeams(privacyView),
      ]);
      setHealth(h);
      setSettings(s);
      setStudents(stu.students);
      setImportedFiles(imp.importedFiles);
      setDemoCount(stu.demoCount);
      setRegulations(reg.regulations);
      setRules(ru.rules);
      setTeams(t.teams);
      setUnmatched(t.unmatched);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Sunucuya bağlanılamadı.');
    } finally {
      setLoading(false);
    }
  }, [privacyView]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleChangePrivacyView = async (view: PrivacyViewMode) => {
    setPrivacyView(view);
    await refreshTeams(view);
  };

  const navigate = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const isGeminiCloud = health?.mode === 'gemini';
  const isStrataLocal = health?.mode === 'strata';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5 dark:border-slate-800">
            <img
              src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
              alt="Tunga AI logosu"
              className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
            />
            <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Tunga AI
            </span>
          </div>

          <nav className="flex-1 space-y-1 p-3" aria-label="Ana menü">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <p className="font-medium text-slate-700 dark:text-slate-300">
              Yerel Depolama (JSON)
            </p>
            <p className="mt-0.5 font-mono text-[11px] truncate">./data/store.json</p>
            <p className="mt-1">
              {students.length} öğrenci · {teams.length} takım
            </p>
          </div>
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl dark:bg-slate-900">
              <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
                    alt="Tunga AI logosu"
                    className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
                  />
                  <span className="text-base font-semibold">Tunga AI</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Menüyü kapat"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-3" aria-label="Mobil menü">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${
                        active
                          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Header */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Menüyü aç"
                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
                BİLSEM & Teknofest Proje Eşleştirme
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span
                className={`hidden items-center rounded-md border px-2.5 py-1 text-xs font-medium sm:inline-flex whitespace-nowrap shrink-0 ${
                  isStrataLocal
                    ? 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-900/70 dark:bg-teal-950/50 dark:text-teal-300'
                    : isGeminiCloud
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900/70 dark:bg-indigo-950/50 dark:text-indigo-300'
                      : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                {health?.providerLabel || 'Kontrol ediliyor...'}
              </span>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Settings className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Bağlantı Ayarları</span>
              </button>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? 'Açık temaya geç' : 'Koyu temaya geç'}
                className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 shrink-0"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </header>

          {/* Cloud Preview Warning Banner */}
          {isGeminiCloud && (
            <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-6 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p>
                  <strong>AI Studio Bulut Önizleme Modu:</strong> Gerçek öğrenci CSV dosyalarını yüklemeyin. Uygulamayı Mac'inize indirip <span className="font-mono">npm start</span> ile çalıştırdığınızda tüm veriler yerel diskte kalır ve Tailscale üzerinden Strata'ya yalnızca anonim <span className="font-mono">CAND_xxxx</span> gider.
                </p>
              </div>
            </div>
          )}

          {/* Main Workspace */}
          <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:py-8">
            {loadError && (
              <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                {loadError}
              </div>
            )}

            {loading ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div
                    key={n}
                    className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                  />
                ))}
              </div>
            ) : activeTab === 'overview' ? (
              <OverviewView
                health={health}
                students={students}
                regulations={regulations}
                teams={teams}
                unmatched={unmatched}
                onNavigate={navigate}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            ) : activeTab === 'student' ? (
              <StudentFormView students={students} onRefresh={refreshAll} />
            ) : activeTab === 'import' ? (
              <ImportRulesView
                demoCount={demoCount}
                importedFiles={importedFiles}
                rules={rules}
                regulations={regulations}
                onRefresh={refreshAll}
              />
            ) : activeTab === 'matching' ? (
              <MatchingCenterView
                onCompleted={() => refreshAll()}
                onGoToTeams={() => navigate('teams')}
              />
            ) : (
              <TeamsView
                privacyView={privacyView}
                onChangePrivacyView={handleChangePrivacyView}
                teams={teams}
                unmatched={unmatched}
                onRefresh={(v) => refreshTeams(v)}
                onGoToMatching={() => navigate('matching')}
              />
            )}
          </main>
        </div>
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdated={refreshAll}
      />
    </div>
  );
}
