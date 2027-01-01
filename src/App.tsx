import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  FileUp,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Shield,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  HardFilterRules,
  ImportedFileRecord,
  PrivacyViewMode,
  PublicSettingsResponse,
  PublicStaffUser,
  RegulationDoc,
  TeamViewRecord,
} from './types';
import {
  api,
  setAuthToken,
  setOnUnauthorized,
  type StudentWithMask,
  type UnmatchedStudentView,
} from './utils/api';
import { AuthGateView } from './components/AuthGateView';
import { TungaLogoIntro } from './components/TungaLogoIntro';
import { QuickSwitcherModal, type QuickActionItem } from './components/QuickSwitcherModal';
import { OverviewView, type NavTab } from './components/OverviewView';
import { StudentFormView } from './components/StudentFormView';
import { ImportRulesView } from './components/ImportRulesView';
import { MatchingCenterView } from './components/MatchingCenterView';
import { TeamsView } from './components/TeamsView';
import { ApprovedTeamsView } from './components/ApprovedTeamsView';
import { AssistantView } from './components/AssistantView';
import { AdminPanelView } from './components/AdminPanelView';
import { SettingsModal } from './components/SettingsModal';
import { testConnection } from './lib/firebase';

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

interface NavItemDef {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'overview', label: 'Genel Bakış', icon: LayoutDashboard },
  { id: 'student', label: 'Öğrenciler', icon: UserPlus },
  { id: 'import', label: 'Dosya & Kurallar', icon: FileUp },
  { id: 'matching', label: 'Eşleştirme', icon: Cpu },
  { id: 'teams', label: 'Takımlar', icon: Users },
  { id: 'approved', label: 'Onaylanan Takımlar', icon: CheckCircle2 },
  { id: 'assistant', label: 'AI Asistan', icon: MessageSquare },
  { id: 'admin', label: 'Yönetim Paneli', icon: Shield, adminOnly: true },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [currentUser, setCurrentUser] = useState<PublicStaffUser | null>(null);
  const [showIntro, setShowIntro] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedApprovedTeamId, setSelectedApprovedTeamId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tunga_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [settings, setSettings] = useState<PublicSettingsResponse | null>(null);
  const [students, setStudents] = useState<StudentWithMask[]>([]);
  const [importedFiles, setImportedFiles] = useState<ImportedFileRecord[]>([]);
  const [demoCount, setDemoCount] = useState(0);
  const [regulations, setRegulations] = useState<RegulationDoc[]>([]);
  const [rules, setRules] = useState<HardFilterRules>(DEFAULT_RULES_UI);
  const [privacyView, setPrivacyView] = useState<PrivacyViewMode>('masked');
  const [teams, setTeams] = useState<TeamViewRecord[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedStudentView[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const isAdmin = currentUser?.role === 'admin';

  // Apply light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('tunga_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Run one-time Firestore connectivity check on boot
  useEffect(() => {
    void testConnection();
  }, []);

  // Load initial auth status
  useEffect(() => {
    api
      .authStatus()
      .then((status) => {
        setAuthStatus(status);
        if (status.authenticated && status.user) {
          setCurrentUser(status.user);
        }
      })
      .catch(() => {
        setAuthStatus({
          needsSetup: false,
          adminUsesEnv: false,
          authenticated: false,
          user: null,
        });
      });

    setOnUnauthorized(() => {
      setAuthToken(null);
      setCurrentUser(null);
      setShowIntro(false);
    });
    return () => setOnUnauthorized(null);
  }, []);

  // Keep staff online presence active via lightweight heartbeat
  useEffect(() => {
    if (!currentUser) return;
    const interval = window.setInterval(() => {
      void api.heartbeat().catch(() => {
        // ignore transient network error
      });
    }, 30000);
    return () => window.clearInterval(interval);
  }, [currentUser]);

  // Cmd/Ctrl + K quick switcher shortcut
  useEffect(() => {
    if (!currentUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setQuickSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentUser]);

  const refreshTeams = useCallback(
    async (view: PrivacyViewMode = privacyView) => {
      const res = await api.getTeams(view);
      setTeams(res.teams);
      setUnmatched(res.unmatched);
    },
    [privacyView],
  );

  const refreshAll = useCallback(async () => {
    if (!currentUser) return;
    setLoadingWorkspace(true);
    try {
      setLoadError(null);
      const promises = [
        api.getStudents(),
        api.getImports(),
        api.getRegulations(),
        api.getRules(),
        api.getTeams(privacyView),
        currentUser.role === 'admin' ? api.getSettings() : Promise.resolve(null),
      ] as const;
      const [stu, imp, reg, ru, t, s] = await Promise.all(promises);
      setStudents(stu.students);
      setImportedFiles(imp.importedFiles);
      setDemoCount(stu.demoCount);
      setRegulations(reg.regulations);
      setRules(ru.rules);
      setTeams(t.teams);
      setUnmatched(t.unmatched);
      if (s) setSettings(s);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Veriler yüklenemedi.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, [currentUser, privacyView]);

  useEffect(() => {
    if (currentUser) {
      void refreshAll();
    }
  }, [currentUser, refreshAll]);

  const handleAuthenticated = (user: PublicStaffUser) => {
    setCurrentUser(user);
    setActiveTab('overview');
    const skipIntro =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1';
    if (!skipIntro) {
      setShowIntro(true);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setCurrentUser(null);
    setShowIntro(false);
    setSettings(null);
    setActiveTab('overview');
    const status = await api.authStatus().catch(() => null);
    if (status) setAuthStatus(status);
  };

  const navigate = (tab: NavTab) => {
    if (tab === 'admin' && !isAdmin) return;
    setActiveTab(tab);
    if (tab !== 'approved') setSelectedApprovedTeamId(null);
    setMobileMenuOpen(false);
  };

  const openApprovedTeam = (teamId: string) => {
    setSelectedApprovedTeamId(teamId);
    setActiveTab('approved');
    setMobileMenuOpen(false);
  };

  const handleChangePrivacyView = async (view: PrivacyViewMode) => {
    setPrivacyView(view);
    await refreshTeams(view);
  };

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const approvedTeams = teams.filter((t) => t.status === 'approved');

  const quickActions: QuickActionItem[] = [
    ...visibleNavItems.map((item) => ({
      id: `nav_${item.id}`,
      label: item.label,
      group: 'Sayfalar',
      onSelect: () => navigate(item.id),
    })),
    {
      id: 'toggle_theme',
      label: darkMode ? 'Açık Temaya Geç' : 'Koyu Temaya Geç',
      group: 'Görünüm',
      onSelect: () => setDarkMode((d) => !d),
    },
    ...(isAdmin
      ? [
          {
            id: 'open_settings',
            label: 'Bağlantı Ayarları (Strata / Güncelleme)',
            group: 'Yönetici',
            onSelect: () => setSettingsOpen(true),
          },
        ]
      : []),
  ];

  // Initial auth loading state
  if (!authStatus) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
      </div>
    );
  }

  // Unauthenticated gate (Login or First-Run Admin Setup)
  if (!currentUser) {
    return (
      <AuthGateView
        authStatus={authStatus}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  // Brisk Neon Outline Logo Intro Reveal right after login
  if (showIntro) {
    return (
      <TungaLogoIntro
        displayName={currentUser.display_name}
        onFinish={() => setShowIntro(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 tunga-ambient-bg">
      <div className="flex min-h-screen">
        {/* Desktop Collapsible Sidebar (Toggle by clicking logo; hover shows collapse icon) */}
        <aside
          className={`hidden shrink-0 flex-col border-r border-slate-200/90 bg-white/95 backdrop-blur transition-[width] duration-200 ease-out lg:sticky lg:top-0 lg:flex lg:h-screen dark:border-slate-800/90 dark:bg-slate-900/95 ${
            sidebarCollapsed ? 'w-[76px]' : 'w-64'
          }`}
        >
          <div className="flex h-16 items-center border-b border-slate-200/80 px-3.5 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
              aria-label={sidebarCollapsed ? 'Kenar menüsünü genişlet' : 'Kenar menüsünü daralt'}
              aria-expanded={!sidebarCollapsed}
              className="group relative flex w-full items-center gap-2.5 rounded-xl p-1 text-left transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/70"
            >
              <div className="relative h-9 w-9 shrink-0">
                <img
                  src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
                  alt="Tunga AI logosu"
                  className="h-9 w-9 rounded-full object-cover ring-1 ring-teal-400/40 transition-opacity duration-150 group-hover:opacity-25"
                />
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-slate-900/80 text-teal-300 opacity-0 transition-opacity duration-150 group-hover:opacity-100 dark:bg-slate-950/85">
                  {sidebarCollapsed ? (
                    <PanelLeftOpen className="h-4 w-4" />
                  ) : (
                    <PanelLeftClose className="h-4 w-4" />
                  )}
                </span>
              </div>
              {!sidebarCollapsed && (
                <span className="truncate text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Tunga AI
                </span>
              )}
            </button>
          </div>

          <nav className="flex-1 space-y-1 p-2.5" aria-label="Ana menü">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={sidebarCollapsed ? item.label : undefined}
                  onClick={() => navigate(item.id)}
                  className={`flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-all whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : 'gap-2.5'
                  } ${
                    active
                      ? 'bg-teal-50/90 text-teal-800 tunga-glow-active dark:bg-teal-950/55 dark:text-teal-200'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && (
                    <span className="flex flex-1 items-center justify-between gap-2 truncate">
                      <span className="truncate">{item.label}</span>
                      {item.id === 'approved' && approvedTeams.length > 0 && (
                        <span className="font-mono text-[11px] tabular-nums opacity-75">
                          {approvedTeams.length}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Footer: Logout */}
          <div className="border-t border-slate-200/80 p-2.5 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => void handleLogout()}
              title={sidebarCollapsed ? 'Çıkış yap' : undefined}
              className={`flex w-full items-center rounded-xl px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-300 ${
                sidebarCollapsed ? 'justify-center' : 'gap-2.5'
              }`}
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Çıkış Yap</span>}
            </button>
          </div>
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/45"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl dark:bg-slate-900">
              <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/src/assets/images/tunga_logo_clean_1798802149452.jpg"
                    alt="Tunga AI logosu"
                    className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-teal-400/40"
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
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${
                        active
                          ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-200'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="border-t border-slate-200 p-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  <LogOut className="h-4 w-4" />
                  Çıkış Yap
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200/90 bg-white/90 px-4 backdrop-blur sm:px-6 dark:border-slate-800/90 dark:bg-slate-900/90">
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
                Merhaba, <strong className="font-semibold">{currentUser.display_name}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setQuickSearchOpen(true)}
                aria-label="Hızlı geçiş"
                className="hidden items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-500 transition-colors hover:border-teal-400 hover:text-slate-800 sm:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Hızlı Geçiş</span>
                <kbd className="font-mono text-[10px] opacity-70">⌘K</kbd>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Bağlantı Ayarları</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? 'Açık temaya geç' : 'Koyu temaya geç'}
                className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 shrink-0"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:py-8">
            {loadError && (
              <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                {loadError}
              </div>
            )}

            {loadingWorkspace && students.length === 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                  />
                ))}
              </div>
            ) : activeTab === 'overview' ? (
              <OverviewView
                userName={currentUser.display_name}
                students={students}
                teams={teams}
                unmatched={unmatched}
                onNavigate={navigate}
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
            ) : activeTab === 'teams' ? (
              <TeamsView
                privacyView={privacyView}
                onChangePrivacyView={handleChangePrivacyView}
                teams={teams}
                unmatched={unmatched}
                onRefresh={(v) => refreshTeams(v)}
                onGoToMatching={() => navigate('matching')}
                onOpenApprovedTeam={openApprovedTeam}
              />
            ) : activeTab === 'approved' ? (
              <ApprovedTeamsView
                teams={teams}
                privacyView={privacyView}
                selectedTeamId={selectedApprovedTeamId}
                onSelectTeamId={setSelectedApprovedTeamId}
                onRefresh={(v) => refreshTeams(v)}
                onGoToTeams={() => navigate('teams')}
              />
            ) : activeTab === 'assistant' ? (
              <AssistantView
                userName={currentUser.display_name}
                privacyView={privacyView}
                teamCount={teams.length}
                studentCount={students.length}
                onTeamsUpdated={() => refreshTeams(privacyView)}
              />
            ) : isAdmin ? (
              <AdminPanelView
                settings={settings}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            ) : null}
          </main>
        </div>
      </div>

      {isAdmin && (
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          onUpdated={refreshAll}
        />
      )}

      <QuickSwitcherModal
        open={quickSearchOpen}
        onClose={() => setQuickSearchOpen(false)}
        actions={quickActions}
        approvedTeams={approvedTeams}
        onOpenApprovedTeam={openApprovedTeam}
      />
    </div>
  );
}
