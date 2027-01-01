import React, { useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  HardFilterRules,
  ImportedFileRecord,
  RegulationDoc,
  TrackType,
} from '../types';
import { api } from '../utils/api';
import {
  makePreviewAnonId,
  maskTurkishNameClient,
  scrubPiiClient,
} from '../utils/clientPrivacy';

interface ImportRulesViewProps {
  demoCount: number;
  importedFiles: ImportedFileRecord[];
  rules: HardFilterRules;
  regulations: RegulationDoc[];
  onRefresh: () => Promise<void>;
}

const TARGET_FIELDS: Array<{ key: string; label: string; required?: boolean; hints: string[] }> = [
  { key: 'real_name', label: 'Ad Soyad (Kasa)', required: true, hints: ['ad', 'isim', 'öğrenci', 'name', 'ad soyad', 'ad-soyad'] },
  { key: 'email', label: 'E-posta (Kasa)', hints: ['mail', 'e-posta', 'eposta', 'email'] },
  { key: 'phone', label: 'Telefon (Kasa)', hints: ['tel', 'telefon', 'gsm', 'phone', 'numara'] },
  { key: 'institution_name', label: 'Kurum / Okul (Kasa)', hints: ['okul', 'kurum', 'bilsem', 'school', 'institution'] },
  { key: 'grade_band', label: 'Kademe (Ortaokul/Lise)', hints: ['kademe', 'sınıf', 'grade', 'düzey', 'seviye'] },
  { key: 'track', label: 'Kategori (Teknofest/BİLSEM/TÜBİTAK)', hints: ['kategori', 'yarışma', 'track', 'alan', 'program'] },
  { key: 'role_preferences', label: 'Rol Tercihleri', hints: ['rol', 'görev', 'role'] },
  { key: 'skills', label: 'Beceriler', hints: ['beceri', 'yetenek', 'skill', 'teknoloji', 'araç'] },
  { key: 'project_idea', label: 'Proje Fikri (Vektör)', hints: ['fikir', 'proje', 'idea', 'öneri'] },
  { key: 'problem_interest', label: 'Problem Odağı (Vektör)', hints: ['problem', 'sorun', 'tema', 'ilgi'] },
  { key: 'team_expectation', label: 'Takım Beklentisi (Vektör)', hints: ['beklenti', 'ekip', 'takım', 'expectation'] },
  { key: 'weekly_hours', label: 'Haftalık Saat', hints: ['saat', 'süre', 'zaman', 'hours'] },
];

export function ImportRulesView({
  demoCount,
  importedFiles,
  rules,
  regulations,
  onRefresh,
}: ImportRulesViewProps) {
  const csvInputRef = useRef<HTMLInputElement>(null);
  const regInputRef = useRef<HTMLInputElement>(null);

  // CSV/Excel state
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<Array<Record<string, string>>>([]);
  const [fileName, setFileName] = useState('');
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [confirmDeleteImportId, setConfirmDeleteImportId] = useState<string | null>(null);
  const [deletingImportId, setDeletingImportId] = useState<string | null>(null);
  const [csvFeedback, setCsvFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Rules state
  const [localRules, setLocalRules] = useState<HardFilterRules>(rules);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesFeedback, setRulesFeedback] = useState<string | null>(null);

  React.useEffect(() => {
    setLocalRules(rules);
  }, [rules]);

  // Regulations state
  const [regTitle, setRegTitle] = useState('');
  const [regTrack, setRegTrack] = useState<TrackType | 'Genel'>('Teknofest');
  const [regText, setRegText] = useState('');
  const [regBusy, setRegBusy] = useState(false);
  const [regFeedback, setRegFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [expandedRegId, setExpandedRegId] = useState<string | null>(null);

  const autoMapColumns = (headers: string[]) => {
    const mapping: Record<string, string> = {};
    const used = new Set<string>();
    for (const field of TARGET_FIELDS) {
      const hit = headers.find((h) => {
        if (used.has(h)) return false;
        const lower = h.toLocaleLowerCase('tr-TR');
        return field.hints.some((hint) => lower.includes(hint));
      });
      if (hit) {
        mapping[field.key] = hit;
        used.add(hit);
      }
    }
    setColumnMap(mapping);
  };

  const handleSpreadsheetFile = async (file: File) => {
    setCsvFeedback(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        if (!sheetName) throw new Error('Excel dosyasında sayfa bulunamadı.');
        const sheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
        if (json.length === 0) throw new Error('Excel sayfasında veri satırı yok.');
        const headers = Object.keys(json[0]);
        const normalizedRows = json.map((row) => {
          const r: Record<string, string> = {};
          for (const h of headers) r[h] = String(row[h] ?? '');
          return r;
        });
        setParsedHeaders(headers);
        setParsedRows(normalizedRows);
        setFileName(file.name);
        autoMapColumns(headers);
      } else {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        const firstLine = text.split(/\r?\n/)[0] || '';
        const semiCount = (firstLine.match(/;/g) || []).length;
        const commaCount = (firstLine.match(/,/g) || []).length;
        const delimiter = semiCount > commaCount ? ';' : ',';

        const result = Papa.parse<Record<string, string>>(text, {
          header: true,
          delimiter,
          skipEmptyLines: 'greedy',
        });
        if (!result.data || result.data.length === 0) {
          throw new Error('CSV dosyasında geçerli satır bulunamadı.');
        }
        const headers = (result.meta.fields || Object.keys(result.data[0])).map((h) => h.trim());
        setParsedHeaders(headers);
        setParsedRows(result.data);
        setFileName(file.name);
        autoMapColumns(headers);
      }
    } catch (err) {
      setCsvFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Dosya okunamadı.',
      });
    }
  };

  const mappedPreview = useMemo(() => {
    const rows = parsedRows.map((row, idx) => {
      const getVal = (key: string) => {
        const col = columnMap[key];
        return col ? String(row[col] ?? '').trim() : '';
      };
      const real_name = getVal('real_name');
      const institution_name = getVal('institution_name');
      const project_idea = getVal('project_idea');
      const problem_interest = getVal('problem_interest');
      const team_expectation = getVal('team_expectation');
      const scrub = scrubPiiClient(
        [project_idea, problem_interest, team_expectation].join(' '),
        { realName: real_name, institutionName: institution_name },
      );
      return {
        index: idx,
        real_name,
        email: getVal('email'),
        phone: getVal('phone'),
        institution_name,
        grade_band: getVal('grade_band') || 'Lise',
        track: getVal('track') || 'Teknofest',
        role_preferences: getVal('role_preferences') || 'Araştırma',
        skills: getVal('skills'),
        project_idea,
        problem_interest,
        team_expectation,
        weekly_hours: Number(getVal('weekly_hours')) || 6,
        masked_name: maskTurkishNameClient(real_name),
        anon_preview: makePreviewAnonId(`${real_name}_${idx}`),
        warnings: scrub.warnings,
      };
    });
    return rows.filter((r) => r.real_name.length > 0);
  }, [parsedRows, columnMap]);

  const totalPreviewWarnings = useMemo(
    () => mappedPreview.reduce((sum, r) => sum + r.warnings.length, 0),
    [mappedPreview],
  );

  const clearStagedFile = () => {
    setParsedRows([]);
    setParsedHeaders([]);
    setFileName('');
    setColumnMap({});
    if (csvInputRef.current) {
      csvInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!columnMap.real_name) {
      setCsvFeedback({ type: 'error', text: 'Lütfen en az “Ad Soyad” sütununu eşleştirin.' });
      return;
    }
    setImporting(true);
    setCsvFeedback(null);
    try {
      const res = await api.importStudents(mappedPreview, fileName);
      setCsvFeedback({
        type: 'ok',
        text: `${res.importedCount} öğrenci yerel kasaya eklendi (${res.totalPiiWarnings} otomatik PII temizliği yapıldı).`,
      });
      clearStagedFile();
      await onRefresh();
    } catch (err) {
      setCsvFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'İçe aktarım başarısız.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteImport = async (record: ImportedFileRecord) => {
    setDeletingImportId(record.id);
    setCsvFeedback(null);
    try {
      const res = await api.deleteImport(record.id);
      setConfirmDeleteImportId(null);
      setCsvFeedback({
        type: 'ok',
        text: `“${record.file_name}” dosyası ve bağlı ${res.removedStudents} öğrenci kaydı silindi.`,
      });
      await onRefresh();
    } catch (err) {
      setCsvFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Dosya kaydı silinemedi.',
      });
    } finally {
      setDeletingImportId(null);
    }
  };

  const handleClearDemo = async () => {
    try {
      await api.clearStudents(true);
      setConfirmClearDemo(false);
      setCsvFeedback({ type: 'ok', text: 'Örnek demo öğrenciler temizlendi. Artık gerçek CSV yükleyebilirsiniz.' });
      await onRefresh();
    } catch (err) {
      setCsvFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Temizleme başarısız.',
      });
    }
  };

  const handleSaveRules = async () => {
    setSavingRules(true);
    setRulesFeedback(null);
    try {
      await api.saveRules(localRules);
      setRulesFeedback('Kurallar kaydedildi.');
      await onRefresh();
    } catch (err) {
      setRulesFeedback(err instanceof Error ? err.message : 'Kurallar kaydedilemedi.');
    } finally {
      setSavingRules(false);
    }
  };

  const handleAddRegulationText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regText.trim()) {
      setRegFeedback({ type: 'error', text: 'Yönetmelik metni boş olamaz.' });
      return;
    }
    setRegBusy(true);
    setRegFeedback(null);
    try {
      const res = await api.addRegulationText(regTitle || 'Yönetmelik Notu', regTrack, regText);
      setRegTitle('');
      setRegText('');
      setRegFeedback({
        type: 'ok',
        text: `“${res.regulation.title}” eklendi (${res.regulation.chunks.length} parça oluşturuldu).`,
      });
      await onRefresh();
    } catch (err) {
      setRegFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Eklenemedi.' });
    } finally {
      setRegBusy(false);
    }
  };

  const handleAddRegulationFile = async (file: File) => {
    setRegBusy(true);
    setRegFeedback(null);
    try {
      const res = await api.addRegulationFile(file, regTitle || file.name, regTrack);
      setRegTitle('');
      setRegFeedback({
        type: 'ok',
        text: `“${res.regulation.title}” indekslendi (${res.regulation.chunks.length} parça).`,
      });
      await onRefresh();
    } catch (err) {
      setRegFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Dosya okunamadı.' });
    } finally {
      setRegBusy(false);
    }
  };

  const handleDeleteReg = async (id: string) => {
    try {
      await api.deleteRegulation(id);
      await onRefresh();
    } catch (err) {
      setRegFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Silinemedi.' });
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Veri İçe Aktar & Yönetmelik Kuralları
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Apple Numbers CSV / Excel yükleyin, sert eşleştirme kurallarını ve RAG yönetmelik parçalarını yönetin.
          </p>
        </div>

        {demoCount > 0 && (
          <div className="flex items-center gap-2">
            {confirmClearDemo ? (
              <>
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  {demoCount} demo kayıt silinsin mi?
                </span>
                <button
                  type="button"
                  onClick={handleClearDemo}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                >
                  Evet, Temizle
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearDemo(false)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Vazgeç
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearDemo(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Demo Öğrencilerini Temizle ({demoCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Apple Numbers CSV / Excel Upload */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Apple Numbers CSV ve Excel İçe Aktar
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          UTF-8 Türkçe karakterler, noktalı virgül (;) veya virgül (,) ayırıcısı ve çok satırlı tırnaklı hücreler otomatik tanınır.
        </p>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) void handleSpreadsheetFile(f);
          }}
          className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center dark:border-slate-700 dark:bg-slate-950/50"
        >
          <Upload className="h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">
            .csv, .xlsx veya .xls dosyasını buraya sürükleyin
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Dosya yalnızca yerel tarayıcınızda ayrıştırılır ve doğrudan Mac'teki store.json'a yazılır.
          </p>
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Dosya Seç
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleSpreadsheetFile(f);
              e.target.value = '';
            }}
          />
        </div>

        {csvFeedback && (
          <div
            className={`mt-4 flex items-start gap-2 rounded-lg border p-3 text-xs ${
              csvFeedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
            }`}
          >
            {csvFeedback.type === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{csvFeedback.text}</span>
          </div>
        )}

        {parsedHeaders.length > 0 && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Sütun Eşleştirme · {fileName} ({parsedRows.length} satır)
                </p>
                <button
                  type="button"
                  onClick={clearStagedFile}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Dosyayı Kaldır
                </button>
              </div>
              <span className="text-xs text-teal-700 dark:text-teal-400">
                Canlı önizlemede {mappedPreview.length} geçerli kayıt · {totalPreviewWarnings} PII uyarısı temizlenecek
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {TARGET_FIELDS.map((field) => (
                <div key={field.key}>
                  <label
                    htmlFor={`map-${field.key}`}
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {field.label} {field.required && '*'}
                  </label>
                  <select
                    id={`map-${field.key}`}
                    value={columnMap[field.key] || ''}
                    onChange={(e) =>
                      setColumnMap((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">— Seçilmedi —</option>
                    {parsedHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <th className="px-3 py-2">Maskeli Önizleme</th>
                    <th className="px-3 py-2">CAND Önizleme</th>
                    <th className="px-3 py-2">Kademe · Kategori</th>
                    <th className="px-3 py-2">Roller</th>
                    <th className="px-3 py-2">PII Durumu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {mappedPreview.slice(0, 6).map((r) => (
                    <tr key={r.index}>
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                        {r.masked_name}
                      </td>
                      <td className="px-3 py-2 font-mono text-teal-700 dark:text-teal-400">
                        {r.anon_preview}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {r.grade_band} · {r.track}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {r.role_preferences}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {r.warnings.length > 0 ? (
                          <span className="text-amber-700 dark:text-amber-400">
                            {r.warnings.length} veri gizlenecek
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">Temiz</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={clearStagedFile}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importing || mappedPreview.length === 0}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
              >
                {importing
                  ? 'İçe aktarılıyor...'
                  : `${mappedPreview.length} Öğrenciyi Yerel Kasaya Aktar`}
              </button>
            </div>
          </div>
        )}

        {importedFiles.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              İçe Aktarılan Dosyalar ({importedFiles.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Bir dosyayı sildiğinizde, o dosyadan eklenen öğrenci kayıtları da yerel kasadan kaldırılır.
            </p>
            <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {importedFiles.map((file) => {
                const confirming = confirmDeleteImportId === file.id;
                const busy = deletingImportId === file.id;
                const dateLabel = (() => {
                  try {
                    return new Date(file.imported_at).toLocaleString('tr-TR', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                  } catch {
                    return file.imported_at;
                  }
                })();
                return (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {file.file_name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">{file.count}</span> öğrenci
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {dateLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteImport(file)}
                            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                          >
                            {busy ? 'Siliniyor...' : 'Evet, Dosyayı ve Kayıtları Sil'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteImportId(null)}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                          >
                            Vazgeç
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteImportId(file.id)}
                          aria-label={`${file.file_name} dosyasını ve öğrenci kayıtlarını sil`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Sil
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Hard Filter Rules */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sert Eşleştirme Kuralları
            </h2>
          </div>

          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="rule-min" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Min Takım
                </label>
                <input
                  id="rule-min"
                  type="number"
                  min={2}
                  max={6}
                  value={localRules.min_team_size}
                  onChange={(e) =>
                    setLocalRules({ ...localRules, min_team_size: Number(e.target.value) || 2 })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="rule-max" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Max Takım
                </label>
                <input
                  id="rule-max"
                  type="number"
                  min={2}
                  max={8}
                  value={localRules.max_team_size}
                  onChange={(e) =>
                    setLocalRules({ ...localRules, max_team_size: Number(e.target.value) || 4 })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="rule-batch" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Parti Boyutu
                </label>
                <input
                  id="rule-batch"
                  type="number"
                  min={6}
                  max={25}
                  value={localRules.batch_size}
                  onChange={(e) =>
                    setLocalRules({ ...localRules, batch_size: Number(e.target.value) || 18 })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              {[
                { key: 'same_grade_band', label: 'Aynı kademe şartı (Ortaokul / Lise ayrı havuzlar)' },
                { key: 'match_track', label: 'Aynı kategori şartı (Teknofest / BİLSEM / TÜBİTAK)' },
                { key: 'same_institution', label: 'Yalnızca aynı kurum öğrencilerini eşleştir' },
                { key: 'require_complementary_roles', label: 'Tamamlayıcı rol dağılımını zorla' },
                { key: 'advisor_required', label: 'Danışman öğretmen kuralını prompta ekle' },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-100 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(localRules[opt.key as keyof HardFilterRules])}
                    onChange={(e) =>
                      setLocalRules({ ...localRules, [opt.key]: e.target.checked })
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            {rulesFeedback && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {rulesFeedback}
              </p>
            )}

            <button
              type="button"
              onClick={handleSaveRules}
              disabled={savingRules}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
            >
              {savingRules ? 'Kaydediliyor...' : 'Kuralları Kaydet'}
            </button>
          </div>
        </section>

        {/* RAG Regulation Manager */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Yönetmelik RAG Kaynakları (500–800 karakter parçalar)
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Eşleştirme sırasında tüm yönetmelik değil, yalnızca TF-IDF kosinüs motorunun seçtiği en ilgili 3–4 parça gönderilir.
          </p>

          <form onSubmit={handleAddRegulationText} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={regTitle}
                onChange={(e) => setRegTitle(e.target.value)}
                placeholder="Belge başlığı (ör. Teknofest 2027 Şartname)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={regTrack}
                onChange={(e) => setRegTrack(e.target.value as TrackType | 'Genel')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Teknofest">Teknofest</option>
                <option value="BİLSEM">BİLSEM</option>
                <option value="TÜBİTAK">TÜBİTAK</option>
                <option value="Genel">Genel</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={regText}
              onChange={(e) => setRegText(e.target.value)}
              placeholder="Yönetmelik metnini yapıştırın veya aşağıdan PDF / DOCX / TXT dosyası yükleyin..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => regInputRef.current?.click()}
                disabled={regBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" />
                PDF / DOCX / TXT Yükle
              </button>
              <input
                ref={regInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAddRegulationFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="submit"
                disabled={regBusy}
                className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-50"
              >
                {regBusy ? 'İndeksleniyor...' : 'Metni Parçala & Ekle'}
              </button>
            </div>
          </form>

          {regFeedback && (
            <p
              className={`mt-3 text-xs ${
                regFeedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {regFeedback.text}
            </p>
          )}

          <div className="mt-5 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {regulations.map((reg) => {
              const expanded = expandedRegId === reg.id;
              return (
                <div key={reg.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {reg.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {reg.track}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{reg.chunks.length}</span> parça
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{reg.char_count}</span> karakter
                        {reg.is_template && ' · Şablon (değiştirilebilir)'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpandedRegId(expanded ? null : reg.id)}
                        aria-label={`${reg.title} parçalarını ${expanded ? 'gizle' : 'göster'}`}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteReg(reg.id)}
                        aria-label={`${reg.title} belgesini sil`}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="mt-2.5 space-y-2">
                      {reg.chunks.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300"
                        >
                          <p className="mb-1 font-mono text-[11px] text-slate-400">
                            Parça #{c.index + 1} · {c.text.length} krk
                          </p>
                          {c.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
