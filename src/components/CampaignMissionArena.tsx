import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  Lock,
  Scale,
  Shield,
  Star,
  Swords,
} from 'lucide-react';
import { MAP_DEFINITIONS, OBJECTIVE_COORDS } from '../shared/catalog.ts';
import type {
  CampaignMission,
  CliExecutionEffects,
  CliLogEntry,
  MissionSessionSnapshot,
  NetworkServicePort,
  ObjectiveTarget,
  PlayerProfile,
  SignalPulse,
  SyslogEvent,
} from '../shared/types.ts';
import { soundFx } from '../utils/soundFx.ts';
import { CoachDebriefPanel } from './CoachDebriefPanel.tsx';
import { IsometricArena } from './IsometricArena.tsx';
import { TacticalTerminal } from './TacticalTerminal.tsx';

interface CampaignMissionArenaProps {
  profile: PlayerProfile;
  sessionToken: string | null;
  mission: CampaignMission;
  onProfileUpdated: (profile: PlayerProfile) => void;
  onExit: () => void;
}

interface MissionCompletionSummary {
  stars: 1 | 2 | 3;
  creditsEarned: number;
  patchesEarned: number;
  xpEarned: number;
  firstClear: boolean;
  elapsedSec: number;
  mistakesCount: number;
  totalHintsUsed: number;
  helpUsedCount: number;
  hintPenaltyPct: number;
  helpPenaltyPct: number;
  creditPenaltyPct: number;
  availabilityScore: number;
  quizCorrect: number;
  quizTotal: number;
  quizResults: Array<{ questionId: string; correct: boolean; explanation: string }>;
  mistakesLog: string[];
}

function formatWaitMmSs(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const CampaignMissionArena: React.FC<CampaignMissionArenaProps> = ({
  profile,
  sessionToken,
  mission,
  onProfileUpdated,
  onExit,
}) => {
  const [session, setSession] = useState<MissionSessionSnapshot | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [initialLogLines, setInitialLogLines] = useState<string[]>([]);
  const [logs, setLogs] = useState<CliLogEntry[]>([]);
  const [quickFill, setQuickFill] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [clockDriftMs, setClockDriftMs] = useState(0);
  const [signals, setSignals] = useState<SignalPulse[]>([]);
  const [stepFeedback, setStepFeedback] = useState<{ kind: 'warn' | 'ok'; text: string } | null>(null);
  const [revealedHint, setRevealedHint] = useState<{ stepId: string; tier: 1 | 2 | 3; text: string } | null>(null);
  const [hintError, setHintError] = useState<string | null>(null);
  const [hintBusy, setHintBusy] = useState(false);

  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [result, setResult] = useState<MissionCompletionSummary | null>(null);
  const [completionError, setCompletionError] = useState<string | null>(null);

  const mapDef = MAP_DEFINITIONS[mission.mapId];
  const [objectives, setObjectives] = useState<Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget>>({
    A: { id: 'A', ...OBJECTIVE_COORDS.A, label: mapDef.sectorLabels.pointA, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    B: { id: 'B', ...OBJECTIVE_COORDS.B, label: mapDef.sectorLabels.pointB, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    C: { id: 'C', ...OBJECTIVE_COORDS.C, label: mapDef.sectorLabels.pointC, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    CORE: { id: 'CORE', ...OBJECTIVE_COORDS.CORE, label: mapDef.sectorLabels.core, hp: 520, maxHp: 520, captured: false, shieldUntil: 0 },
  });

  // Start server-authoritative session on mount
  useEffect(() => {
    let active = true;
    setStartError(null);
    setResult(null);
    setSession(null);
    setQuizAnswers({});
    setRevealedHint(null);
    setHintError(null);
    setStepFeedback(null);

    fetch('/api/missions/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: JSON.stringify({ playerId: profile.id, missionId: mission.id }),
    })
      .then(async (r) => {
        const data = (await r.json()) as {
          session?: MissionSessionSnapshot;
          initialPorts?: NetworkServicePort[];
          initialLogs?: SyslogEvent[];
          serverTime?: number;
          error?: string;
        };
        if (!active) return;
        if (!r.ok || !data.session) {
          setStartError(data.error ?? 'Impossible d’initialiser la session de mission.');
          return;
        }
        if (typeof data.serverTime === 'number') {
          setClockDriftMs(data.serverTime - Date.now());
        }
        setNowMs(Date.now());
        setElapsedSec(0);
        setSession(data.session);
        const formattedLogs = (data.initialLogs ?? []).map(
          (l) => `[${l.level}] ${l.sector} · src=${l.sourceIp} pid=${l.pid} · ${l.message}`,
        );
        setInitialLogLines(formattedLogs);

        const bootEntries: CliLogEntry[] = [
          {
            id: `boot_${Date.now()}`,
            timestamp: Date.now(),
            kind: 'alert',
            text: `Session autorisée · ${mission.title} (${mission.storyArc}).`,
          },
          {
            id: `hint_nav_${Date.now()}`,
            timestamp: Date.now(),
            kind: 'stdout',
            text:
              mission.role === 'DEFENSE'
                ? 'Conseil SOC : commencez par inspecter les journaux (tail /var/log/auth.log, ps aux, ss -tulnp) avant de bloquer ou tuer un processus.'
                : 'Conseil Red Team : commencez par cartographier la cible autorisée (nmap -sV <IP ou /16>) avant d’interagir avec un service.',
          },
        ];
        setLogs(bootEntries);
      })
      .catch(() => {
        if (active) setStartError('Serveur inaccessible pour démarrer la mission.');
      });

    return () => {
      active = false;
    };
  }, [mission.id, mission.role, mission.storyArc, mission.title, profile.id, sessionToken]);

  useEffect(() => {
    if (result || !session) return;
    const t = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(t);
  }, [result, session]);

  useEffect(() => {
    if (signals.length === 0) return;
    const t = window.setTimeout(() => {
      setSignals((prev) => prev.filter((s) => Date.now() - s.createdAt < 900));
    }, 950);
    return () => window.clearTimeout(t);
  }, [signals]);

  const completedIds = session?.completedStepIds ?? [];
  const stepIdx = Math.min(session?.currentStepIndex ?? 0, mission.steps.length - 1);
  const currentStep = mission.steps[stepIdx];
  const allStepsCompleted = Boolean(session && completedIds.length >= mission.steps.length);

  const handleRevealHint = async (tier: 1 | 2 | 3) => {
    if (!session || hintBusy || !currentStep) return;
    setHintBusy(true);
    setHintError(null);
    try {
      const res = await fetch('/api/missions/hint', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          playerId: profile.id,
          sessionId: session.sessionId,
          tier,
        }),
      });
      const data = (await res.json()) as {
        hintText?: string;
        tier?: 1 | 2 | 3;
        session?: MissionSessionSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setHintError(data.error ?? 'Indice verrouillé pour le moment.');
        return;
      }
      if (data.hintText && data.session) {
        setSession(data.session);
        setRevealedHint({
          stepId: currentStep.id,
          tier: data.tier ?? tier,
          text: data.hintText,
        });
      }
    } finally {
      setHintBusy(false);
    }
  };

  const handleExecuteCommand = async (rawCommand: string) => {
    if (!session) return;
    const prevAvail = session.availabilityScore;
    const prevMistakes = session.mistakesCount;

    const res = await fetch('/api/missions/command', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: JSON.stringify({
        playerId: profile.id,
        sessionId: session.sessionId,
        command: rawCommand,
      }),
    });
    const data = (await res.json()) as {
      entries?: CliLogEntry[];
      effects?: CliExecutionEffects;
      stepCompleted?: boolean;
      feedback?: string;
      session?: MissionSessionSnapshot;
      profile?: PlayerProfile;
      error?: string;
    };

    if (!res.ok || !data.session) {
      setLogs((prev) => [
        ...prev,
        { id: `err_${Date.now()}`, timestamp: Date.now(), kind: 'stderr', text: data.error ?? 'Erreur commande.' },
      ]);
      return;
    }

    setSession(data.session);
    if (data.profile) onProfileUpdated(data.profile);

    if (data.effects?.clearTerminal) {
      setLogs([]);
    } else if (data.entries) {
      setLogs((prev) => [...prev, ...(data.entries ?? [])].slice(-55));
    }

    const availDropped = data.session.availabilityScore < prevAvail;
    const mistakeAdded = data.session.mistakesCount > prevMistakes;

    if (data.stepCompleted) {
      soundFx.playDeploy(mission.role);
      setStepFeedback({ kind: 'ok', text: data.feedback ?? 'Étape validée !' });
      setRevealedHint(null);
    } else if (availDropped || mistakeAdded || data.feedback) {
      soundFx.playAlert();
      if (data.feedback) {
        setStepFeedback({ kind: 'warn', text: data.feedback });
      }
    }

    const targetSec = data.effects?.directSectorDamage?.sector ?? data.effects?.restoreSector ?? 'CORE';
    const targetCoord = OBJECTIVE_COORDS[targetSec];
    setSignals((prev) => [
      ...prev,
      {
        id: `msig_${Date.now()}_${Math.random()}`,
        fromGx: mission.role === 'ATTACK' ? mapDef.entries[0].gx : 6,
        fromGy: mission.role === 'ATTACK' ? mapDef.entries[0].gy : 6,
        toGx: targetCoord.gx,
        toGy: targetCoord.gy,
        kind: mission.role === 'ATTACK' ? 'attack_strike' : 'defense_beam',
        createdAt: Date.now(),
      },
    ]);

    if (data.effects?.directSectorDamage) {
      const dmg = data.effects.directSectorDamage.damage;
      const sec = data.effects.directSectorDamage.sector;
      setObjectives((prev) => ({
        ...prev,
        [sec]: {
          ...prev[sec],
          hp: Math.max(40, prev[sec].hp - dmg),
        },
      }));
    }
  };

  const handleCompleteWithQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || submittingQuiz) return;
    const orderedAnswers = mission.quizQuestions.map((_, i) => quizAnswers[i] ?? -1);
    if (orderedAnswers.some((a) => a < 0)) {
      setCompletionError('Répondez aux 2 questions de transfert pour clôturer l’intervention.');
      return;
    }

    setSubmittingQuiz(true);
    setCompletionError(null);
    try {
      const res = await fetch('/api/missions/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          playerId: profile.id,
          sessionId: session.sessionId,
          quizAnswers: orderedAnswers,
        }),
      });
      const data = (await res.json()) as MissionCompletionSummary & {
        profile?: PlayerProfile;
        error?: string;
      };
      if (!res.ok || !data.profile) {
        setCompletionError(data.error ?? 'Validation finale refusée.');
        return;
      }
      onProfileUpdated(data.profile);
      soundFx.playVictory();
      setResult(data);
    } catch {
      setCompletionError('Erreur réseau lors de la validation.');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  if (startError) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 space-y-4">
        <div className="bg-slate-900 border border-rose-500/40 rounded-2xl p-6 space-y-4">
          <h1 className="text-lg font-bold text-rose-300">Impossible de démarrer ce chapitre</h1>
          <p className="text-sm text-slate-300">{startError}</p>
          <button
            type="button"
            onClick={onExit}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 text-slate-100 text-xs font-semibold hover:bg-slate-700"
          >
            Retour au Hub des Missions
          </button>
        </div>
      </div>
    );
  }

  const secScore = session?.securityScore ?? 100;
  const availScore = session?.availabilityScore ?? 100;

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4 pb-24 lg:pb-6 flex flex-col gap-3 min-h-[calc(100dvh-56px)]">
      {/* Header Bar with DIC Triad Gauges */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onExit}
            className="min-h-[38px] px-3 rounded-lg bg-slate-800 text-xs text-slate-200 hover:bg-slate-700 flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Abandonner
          </button>
          <div>
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`font-semibold flex items-center gap-1 ${
                  mission.role === 'ATTACK' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {mission.role === 'ATTACK' ? (
                  <Swords className="w-3.5 h-3.5" />
                ) : (
                  <Shield className="w-3.5 h-3.5" />
                )}
                Ch.{mission.chapter} · {mission.role === 'ATTACK' ? 'Red Team' : 'Blue Team SOC'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="font-mono text-slate-400">Périmètre {mission.targetIp}</span>
            </div>
            <h1 className="text-sm sm:text-base font-bold text-slate-100">{mission.title}</h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
          <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-emerald-300">
            Sécurité {secScore}%
          </span>
          <span
            className={`px-2.5 py-1 rounded-lg bg-slate-950 border flex items-center gap-1 ${
              availScore >= 80
                ? 'border-sky-500/40 text-sky-300'
                : availScore >= 50
                  ? 'border-amber-500/40 text-amber-300'
                  : 'border-rose-500/50 text-rose-300'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Dispo {availScore}%
          </span>
          <span className="text-slate-300">
            Étapes {completedIds.length}/{mission.steps.length}
          </span>
          <span className="text-amber-300 font-bold flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            {elapsedSec}s (Par {mission.parTimeSec}s)
          </span>
        </div>
      </div>

      {/* Main Split View: Map + Checklist + Legal Box | Interactive CLI / Quiz / Debrief */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 flex flex-col gap-3">
          <div className="h-52 sm:h-60 relative">
            <IsometricArena
              mapId={mission.mapId}
              matrixTheme={mission.matrixTheme}
              playerSide={mission.role}
              phase="ASSAULT"
              selectedCardId={null}
              selectedEntryId="N"
              objectives={objectives}
              defenses={[]}
              attacks={[]}
              signals={signals}
              onSelectSlot={() => {}}
              onSelectEntry={() => {}}
            />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 flex-1">
            <p className="text-xs text-slate-200 leading-relaxed">{mission.briefing}</p>

            {/* Real-World Legal & Ethical Callout */}
            <div className="p-2.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
              <Scale className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong className="font-semibold">En vrai :</strong> {mission.legalNote}
              </span>
            </div>

            {/* 3-Tier Step Checklist */}
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">
                  Enquête & actions attendues
                </span>
                {session && (
                  <span className="font-mono text-[11px] text-slate-400">
                    Erreurs {session.mistakesCount} · Indices {session.totalHintsUsed}
                    {session.helpUsedCount > 0 ? ` · Aide ${session.helpUsedCount}` : ''}
                  </span>
                )}
              </div>

              {mission.steps.map((step, idx) => {
                const done = completedIds.includes(step.id);
                const active = !done && !allStepsCompleted && idx === stepIdx;
                const usedForStep = session?.hintsUsedByStep?.[step.id] ?? 0;

                return (
                  <div
                    key={step.id}
                    className={`p-3 rounded-xl border text-xs space-y-2 ${
                      done
                        ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                        : active
                          ? 'bg-slate-950 border-sky-400/60 text-slate-100'
                          : 'bg-slate-950/50 border-slate-800 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        {done && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                        {idx + 1}. {step.title}
                      </span>
                      <span className="font-mono text-[11px] text-sky-400">{step.mitreId}</span>
                    </div>
                    {(active || done) && (
                      <p className="text-slate-300 leading-snug">{step.description}</p>
                    )}

                    {active && (() => {
                      const stepUnitMin = session?.hintStepMinutes ?? 10;
                      const stepElapsedMs = session
                        ? Math.max(0, nowMs + clockDriftMs - session.currentStepStartedAt)
                        : 0;
                      return (
                        <div className="space-y-2 pt-1">
                          <div className="text-[11px] text-slate-400">
                            Indices temporisés ({stepUnitMin} / {stepUnitMin * 2} / {stepUnitMin * 3} min) · Chaque indice réduit le butin (-12% cr & corr).
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {([1, 2, 3] as const).map((tier) => {
                              const alreadyRevealed = usedForStep >= tier;
                              const requiredMs = tier * stepUnitMin * 60 * 1000;
                              const remainingSec = alreadyRevealed
                                ? 0
                                : Math.max(0, Math.ceil((requiredMs - stepElapsedMs) / 1000));
                              const unlocked = remainingSec === 0;
                              const label = tier === 1 ? 'Concept' : tier === 2 ? 'Piste' : 'Syntaxe';

                              return (
                                <button
                                  key={tier}
                                  type="button"
                                  disabled={hintBusy || !unlocked}
                                  onClick={() => handleRevealHint(tier)}
                                  title={
                                    unlocked
                                      ? `Révéler l’indice ${tier} (-12% crédits/correctifs)`
                                      : `Déblocage après ${tier * stepUnitMin} min sur cette étape`
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors tabular-nums ${
                                    alreadyRevealed
                                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                      : unlocked
                                        ? 'bg-slate-900 border-amber-400/60 text-amber-200 hover:bg-slate-800'
                                        : 'bg-slate-950 border-slate-800 text-slate-500 cursor-not-allowed'
                                  }`}
                                >
                                  {unlocked ? (
                                    <HelpCircle className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <Lock className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>
                                    Indice {tier} ({label})
                                  </span>
                                  {!unlocked && (
                                    <span className="font-mono text-[10px] text-slate-400">
                                      · {formatWaitMmSs(remainingSec)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {hintError && (
                            <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-500/40 text-[11px] text-rose-200">
                              {hintError}
                            </div>
                          )}

                          {revealedHint && revealedHint.stepId === step.id && (
                            <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-100 space-y-1.5">
                              <div className="text-[11px] font-semibold text-amber-300">
                                Indice niveau {revealedHint.tier}/3 (-12% butin par indice)
                              </div>
                              <p className="leading-snug">{revealedHint.text}</p>
                              {revealedHint.tier === 3 && (
                                <button
                                  type="button"
                                  onClick={() => setQuickFill(revealedHint.text)}
                                  className="px-2.5 py-1 rounded-md bg-slate-900 border border-amber-400/50 font-mono text-[11px] text-amber-300 hover:bg-slate-800"
                                >
                                  Copier dans le terminal
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 flex flex-col min-h-[420px]">
          {result ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 flex-1 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-emerald-400">
                      Bilan serveur · {result.elapsedSec}s · Dispo {result.availabilityScore}% · Quiz {result.quizCorrect}/{result.quizTotal}
                    </div>
                    <h2 className="text-xl font-bold text-slate-100 mt-0.5">
                      {mission.title}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3].map((s) => (
                      <Star
                        key={s}
                        className={`w-6 h-6 ${
                          result.stars >= s
                            ? 'text-amber-400 fill-amber-400'
                            : 'text-slate-700'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                      +{result.creditsEarned}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Crédits {result.creditPenaltyPct > 0 ? `(-${result.creditPenaltyPct}%)` : ''}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="font-mono text-lg font-bold text-sky-400 tabular-nums">
                      +{result.patchesEarned}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Correctifs {result.hintPenaltyPct > 0 ? `(-${result.hintPenaltyPct}%)` : ''}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                      +{result.xpEarned} XP
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {result.firstClear ? '+10 ELO' : 'Rejeu (anti-farm)'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="font-mono text-lg font-bold text-slate-100 tabular-nums">
                      {result.mistakesCount} err / {result.totalHintsUsed} ind / {result.helpUsedCount} aide
                    </div>
                    <div className="text-[11px] text-slate-400">Précision</div>
                  </div>
                </div>

                {/* Quiz Answers Review */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
                  <div className="font-semibold text-slate-200">
                    Correction du quiz de transfert ({result.quizCorrect}/{result.quizTotal})
                  </div>
                  {mission.quizQuestions.map((q, idx) => {
                    const qr = result.quizResults[idx];
                    return (
                      <div key={q.id} className="pt-1.5 border-t border-slate-800/70 space-y-0.5">
                        <div className={qr?.correct ? 'text-emerald-300 font-medium' : 'text-rose-300 font-medium'}>
                          {qr?.correct ? '✓ ' : '✗ '}
                          {q.question}
                        </div>
                        <p className="text-slate-400">{q.explanation}</p>
                      </div>
                    );
                  })}
                </div>

                <CoachDebriefPanel
                  modeLabel={`Campagne Ch.${mission.chapter} · ${mission.title}`}
                  role={mission.role}
                  won
                  durationSec={result.elapsedSec}
                  commandsExecuted={session?.commandsHistory ?? []}
                  mitreTags={mission.mitreFocus}
                  expectedScenarioSummary={`${mission.title} : ${mission.steps.map((s) => `${s.title} (${s.mitreId})`).join(' -> ')}`}
                  mistakesLog={result.mistakesLog}
                  hintsUsed={result.totalHintsUsed}
                  availabilityScore={result.availabilityScore}
                  autoLoad
                />
              </div>

              <button
                type="button"
                onClick={onExit}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400"
              >
                Retour au Hub des Missions
              </button>
            </div>
          ) : allStepsCompleted ? (
            <form
              onSubmit={handleCompleteWithQuiz}
              className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-6 space-y-5 flex-1 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div>
                  <div className="text-xs font-mono text-emerald-400">
                    Phase pratique terminée · Validation des acquis
                  </div>
                  <h2 className="text-lg font-bold text-slate-100 mt-0.5">
                    Quiz de transfert : pourquoi ça fonctionne ?
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Répondez juste aux {mission.quizQuestions.length} questions pour valider le chapitre et viser les 3 étoiles.
                  </p>
                </div>

                {completionError && (
                  <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
                    {completionError}
                  </div>
                )}

                <div className="space-y-4">
                  {mission.quizQuestions.map((q, qIdx) => (
                    <div
                      key={q.id}
                      className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5"
                    >
                      <div className="text-xs sm:text-sm font-semibold text-slate-100">
                        {qIdx + 1}. {q.question}
                      </div>
                      <div className="space-y-1.5">
                        {q.options.map((opt, optIdx) => {
                          const picked = quizAnswers[qIdx] === optIdx;
                          return (
                            <label
                              key={optIdx}
                              className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                picked
                                  ? 'bg-sky-500/15 border-sky-400 text-slate-100'
                                  : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                              }`}
                            >
                              <input
                                type="radio"
                                name={`quiz_${q.id}`}
                                checked={picked}
                                onChange={() =>
                                  setQuizAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))
                                }
                                className="mt-0.5 accent-emerald-500"
                              />
                              <span>{opt}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingQuiz}
                className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 disabled:opacity-60"
              >
                {submittingQuiz ? 'Calcul du score serveur...' : 'Valider le quiz et clôturer'}
              </button>
            </form>
          ) : (
            <div className="flex-1 flex flex-col gap-2 min-h-[420px]">
              {stepFeedback && (
                <div
                  className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 ${
                    stepFeedback.kind === 'ok'
                      ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                      : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                  }`}
                >
                  {stepFeedback.kind === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span>{stepFeedback.text}</span>
                </div>
              )}

              <TacticalTerminal
                role={mission.role}
                logs={logs}
                onExecute={handleExecuteCommand}
                contextTitle={mission.title}
                currentObjective={
                  currentStep
                    ? `${currentStep.title} — ${currentStep.description}`
                    : mission.briefing
                }
                recentLogsForCoach={initialLogLines}
                coachGroundTruth={{
                  expectedRuleSummary: currentStep
                    ? `${currentStep.title} (${currentStep.mitreId}) : ${currentStep.description}`
                    : undefined,
                  legitimateAssets:
                    mission.role === 'DEFENSE'
                      ? '10.10.0.5 (Supervision Prometheus), 8.8.8.8 (DNS public), PID 1 (systemd), PID 1021 (cron), PID 1402 (mysqld), Secteur A (Portail)'
                      : undefined,
                  mistakesLog: session?.mistakesLog,
                }}
                quickFillCommand={quickFill}
                onQuickFillApplied={() => setQuickFill(null)}
                hideCoachHint
                helpCostLabel="-8% cr"
                disabled={!session}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
