import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileUp,
  MessageSquare,
  Sparkles,
  Users,
} from 'lucide-react';
import type { TeamViewRecord } from '../types';
import type { StudentWithMask, UnmatchedStudentView } from '../utils/api';

export type NavTab =
  | 'overview'
  | 'student'
  | 'import'
  | 'matching'
  | 'teams'
  | 'approved'
  | 'assistant'
  | 'admin';

interface OverviewViewProps {
  userName: string;
  students: StudentWithMask[];
  teams: TeamViewRecord[];
  unmatched: UnmatchedStudentView[];
  onNavigate: (tab: NavTab) => void;
}

export function OverviewView({
  userName,
  students,
  teams,
  unmatched,
  onNavigate,
}: OverviewViewProps) {
  const approvedCount = teams.filter((t) => t.status === 'approved').length;

  const kpis = [
    {
      label: 'Öğrenci',
      value: students.length,
      sub: 'Erişiminizdeki kayıtlar',
    },
    {
      label: 'Oluşturulan Takım',
      value: teams.length,
      sub: 'Uyum sırasına göre',
    },
    {
      label: 'Onaylanan Takım',
      value: approvedCount,
      sub: 'Yol haritasına hazır',
    },
    {
      label: 'Açıkta Kalan',
      value: teams.length > 0 ? unmatched.length : students.length,
      sub: teams.length > 0 ? 'Manuel eklenebilir' : 'Eşleştirme bekliyor',
    },
  ];

  return (
    <div className="animate-tunga-fade-up space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Merhaba, {userName}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Öğrencilerinizi kolayca takımlara ayırın, onayladığınız takımların yol haritasını tek tıkla hazırlayın.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <MessageSquare className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            AI Asistan
          </button>
          <button
            type="button"
            onClick={() => onNavigate('matching')}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4" />
            Eşleştirmeyi Başlat
          </button>
        </div>
      </div>

      {/* Simple KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl border border-slate-200 bg-white p-5 transition-colors hover:border-teal-300/70 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-teal-700/60"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {kpi.label}
            </p>
            <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {kpi.sub}
            </p>
          </div>
        ))}
      </div>

      {/* 3 Simple Steps */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 tunga-glow-soft dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          3 Kolay Adımda Proje Takımı
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-all hover:border-teal-400 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-teal-600"
          >
            <FileUp className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              1. Listeyi Yükleyin
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Excel veya CSV dosyanızı yükleyin ya da öğrencileri tek tek ekleyin.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('teams')}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-all hover:border-teal-400 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-teal-600"
          >
            <Users className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              2. Takımları İnceleyin
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              %100’den aşağı sıralanan takımları inceleyin, beğendiklerinizi onaylayın.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('approved')}
            className="flex flex-col items-start rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-all hover:border-teal-400 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-teal-600"
          >
            <CheckCircle2 className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              3. Yol Haritasını Alın
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Onaylanan takımlar için yarışmaya özel görev planı ve şablonu açın.
            </p>
          </button>
        </div>
      </section>

      {/* Quick Student Preview */}
      <section className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Son Öğrenci Kayıtları
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('student')}
            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
          >
            Tümünü gör
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-6 py-3">Öğrenci</th>
                <th className="px-4 py-3">Kademe · Alan</th>
                <th className="px-4 py-3">Roller</th>
                <th className="px-6 py-3 text-right">Haftalık</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {students.slice(0, 6).map((s) => (
                <tr
                  key={s.id}
                  className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-6 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {s.masked_name}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {s.filter_payload.grade_band} · {s.filter_payload.track}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {s.filter_payload.role_preferences.join(', ')}
                  </td>
                  <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {s.filter_payload.weekly_hours} sa
                  </td>
                </tr>
              ))}
              {students.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Erişiminizde henüz öğrenci kaydı yok.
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
