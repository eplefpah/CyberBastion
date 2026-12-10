import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle, Send, Trash2 } from 'lucide-react';
import { BASE_CONFIG_CLI_COMMANDS } from '../shared/baseAudit.ts';
import type { CliLogEntry } from '../shared/types.ts';

interface BaseConfigTerminalProps {
  logs: CliLogEntry[];
  busy?: boolean;
  selectedSlotId: string;
  prefillCommand?: string | null;
  onPrefillConsumed?: () => void;
  onExecute: (command: string) => Promise<void> | void;
  onClear: () => void;
}

const QUICK_COMMANDS = ['show config', 'show audit', 'show flows', 'help'];

export const BaseConfigTerminal: React.FC<BaseConfigTerminalProps> = ({
  logs,
  busy = false,
  selectedSlotId,
  prefillCommand = null,
  onPrefillConsumed,
  onExecute,
  onClear,
}) => {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  useEffect(() => {
    if (prefillCommand !== null && prefillCommand !== undefined) {
      setInput(prefillCommand);
      onPrefillConsumed?.();
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 30);
    }
  }, [prefillCommand, onPrefillConsumed]);

  const submitCommand = async (raw: string) => {
    const clean = raw.trim();
    if (!clean || busy) return;
    setHistory((prev) => [clean, ...prev].slice(0, 30));
    setHistoryIdx(-1);
    setInput('');
    await onExecute(clean);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInput(history[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx] ?? '');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const lower = input.trim().toLowerCase();
      if (!lower) {
        setInput(`show config ${selectedSlotId}`);
        return;
      }
      const match = BASE_CONFIG_CLI_COMMANDS.find((c) =>
        c.prefix.startsWith(lower),
      );
      if (match) {
        setInput(`${match.prefix} `);
      } else if (input.endsWith('on ')) {
        setInput(`${input}${selectedSlotId}`);
      }
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-xl bg-[#050A12] border border-slate-800 overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950">
        <div className="text-xs text-slate-300 font-mono truncate tabular-nums">
          Switch actif : {selectedSlotId.toUpperCase()} · Tab pour compléter
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void submitCommand('help')}
            disabled={busy}
            className="min-h-[30px] px-2 rounded-md text-[11px] font-medium text-sky-300 hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Aide
          </button>
          <button
            type="button"
            onClick={onClear}
            title="Effacer le terminal"
            className="min-h-[30px] px-2 rounded-md text-[11px] text-slate-400 hover:text-slate-200 hover:bg-slate-800 flex items-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 min-h-[240px] max-h-[310px] overflow-y-auto p-3 space-y-2 font-mono text-[11px] leading-relaxed"
      >
        {logs.map((entry) => (
          <div
            key={entry.id}
            className={`whitespace-pre-wrap break-words ${
              entry.kind === 'command'
                ? 'text-sky-300 font-semibold'
                : entry.kind === 'stderr'
                  ? 'text-rose-300'
                  : entry.kind === 'alert'
                    ? 'text-amber-300'
                    : entry.kind === 'coach' || entry.kind === 'success'
                      ? 'text-emerald-300'
                      : 'text-slate-300'
            }`}
          >
            {entry.text}
          </div>
        ))}
      </div>

      <div className="px-2.5 py-1.5 border-t border-slate-800/80 bg-slate-950/80 flex flex-wrap gap-1.5">
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={busy}
            onClick={() =>
              void submitCommand(
                cmd === 'show config' ? `show config ${selectedSlotId}` : cmd,
              )
            }
            className="min-h-[28px] px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-300 hover:border-sky-500/50 hover:text-sky-200 whitespace-nowrap"
          >
            {cmd === 'show config' ? `show config ${selectedSlotId}` : cmd}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitCommand(input);
        }}
        className="p-2 border-t border-slate-800 bg-slate-950 flex items-center gap-2"
      >
        <span className="font-mono text-xs text-emerald-400 shrink-0 pl-1" aria-hidden="true">
          $
        </span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={busy}
          placeholder={`fw deny 3306,445 on ${selectedSlotId}`}
          aria-label="Commande de configuration réseau"
          className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none py-1.5"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          Appliquer
        </button>
      </form>
    </div>
  );
};
