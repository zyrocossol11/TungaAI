import React, { useState } from 'react';
import { FileUp, UserPlus } from 'lucide-react';
import type { HardFilterRules, ImportedFileRecord, RegulationDoc } from '../types';
import type { StudentWithMask } from '../utils/api';
import { ImportRulesView } from './ImportRulesView';
import { StudentFormView } from './StudentFormView';

interface DataRulesViewProps {
  students: StudentWithMask[];
  demoCount: number;
  importedFiles: ImportedFileRecord[];
  rules: HardFilterRules;
  regulations: RegulationDoc[];
  onRefresh: () => Promise<void>;
}

export function DataRulesView({
  students,
  demoCount,
  importedFiles,
  rules,
  regulations,
  onRefresh,
}: DataRulesViewProps) {
  const [subTab, setSubTab] = useState<'import' | 'students'>('import');

  return (
    <div className="animate-tunga-fade-up space-y-5">
      <div
        className="inline-flex gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800/80"
        role="tablist"
      >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'import'}
            onClick={() => setSubTab('import')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-all ${
              subTab === 'import'
                ? 'bg-white text-slate-900 shadow-sm tunga-glow-active dark:bg-slate-900 dark:text-teal-200'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <FileUp className="h-3.5 w-3.5" />
            Dosya & Kurallar
          </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'students'}
          onClick={() => setSubTab('students')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-all ${
            subTab === 'students'
              ? 'bg-white text-slate-900 shadow-sm tunga-glow-active dark:bg-slate-900 dark:text-teal-200'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <UserPlus className="h-3.5 w-3.5" />
          Öğrenciler ({students.length})
        </button>
      </div>

      {subTab === 'import' ? (
        <ImportRulesView
          demoCount={demoCount}
          importedFiles={importedFiles}
          rules={rules}
          regulations={regulations}
          onRefresh={onRefresh}
        />
      ) : (
        <StudentFormView students={students} onRefresh={onRefresh} />
      )}
    </div>
  );
}
