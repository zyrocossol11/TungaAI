import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Search, X } from 'lucide-react';
import type { TeamViewRecord } from '../types';

export interface QuickActionItem {
  id: string;
  label: string;
  group: string;
  onSelect: () => void;
}

interface QuickSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  actions: QuickActionItem[];
  approvedTeams: TeamViewRecord[];
  onOpenApprovedTeam: (teamId: string) => void;
}

export function QuickSwitcherModal({
  open,
  onClose,
  actions,
  approvedTeams,
  onOpenApprovedTeam,
}: QuickSwitcherModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    const teamItems: QuickActionItem[] = approvedTeams.map((t) => ({
      id: `team_${t.id}`,
      label: `${t.team_name} (%${t.shared_vision_score})`,
      group: 'Onaylanan Takımlar',
      onSelect: () => onOpenApprovedTeam(t.id),
    }));
    const all = [...actions, ...teamItems];
    if (!q) return all;
    return all.filter(
      (i) =>
        i.label.toLocaleLowerCase('tr-TR').includes(q) ||
        i.group.toLocaleLowerCase('tr-TR').includes(q),
    );
  }, [actions, approvedTeams, onOpenApprovedTeam, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 px-4 pt-20 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Hızlı geçiş"
      onClick={onClose}
    >
      <div
        className="animate-tunga-popup w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl tunga-glow-soft dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Sayfa veya onaylanan takım ara..."
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Aramayı kapat"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              Sonuç bulunamadı.
            </li>
          ) : (
            items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-teal-50/80 dark:hover:bg-teal-950/40"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.group === 'Onaylanan Takımlar' && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {item.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.group}</p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
