import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, HelpCircle, Sparkles, Terminal } from 'lucide-react';
import { CLI_COMMAND_CATALOG } from '../shared/catalog.ts';
import type { CliLogEntry, CoachHintResponse, SideRole } from '../shared/types.ts';

interface TacticalTerminalProps {
  role: SideRole;
  logs: CliLogEntry[];
  onExecute: (command: string) => Promise<void> | void;
  contextTitle: string;
  currentObjective: string;
  recentLogsForCoach?: string[];
  coachGroundTruth?: {
    expectedRuleSummary?: string;
    legitimateAssets?: string;
    mistakesLog?: string[];
  };
  disabled?: boolean;
  compact?: boolean;
  quickFillCommand?: string | null;
  onQuickFillApplied?: () => void;
  hideCoachHint?: boolean;
  helpCostLabel?: string;
}

export const TacticalTerminal: React.FC<TacticalTerminalProps> = ({
  role,
  logs,
  onExecute,
  contextTitle,
  currentObjective,
  recentLogsForCoach = [],
  coachGroundTruth,
  disabled = false,
  compact = false,
  quickFillCommand = null,
  onQuickFillApplied,
  hideCoachHint = false,
  helpCostLabel,
}) => {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachHint, setCoachHint] = useState<CoachHintResponse | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // FIFO serial execution queue so rapid command submissions NEVER freeze or mangle input
  const queueRef = useRef<string[]>([]);
  const drainingRef = useRef(false);
  const onExecuteRef = useRef(onExecute);
  onExecuteRef.current = onExecute;

  const drainQueue = async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const nextCmd = queueRef.current.shift();
        if (nextCmd) {
          await onExecuteRef.current(nextCmd);
        }
      }
    } finally {
      drainingRef.current = false;
    }
  };

  const allowedSpecs = useMemo(
    () => CLI_COMMAND_CATALOG.filter((c) => c.role === 'BOTH' || c.role === role),
    [role],
  );

  const actionableSpecs = useMemo(
    () => allowedSpecs.filter((c) => c.cmd !== 'help' && c.cmd !== 'clear'),
    [allowedSpecs],
  );

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, coachHint, coachError]);

  useEffect(() => {
    if (quickFillCommand) {
      setInput(quickFillCommand);
      inputRef.current?.focus();
      onQuickFillApplied?.();
    }
  }, [quickFillCommand, onQuickFillApplied]);

  const activeToken = input.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  const activeSpec = allowedSpecs.find((s) => s.cmd === activeToken);

  const autocompleteMatches = useMemo(() => {
    if (!input.trim() || input.includes(' ')) return [];
    return allowedSpecs.filter((s) => s.cmd.startsWith(activeToken) && s.cmd !== activeToken);
  }, [allowedSpecs, activeToken, input]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = input.trim();
    if (!clean || disabled) return;

    setCoachError(null);
    setHistory((prev) => [clean, ...prev.filter((h) => h !== clean)].slice(0, 25));
    setHistoryIdx(-1);
    setInput('');
    queueRef.current.push(clean);
    void drainQueue();
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      if (autocompleteMatches.length > 0) {
        setInput(`${autocompleteMatches[0].cmd} `);
      } else if (activeSpec && !input.includes(' ') && activeSpec.quickArgs.length > 0) {
        setInput(`${activeSpec.cmd} ${activeSpec.quickArgs[0]}`);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInput(history[nextIdx]);
      return;
    }

    if (e.key === 'ArrowDown') {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
        return;
      }
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      setInput(history[nextIdx]);
    }
  };

  const handleAskCoach = async () => {
    if (coachBusy) return;
    setCoachBusy(true);
    setCoachError(null);
    try {
      const res = await fetch('/api/coach/hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          contextTitle,
          objective: currentObjective,
          recentCommands: history.slice(0, 6).reverse(),
          recentLogs: recentLogsForCoach,
          expectedRuleSummary: coachGroundTruth?.expectedRuleSummary,
          legitimateAssets: coachGroundTruth?.legitimateAssets,
          mistakesLog: coachGroundTruth?.mistakesLog,
        }),
      });
      if (!res.ok) {
        setCoachError('Coach IA momentanément indisponible. Vérifiez les indices progressifs ci-dessus.');
        return;
      }
      const data = (await res.json()) as CoachHintResponse;
      setCoachHint(data);
    } catch {
      setCoachError('Impossible de joindre le Coach IA. Réessayez dans un instant.');
    } finally {
      setCoachBusy(false);
    }
  };

  const promptPrefix =
    role === 'ATTACK' ? 'operateur@kali-bastion:~$' : 'soc-admin@bastion-core:#';

  return (
    <div className="bg-[#050A12] border border-slate-800 rounded-2xl flex flex-col overflow-hidden h-full">
      {/* Terminal Header */}
      <div className="px-3.5 py-2 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal
            className={`w-4 h-4 shrink-0 ${
              role === 'ATTACK' ? 'text-rose-400' : 'text-emerald-400'
            }`}
          />
          <span className="font-mono text-xs font-semibold text-slate-200 truncate">
            {role === 'ATTACK' ? 'Console Red Team' : 'Console SOC Blue Team'}
          </span>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-[11px] text-slate-400 hidden sm:inline truncate">
            Tab auto-complétion
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!hideCoachHint && (
            <button
              type="button"
              disabled={disabled || coachBusy}
              onClick={handleAskCoach}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 border border-sky-500/40 text-[11px] font-medium text-sky-300 hover:border-sky-400 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {coachBusy ? 'Analyse...' : 'Indice Coach'}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              queueRef.current.push('help');
              void drainQueue();
            }}
            title={
              helpCostLabel
                ? `Afficher l'aide des commandes (${helpCostLabel} sur le butin de mission)`
                : "Afficher l'aide des commandes"
            }
            aria-label="Afficher l'aide des commandes"
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-300 hover:text-white flex items-center gap-1 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>help</span>
            {helpCostLabel && (
              <span className="text-amber-300 font-sans text-[10px]">({helpCostLabel})</span>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable Output */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className={`flex-1 min-h-0 overflow-y-auto p-3 space-y-2 font-mono text-xs leading-relaxed cursor-text ${
          compact ? 'max-h-44' : 'min-h-[180px]'
        }`}
      >
        {logs.length === 0 ? (
          <div className="text-slate-500">
            Session prête. Tapez <span className="text-slate-300">help</span> ou utilisez un jeton rapide ci-dessous.
          </div>
        ) : (
          logs.map((entry) => {
            if (entry.kind === 'command') {
              return (
                <div key={entry.id} className="text-slate-100 break-all">
                  <span
                    className={
                      role === 'ATTACK' ? 'text-rose-400 mr-2' : 'text-emerald-400 mr-2'
                    }
                  >
                    {promptPrefix}
                  </span>
                  <span>{entry.text}</span>
                </div>
              );
            }

            const colorClass =
              entry.kind === 'stderr'
                ? 'text-rose-400'
                : entry.kind === 'alert'
                  ? 'text-amber-300'
                  : entry.kind === 'success'
                    ? 'text-emerald-300'
                    : entry.kind === 'coach'
                      ? 'text-sky-300'
                      : 'text-slate-300';

            return (
              <pre
                key={entry.id}
                className={`whitespace-pre-wrap break-words font-mono text-xs ${colorClass}`}
              >
                {entry.text}
                {entry.mitreId ? `  [${entry.mitreId}]` : ''}
              </pre>
            );
          })
        )}

        {coachHint && (
          <div className="p-2.5 rounded-xl bg-sky-950/40 border border-sky-500/30 space-y-1.5 font-sans">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-sky-300">
              <span>
                {coachHint.fallback ? 'Aide SOC locale · ' : 'Coach IA · '}
                {coachHint.mitreConcept}
              </span>
              <button
                type="button"
                onClick={() => setCoachHint(null)}
                className="text-slate-400 hover:text-white"
              >
                Fermer
              </button>
            </div>
            <p className="text-xs text-slate-200 leading-relaxed">{coachHint.hint}</p>
            <button
              type="button"
              onClick={() => {
                setInput(coachHint.suggestedSyntax);
                inputRef.current?.focus();
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-[11px] text-emerald-300 hover:border-emerald-400 text-left"
            >
              Modèle : {coachHint.suggestedSyntax}
            </button>
          </div>
        )}

        {coachError && (
          <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 font-sans">
            {coachError}
          </div>
        )}
      </div>

      {/* Quick Tokens + Syntax Helper */}
      <div className="px-3 py-2 bg-slate-950/80 border-t border-slate-800/80 space-y-1.5 shrink-0">
        {activeSpec ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] text-sky-400 mr-1">
              {activeSpec.syntax}
            </span>
            {activeSpec.quickArgs.map((arg) => (
              <button
                key={arg}
                type="button"
                disabled={disabled}
                onClick={() => {
                  const base = input.trimEnd();
                  setInput(`${base} ${arg}`.trimStart());
                  inputRef.current?.focus();
                }}
                className="min-h-[30px] px-2 py-1 rounded-md bg-slate-900 border border-slate-700 font-mono text-[11px] text-slate-200 hover:border-sky-400 whitespace-nowrap"
              >
                {arg}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {actionableSpecs.map((spec) => (
              <button
                key={spec.cmd}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setInput(`${spec.cmd} `);
                  inputRef.current?.focus();
                }}
                title={spec.description}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px] text-slate-300 hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
              >
                {spec.cmd}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={handleSubmit}
        className="px-3 py-2 bg-slate-950 border-t border-slate-800 flex items-center gap-2 shrink-0"
      >
        <span
          className={`font-mono text-xs font-bold shrink-0 hidden sm:inline ${
            role === 'ATTACK' ? 'text-rose-400' : 'text-emerald-400'
          }`}
        >
          {promptPrefix}
        </span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          disabled={disabled}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            role === 'ATTACK'
              ? 'Ex: nmap -sV 10.10.0.0/16'
              : 'Ex: iptables -A INPUT -s 198.51.100.44 -j DROP'
          }
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="flex-1 min-w-0 min-h-[40px] bg-transparent font-mono text-xs sm:text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
        />
        <button
          type="submit"
          disabled={disabled || !input.trim()}
          aria-label="Exécuter la commande"
          className={`min-h-[40px] px-3.5 rounded-xl font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 ${
            role === 'ATTACK'
              ? 'bg-rose-500 text-white hover:bg-rose-400'
              : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
          }`}
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
          Exécuter
        </button>
      </form>
    </div>
  );
};
