import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  EyeOff,
  Lock,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import type { PrivacyViewMode, TeamViewRecord } from '../types';
import { ALL_ROLES } from '../types';
import { api, type UnmatchedStudentView } from '../utils/api';

interface TeamsViewProps {
  privacyView: PrivacyViewMode;
  onChangePrivacyView: (v: PrivacyViewMode) => void;
  teams: TeamViewRecord[];
  unmatched: UnmatchedStudentView[];
  onRefresh: (view?: PrivacyViewMode) => Promise<void>;
  onGoToMatching: () => void;
  onOpenApprovedTeam: (teamId: string) => void;
}

export function TeamsView({
  privacyView,
  onChangePrivacyView,
  teams,
  unmatched,
  onRefresh,
  onGoToMatching,
  onOpenApprovedTeam,
}: TeamsViewProps) {
  const [assignState, setAssignState] = useState<
    Record<string, { studentId: string; role: string }>
  >({});
  const [busyTeamId, setBusyTeamId] = useState<string | null>(null);
  const [downloadingMode, setDownloadingMode] = useState<PrivacyViewMode | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const statusMeta = (status: TeamViewRecord['status']) => {
    if (status === 'approved') {
      return {
        label: 'Onaylandı',
        cls: 'text-emerald-700 dark:text-emerald-400',
      };
    }
    if (status === 'hold') {
      return {
        label: 'Beklemede',
        cls: 'text-amber-700 dark:text-amber-400',
      };
    }
    return {
      label: 'Öneri',
      cls: 'text-slate-600 dark:text-slate-400',
    };
  };

  return (
    <div className="animate-tunga-fade-up space-y-6">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Takımlar
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Takımlar en yüksek uyum puanından (%100 → %0) aşağı doğru sıralanır. Onaylanan takımlara özel yol haritası hazırlanır.
          </p>
        </div>

        {/* Export CSV Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={downloadingMode !== null}
            onClick={() => void handleDownloadCsv('anon')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            İndir (Anonim)
          </button>
          <button
            type="button"
            disabled={downloadingMode !== null}
            onClick={() => void handleDownloadCsv('masked')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            İndir (Maskeli)
          </button>
          <button
            type="button"
            disabled={downloadingMode !== null}
            onClick={() => void handleDownloadCsv('local')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-700 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            İndir (İsimli)
          </button>
        </div>
      </div>

      {/* Simple Privacy Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          {privacyView === 'local' ? (
            <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          ) : (
            <EyeOff className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          )}
          <span>
            {privacyView === 'local'
              ? 'Gerçek isimler yalnızca bu ekranda gösterilir; bulut yedeğine aktarılmaz.'
              : privacyView === 'masked'
                ? 'Maskeli güvenli görünüm (Ç*** U***).'
                : 'Tam anonim kod görünümü (CAND_xxxx).'}
          </span>
        </div>

        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
          role="tablist"
          aria-label="İsim görünüm modu"
        >
          {[
            { id: 'anon' as PrivacyViewMode, label: 'Anonim' },
            { id: 'masked' as PrivacyViewMode, label: 'Maskeli' },
            { id: 'local' as PrivacyViewMode, label: 'Gerçek İsimler' },
          ].map((tab) => {
            const active = privacyView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangePrivacyView(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {sortedTeams.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <Users className="h-8 w-8 text-slate-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Henüz oluşturulmuş takım yok
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Eşleştirme sayfasından işlemi başlattığınızda önerilen takımlar burada puan sırasıyla görünür.
          </p>
          <button
            type="button"
            onClick={onGoToMatching}
            className="mt-5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            Eşleştirme Sayfasına Git
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {sortedTeams.map((team) => {
            const sm = statusMeta(team.status);
            const sel = assignState[team.id] || { studentId: '', role: 'Araştırma' };
            const roleSet = Array.from(new Set(team.members.map((m) => m.assigned_role)));

            return (
              <article
                key={team.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-6 transition-all dark:bg-slate-900 ${
                  team.status === 'approved'
                    ? 'border-teal-300/80 tunga-glow-soft dark:border-teal-700/70'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {team.track} · {team.grade_band} ·{' '}
                        <span className={`font-medium ${sm.cls}`}>{sm.label}</span>
                      </p>
                      <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">
                        {team.team_name}
                      </h2>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                        %{team.shared_vision_score}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Uyum
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {team.rationale}
                  </p>

                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Roller:{' '}
                    </span>
                    {roleSet.join(' · ')}
                  </p>

                  <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                    {team.members.map((m) => (
                      <li
                        key={m.student_id}
                        className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {m.display_name}
                          </p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {m.assigned_role}
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{m.weekly_hours} sa/hf</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyTeamId === team.id}
                          onClick={() => handleRemoveMember(team.id, m.student_id)}
                          aria-label={`${m.display_name} üyesini takımdan çıkar`}
                          className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-950/40"
                        >
                          <UserMinus className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  {unmatched.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={sel.studentId}
                        onChange={(e) =>
                          setAssignState((prev) => ({
                            ...prev,
                            [team.id]: { ...sel, studentId: e.target.value },
                          }))
                        }
                        aria-label={`${team.team_name} takımına eklenecek öğrenci`}
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="">Öğrenci ekle...</option>
                        {unmatched.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.display_name} ({u.role_preferences.join('/')})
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
                        className="rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!sel.studentId || busyTeamId === team.id}
                        onClick={() => handleAddMember(team.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Ekle
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busyTeamId === team.id}
                      onClick={() => handleStatus(team.id, 'hold')}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                        team.status === 'hold'
                          ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Beklet
                    </button>

                    {team.status === 'approved' ? (
                      <button
                        type="button"
                        onClick={() => onOpenApprovedTeam(team.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary"
                      >
                        <span>Yol Haritasını Aç</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyTeamId === team.id}
                        onClick={() => handleStatus(team.id, 'approved')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Takımı Onayla
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Unmatched Pool */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Henüz Takıma Atanmamış Öğrenciler ({unmatched.length})
          </h2>
        </div>

        {unmatched.length === 0 ? (
          <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-400">
            Tüm öğrenciler bir takıma atanmış durumda.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-4">Ad</th>
                  <th className="px-3 py-2">Kademe · Alan</th>
                  <th className="px-3 py-2">Roller</th>
                  <th className="py-2 pl-3 text-right">Haftalık</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {unmatched.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {u.display_name}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {u.grade_band} · {u.track}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                      {u.role_preferences.join(', ')}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {u.weekly_hours} sa
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
