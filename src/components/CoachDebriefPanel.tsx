import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Sparkles, Terminal } from 'lucide-react';
import type { CoachDebriefResponse, SideRole } from '../shared/types.ts';

interface CoachDebriefPanelProps {
  modeLabel: string;
  role: SideRole;
  won: boolean;
  durationSec: number;
  commandsExecuted: string[];
  mitreTags: string[];
  expectedScenarioSummary?: string;
  mistakesLog?: string[];
  hintsUsed?: number;
  availabilityScore?: number;
  autoLoad?: boolean;
}

export const CoachDebriefPanel: React.FC<CoachDebriefPanelProps> = ({
  modeLabel,
  role,
  won,
  durationSec,
  commandsExecuted,
  mitreTags,
  expectedScenarioSummary,
  mistakesLog,
  hintsUsed,
  availabilityScore,
  autoLoad = false,
}) => {
  const [loading, setLoading] = useState(false);
  const [debrief, setDebrief] = useState<CoachDebriefResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runDebrief = async () => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 9500);

    try {
      const res = await fetch('/api/coach/debrief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          modeLabel,
          role,
          won,
          durationSec,
          commandsExecuted,
          mitreTags,
          expectedScenarioSummary,
          mistakesLog,
          hintsUsed,
          availabilityScore,
        }),
      });
      const data = (await res.json()) as CoachDebriefResponse & { error?: string };
      if (!res.ok || !data.summary) {
        setError(data.error ?? 'Débriefing temporairement indisponible.');
        return;
      }
      setDebrief(data);
    } catch {
      setError('Délai dépassé ou réseau instable. Cliquez sur Relancer.');
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoLoad && !debrief && !loading && !error) {
      void runDebrief();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad]);

  if (!debrief && !loading && !error) {
    return (
      <button
        type="button"
        onClick={runDebrief}
        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 border border-sky-500/40 text-xs font-semibold text-sky-300 hover:border-sky-400 flex items-center justify-center gap-2"
      >
        <Sparkles className="w-4 h-4" />
        Obtenir le débriefing pédagogique du Coach
      </button>
    );
  }

  return (
    <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 space-y-3 text-left">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4" />
          Débriefing Coach Cyber
          {debrief?.fallback && (
            <span className="text-[11px] font-normal text-slate-400">
              · Synthèse locale
            </span>
          )}
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={runDebrief}
          className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1 disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Relancer
        </button>
      </div>

      {loading && (
        <p className="text-xs text-slate-400">
          Analyse de vos commandes, erreurs et tactiques MITRE (délai max 8s)...
        </p>
      )}

      {error && !loading && (
        <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={runDebrief}
            className="px-2.5 py-1 rounded-md bg-slate-800 text-sky-300 hover:bg-slate-700 shrink-0"
          >
            Relancer
          </button>
        </div>
      )}

      {debrief && (
        <div className="space-y-3 text-xs">
          <p className="text-slate-200 leading-relaxed">{debrief.summary}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-lg bg-slate-900/90 border border-emerald-500/20 space-y-1">
              <div className="font-semibold text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Points forts
              </div>
              {debrief.strengths.map((s, i) => (
                <p key={i} className="text-slate-300 leading-snug">{s}</p>
              ))}
            </div>

            <div className="p-2.5 rounded-lg bg-slate-900/90 border border-amber-500/20 space-y-1">
              <div className="font-semibold text-amber-300 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                À travailler
              </div>
              {debrief.improvements.map((s, i) => (
                <p key={i} className="text-slate-300 leading-snug">{s}</p>
              ))}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
            <div className="text-[11px] text-slate-400 flex items-center gap-1">
              <Terminal className="w-3.5 h-3.5 text-sky-400" />
              Prochain réflexe à pratiquer
            </div>
            <div className="font-mono text-emerald-300 break-words">{debrief.nextDrill}</div>
            <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
              {debrief.mitreTakeaway}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
