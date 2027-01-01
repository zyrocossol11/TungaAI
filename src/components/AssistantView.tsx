import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Loader2,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type { ChatMessage, EditProposal, PrivacyViewMode } from '../types';
import { api } from '../utils/api';

interface AssistantViewProps {
  userName: string;
  privacyView: PrivacyViewMode;
  teamCount: number;
  studentCount: number;
  onTeamsUpdated: () => Promise<void>;
}

const SUGGESTIONS = [
  'En yüksek uyumlu takımı özetle',
  'Bir takıma öğrenci eklemek için öneri hazırla',
  'Teknofest ön değerlendirme için 4 haftalık takvim öner',
  'Öğrenci grupları arasında rol dengesi nasıl kurulur?',
];

export function AssistantView({
  userName,
  privacyView,
  teamCount,
  studentCount,
  onTeamsUpdated,
}: AssistantViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Merhaba ${userName}! Ben Tunga AI Asistan. Normal bir sohbet asistanı olarak her şeyi sorabilirsiniz; ayrıca erişim izniniz olan ${studentCount} öğrenci ve ${teamCount} takımı inceleyip takım, rol veya yol haritası düzenleme önerileri hazırlayabilirim. Ham öğrenci kayıtları ise güvenlik gereği kilitlidir.`,
      created_at: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingProposal, setPendingProposal] = useState<{
    messageId: string;
    proposal: EditProposal;
  } | null>(null);
  const [reviseTarget, setReviseTarget] = useState<EditProposal | null>(null);
  const [applying, setApplying] = useState(false);
  const [undoState, setUndoState] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, pendingProposal]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);
    setError(null);

    try {
      const res = await api.assistantChat({
        message: text,
        history: nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
        revise_context: reviseTarget,
      });

      const assistantMsgId = `a_${Date.now()}`;
      const assistantMsg: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: res.reply,
        created_at: new Date().toISOString(),
        proposal: res.proposal,
        proposal_status: res.proposal ? 'pending' : undefined,
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setReviseTarget(null);
      if (res.proposal) {
        setPendingProposal({ messageId: assistantMsgId, proposal: res.proposal });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asistan yanıt veremedi.');
    } finally {
      setSending(false);
    }
  };

  const handleAcceptProposal = async () => {
    if (!pendingProposal) return;
    setApplying(true);
    setError(null);
    try {
      const res = await api.assistantApply(pendingProposal.proposal, privacyView);
      const summary = pendingProposal.proposal.summary;
      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === pendingProposal.messageId
            ? { ...m, proposal_status: 'accepted' as const }
            : m,
        ),
        {
          id: `sys_${Date.now()}`,
          role: 'assistant',
          content: `Değişiklik uygulandı: ${summary}`,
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

  const handleRejectProposal = () => {
    if (!pendingProposal) return;
    setMessages((prev) => [
      ...prev.map((m) =>
        m.id === pendingProposal.messageId
          ? { ...m, proposal_status: 'rejected' as const }
          : m,
      ),
      {
        id: `sys_${Date.now()}`,
        role: 'assistant',
        content: 'Öneri reddedildi; hiçbir değişiklik yapılmadı.',
        created_at: new Date().toISOString(),
      },
    ]);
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

  return (
    <div className="animate-tunga-fade-up flex h-[calc(100vh-8.5rem)] min-h-[540px] flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            AI Asistan
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            Yetkili dosya ve takımlarınız hakkında soru sorun veya onaylı düzenleme önerisi isteyin.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <Lock className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
          Ham öğrenci kayıtları salt okunur
        </span>
      </div>

      {/* Chat Surface */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Messages */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-slate-900 text-white tunga-glow-soft dark:bg-teal-600'
                    : 'bg-slate-100 text-slate-800 dark:bg-slate-800/80 dark:text-slate-100'
                }`}
              >
                {m.content}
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
              <div className="inline-flex items-center gap-2 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
                Düşünüyor...
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Starter suggestions when chat is fresh */}
        {messages.length === 1 && !sending && (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendMessage(s)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 transition-colors hover:border-teal-400 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-teal-600 dark:hover:bg-teal-950/40"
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
        {pendingProposal && (
          <div
            className="animate-tunga-popup tunga-popup-glow mx-4 mb-2 rounded-2xl border border-teal-300/80 bg-white/95 p-4 backdrop-blur dark:border-teal-600/60 dark:bg-slate-900/95"
            role="dialog"
            aria-label="Önerilen değişiklik onayı"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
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
                onClick={handleRejectProposal}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                Reddet
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={handleReviseProposal}
                className="inline-flex items-center gap-1 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 transition-colors hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200 dark:hover:bg-indigo-900/60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Revise
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={handleAcceptProposal}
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
          <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
            <span className="truncate">
              <MessageSquare className="mr-1 inline h-3.5 w-3.5" />
              Revizyon modu: {reviseTarget.summary}
            </span>
            <button
              type="button"
              onClick={() => setReviseTarget(null)}
              className="text-indigo-700 hover:underline dark:text-indigo-300"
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
          className="flex items-center gap-2.5 border-t border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Bir soru sorun veya takım/rol/yol haritası değişikliği isteyin..."
            className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
  );
}
