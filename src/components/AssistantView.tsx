import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  History,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { ChatMessage, ChatSession, EditProposal, PrivacyViewMode, StaffRole } from '../types';
import { api } from '../utils/api';

interface AssistantViewProps {
  userName: string;
  userRole: StaffRole;
  privacyView: PrivacyViewMode;
  teamCount: number;
  studentCount: number;
  onTeamsUpdated: () => Promise<void>;
}

const STAFF_SUGGESTIONS = [
  'En yüksek uyumlu takımı özetle',
  'Ön değerlendirme raporunu formata uygun PDF olarak oluştur',
  'Bir takımın proje konusunu güncelleyip yol haritasını yeniden oluştur',
  'Teknofest ön değerlendirme için 4 haftalık takvim öner',
];

const STUDENT_SUGGESTIONS = [
  'Takımımın güncel yol haritasını ve görevlerimi özetle',
  'Takımımız için ön değerlendirme raporu taslağını PDF olarak oluştur',
  'Yarışma jürisinin en çok dikkat ettiği değerlendirme kriterleri neler?',
];

export function AssistantView({
  userName,
  userRole,
  privacyView,
  teamCount,
  studentCount,
  onTeamsUpdated,
}: AssistantViewProps) {
  const isStudent = userRole === 'student';
  const suggestions = isStudent ? STUDENT_SUGGESTIONS : STAFF_SUGGESTIONS;

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(true);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingProposal, setPendingProposal] = useState<{
    messageId: string;
    proposal: EditProposal;
  } | null>(null);
  const [reviseTarget, setReviseTarget] = useState<EditProposal | null>(null);
  const [applying, setApplying] = useState(false);
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [undoState, setUndoState] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const buildLocalWelcome = useCallback((): ChatMessage => {
    const scopeText = isStudent
      ? `kayıtlı olduğunuz ${teamCount} takımı inceleyebilir, projeniz ve rapor şablonlarınız hakkında rehberlik ve tek tıkla PDF çıktı alabilirsiniz.`
      : `erişim izniniz olan ${studentCount} öğrenci ve ${teamCount} takımı inceleyip proje, rol veya yol haritası düzenleme önerileri ile tek tıkla indirilebilir PDF raporlar hazırlayabilirim.`;
    return {
      id: 'welcome',
      role: 'assistant',
      content: `Merhaba ${userName}! Ben Tunga AI Asistan. Normal bir sohbet asistanı olarak her konuda destek olabilirim; ayrıca ${scopeText}`,
      created_at: new Date().toISOString(),
    };
  }, [isStudent, studentCount, teamCount, userName]);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await api.assistantGetSessions();
      if (res.sessions.length > 0) {
        setSessions(res.sessions);
        const latest = res.sessions[0];
        setActiveSessionId(latest.id);
        setMessages(latest.messages);
        const lastMsg = [...latest.messages].reverse().find((m) => m.proposal && m.proposal_status === 'pending');
        setPendingProposal(
          lastMsg?.proposal && !isStudent
            ? { messageId: lastMsg.id, proposal: lastMsg.proposal }
            : null,
        );
      } else {
        setSessions([]);
        setActiveSessionId(null);
        setMessages([buildLocalWelcome()]);
      }
    } catch {
      setMessages([buildLocalWelcome()]);
    } finally {
      setLoadingSessions(false);
    }
  }, [buildLocalWelcome, isStudent]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, pendingProposal]);

  const selectSession = (session: ChatSession) => {
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setReviseTarget(null);
    setError(null);
    const pending = [...session.messages]
      .reverse()
      .find((m) => m.proposal && m.proposal_status === 'pending');
    setPendingProposal(
      pending?.proposal && !isStudent
        ? { messageId: pending.id, proposal: pending.proposal }
        : null,
    );
  };

  const handleNewChat = async () => {
    setError(null);
    setReviseTarget(null);
    setPendingProposal(null);
    try {
      const res = await api.assistantCreateSession('Yeni Sohbet');
      setSessions((prev) => [res.session, ...prev]);
      setActiveSessionId(res.session.id);
      setMessages(res.session.messages);
      window.setTimeout(() => inputRef.current?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yeni sohbet başlatılamadı.');
    }
  };

  const handleDeleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    try {
      await api.assistantDeleteSession(sessionId);
      const remaining = sessions.filter((s) => s.id !== sessionId);
      setSessions(remaining);
      if (activeSessionId === sessionId) {
        if (remaining.length > 0) {
          selectSession(remaining[0]);
        } else {
          setActiveSessionId(null);
          setMessages([buildLocalWelcome()]);
          setPendingProposal(null);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sohbet silinemedi.');
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    const optimisticUserMsg: ChatMessage = {
      id: `u_tmp_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };

    const nextHistory = [...messages, optimisticUserMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);
    setError(null);

    try {
      const res = await api.assistantChat({
        session_id: activeSessionId || undefined,
        message: text,
        history: nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
        revise_context: reviseTarget,
      });

      setActiveSessionId(res.session.id);
      setMessages(res.session.messages);
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === res.session.id);
        const updated = exists
          ? prev.map((s) => (s.id === res.session.id ? res.session : s))
          : [res.session, ...prev];
        return [...updated].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      });
      setReviseTarget(null);

      if (res.proposal && !isStudent) {
        setPendingProposal({ messageId: res.assistantMessageId, proposal: res.proposal });
      } else {
        setPendingProposal(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asistan yanıt veremedi.');
    } finally {
      setSending(false);
    }
  };

  const handleAcceptProposal = async () => {
    if (!pendingProposal || isStudent) return;
    setApplying(true);
    setError(null);
    try {
      const res = await api.assistantApply(
        pendingProposal.proposal,
        privacyView,
        activeSessionId || undefined,
        pendingProposal.messageId,
      );
      const summary = pendingProposal.proposal.summary;
      const doneNote = res.roadmapRegenerated
        ? `Değişiklik uygulandı ve yol haritası yeni proje bilgilerine göre yeniden oluşturuldu: ${summary}`
        : `Değişiklik uygulandı: ${summary}`;
      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === pendingProposal.messageId
            ? { ...m, proposal_status: 'accepted' as const }
            : m,
        ),
        {
          id: `sys_${Date.now()}`,
          role: 'assistant',
          content: doneNote,
          created_at: new Date().toISOString(),
        },
      ]);
      setUndoState({ id: res.undoId, label: summary });
      setPendingProposal(null);
      await onTeamsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Değişiklik uygulanamadı.');
    } finally {
      setApplying(false);
    }
  };

  const handleRejectProposal = async () => {
    if (!pendingProposal) return;
    const note = 'Öneri reddedildi; hiçbir değişiklik yapılmadı.';
    setMessages((prev) => [
      ...prev.map((m) =>
        m.id === pendingProposal.messageId
          ? { ...m, proposal_status: 'rejected' as const }
          : m,
      ),
      {
        id: `sys_${Date.now()}`,
        role: 'assistant',
        content: note,
        created_at: new Date().toISOString(),
      },
    ]);
    if (activeSessionId) {
      void api
        .assistantUpdateProposalStatus({
          session_id: activeSessionId,
          message_id: pendingProposal.messageId,
          status: 'rejected',
          system_note: note,
        })
        .catch(() => {});
    }
    setPendingProposal(null);
  };

  const handleReviseProposal = () => {
    if (!pendingProposal) return;
    setReviseTarget(pendingProposal.proposal);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === pendingProposal.messageId
          ? { ...m, proposal_status: 'revised' as const }
          : m,
      ),
    );
    if (activeSessionId) {
      void api
        .assistantUpdateProposalStatus({
          session_id: activeSessionId,
          message_id: pendingProposal.messageId,
          status: 'revised',
        })
        .catch(() => {});
    }
    setInput(`Bu öneriyi şöyle revize et: `);
    setPendingProposal(null);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const handleUndo = async () => {
    if (!undoState) return;
    try {
      await api.assistantUndo(undoState.id, privacyView);
      setMessages((prev) => [
        ...prev,
        {
          id: `undo_${Date.now()}`,
          role: 'assistant',
          content: 'Son değişiklik geri alındı.',
          created_at: new Date().toISOString(),
        },
      ]);
      setUndoState(null);
      await onTeamsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Geri alınamadı.');
    }
  };

  const handleDownloadPdf = async (docId: string, fileName: string) => {
    setDownloadingDocId(docId);
    setError(null);
    try {
      await api.downloadGeneratedDocPdf(docId, fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF dosyası indirilemedi.');
    } finally {
      setDownloadingDocId(null);
    }
  };

  return (
    <div className="animate-tunga-fade-up flex h-[calc(100vh-8.5rem)] min-h-[540px] flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            AI Asistan
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            {isStudent
              ? 'Takımınız, proje başlığınız ve yarışma raporlarınız için rehberlik ve PDF çıktısı alın.'
              : 'Yetkili dosya ve takımlarınız hakkında soru sorun, proje düzenlemesi veya PDF rapor isteyin.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            Sohbet Geçmişi ({sessions.length})
          </button>

          <button
            type="button"
            onClick={() => void handleNewChat()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            Yeni Sohbet
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Per-Account Chat History Sidebar */}
        {historyOpen && (
          <aside className="hidden w-64 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-[#1E293B] dark:bg-[#131B2E] md:flex">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-[#1E293B]">
              <span className="text-xs font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-400">
                Sohbetlerim
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Lock className="h-3 w-3 text-teal-600 dark:text-teal-400" />
                Hesaba özel
              </span>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {loadingSessions ? (
                <div className="space-y-2 p-2">
                  <div className="h-9 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
                  <div className="h-9 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
                </div>
              ) : sessions.length === 0 ? (
                <p className="px-3 py-4 text-xs text-slate-500 dark:text-slate-400">
                  İlk mesajınızı gönderdiğinizde sohbet geçmişiniz burada hesaba özel kaydedilir.
                </p>
              ) : (
                sessions.map((s) => {
                  const active = s.id === activeSessionId;
                  return (
                    <div
                      key={s.id}
                      className={`group flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition-colors ${
                        active
                          ? 'bg-teal-50/90 font-medium text-teal-900 tunga-glow-active dark:bg-teal-950/60 dark:text-teal-200'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectSession(s)}
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <p className="truncate">{s.title}</p>
                        <p className="text-[10px] opacity-65">
                          {new Date(s.updated_at).toLocaleDateString('tr-TR')} · {s.messages.length} ileti
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteSession(e, s.id)}
                        aria-label={`${s.title} sohbetini sil`}
                        className="shrink-0 rounded-lg p-1 text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Chat Surface */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-[#1E293B] dark:bg-[#131B2E]">
          {/* Mobile session switcher */}
          {sessions.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-100 px-3 py-2 md:hidden dark:border-[#1E293B]">
              {sessions.slice(0, 8).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => selectSession(s)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs ${
                    s.id === activeSessionId
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 text-slate-600 dark:bg-[#0B0E14] dark:text-slate-300'
                  }`}
                >
                  {s.title.slice(0, 22)}
                </button>
              ))}
            </div>
          )}

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[84%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-slate-900 text-white tunga-glow-soft dark:bg-teal-700'
                      : 'bg-slate-100 text-slate-800 dark:bg-[#0B0E14]/90 dark:text-slate-100'
                  }`}
                >
                  {m.content.split(/(\*\*[^*\n]+\*\*)/g).map((part, idx) =>
                    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
                      <strong key={idx} className="font-semibold">
                        {part.slice(2, -2)}
                      </strong>
                    ) : (
                      <React.Fragment key={idx}>{part}</React.Fragment>
                    ),
                  )}

                  {/* 1-Click PDF File Card */}
                  {m.document_ref && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-white/95 px-3.5 py-2.5 text-slate-900 tunga-glow-gold dark:border-[#D4AF37]/40 dark:bg-[#131B2E] dark:text-slate-100">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileText className="h-5 w-5 shrink-0 text-amber-700 dark:text-[#D4AF37]" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{m.document_ref.title}</p>
                          <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {m.document_ref.file_name}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={downloadingDocId === m.document_ref.id}
                        onClick={() =>
                          void handleDownloadPdf(m.document_ref!.id, m.document_ref!.file_name)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-60 dark:bg-[#D4AF37] dark:text-[#0B0E14] dark:hover:bg-[#E2B714]"
                      >
                        {downloadingDocId === m.document_ref.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        PDF İndir
                      </button>
                    </div>
                  )}

                  {m.proposal && m.proposal_status && m.proposal_status !== 'pending' && (
                    <p className="mt-2 border-t border-slate-200/70 pt-1.5 text-[11px] opacity-80 dark:border-slate-700">
                      {m.proposal_status === 'accepted'
                        ? 'Öneri kabul edildi'
                        : m.proposal_status === 'rejected'
                          ? 'Öneri reddedildi'
                          : 'Revizyon istendi'}
                    </p>
                  )}
                </div>
              </div>
            ))}

            {sending && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600 dark:bg-[#0B0E14]/90 dark:text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
                  Düşünüyor...
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Starter suggestions when chat is fresh */}
          {messages.length <= 1 && !sending && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3 dark:border-[#1E293B]">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void sendMessage(s)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 transition-colors hover:border-teal-400 hover:bg-teal-50 dark:border-[#1E293B] dark:bg-[#0B0E14] dark:text-slate-300 dark:hover:border-teal-500/60 dark:hover:bg-teal-950/40"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Undo Toast above input */}
          {undoState && (
            <div className="animate-tunga-popup mx-4 mb-2 flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-900 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200">
              <span className="truncate">Değişiklik uygulandı: {undoState.label}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleUndo}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 font-medium text-white hover:bg-teal-800"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Geri Al
                </button>
                <button
                  type="button"
                  onClick={() => setUndoState(null)}
                  aria-label="Bildirimi kapat"
                  className="rounded p-0.5 text-teal-700 hover:bg-teal-100 dark:text-teal-300 dark:hover:bg-teal-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* COMPACT EDIT PROPOSAL POPUP JUST ABOVE INPUT BOX */}
          {pendingProposal && !isStudent && (
            <div
              className="animate-tunga-popup tunga-popup-glow mx-4 mb-2 rounded-2xl border border-teal-300/80 bg-white/95 p-4 backdrop-blur dark:border-teal-600/60 dark:bg-[#0B0E14]/95"
              role="dialog"
              aria-label="Önerilen değişiklik onayı"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-[#D4AF37]" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                      Önerilen Değişiklik · {pendingProposal.proposal.team_name}
                    </p>
                    <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                      {pendingProposal.proposal.summary}
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      <strong>{pendingProposal.proposal.field_label}:</strong>{' '}
                      <span className="line-through opacity-70">
                        {pendingProposal.proposal.before_value}
                      </span>{' '}
                      →{' '}
                      <span className="font-medium text-teal-700 dark:text-teal-300">
                        {pendingProposal.proposal.after_value}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void handleRejectProposal()}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-[#1E293B] dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  Reddet
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={handleReviseProposal}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-[#D4AF37]/50 dark:bg-[#D4AF37]/15 dark:text-[#E2B714] dark:hover:bg-[#D4AF37]/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Revise
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void handleAcceptProposal()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 disabled:opacity-60 tunga-glow-primary"
                >
                  {applying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Kabul Et
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="mx-4 mb-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}

          {reviseTarget && (
            <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-[#D4AF37]/40 dark:bg-[#D4AF37]/10 dark:text-[#E2B714]">
              <span className="truncate">
                <MessageSquare className="mr-1 inline h-3.5 w-3.5" />
                Revizyon modu: {reviseTarget.summary}
              </span>
              <button
                type="button"
                onClick={() => setReviseTarget(null)}
                className="hover:underline"
              >
                İptal
              </button>
            </div>
          )}

          {/* Input Box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex items-center gap-2.5 border-t border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#1E293B] dark:bg-[#0B0E14]/80"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isStudent
                  ? 'Takımınız, proje planınız veya PDF raporu hakkında bir soru yazın...'
                  : 'Bir soru sorun, proje düzenlemesi veya PDF rapor oluşturma isteyin...'
              }
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/15 dark:border-[#1E293B] dark:bg-[#131B2E] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              aria-label="Mesaj gönder"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition-all hover:bg-teal-700 disabled:opacity-50 tunga-glow-primary dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
