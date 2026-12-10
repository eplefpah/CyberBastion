import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  Clock,
  Coins,
  Cpu,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Square,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  describeNodeConfigLines,
  evaluateBaseAudit,
  resolveNodeConfig,
} from '../shared/baseAudit.ts';
import {
  CYBER_CARDS,
  MAP_DEFINITIONS,
  OBJECTIVE_COORDS,
  getCardById,
  getCoreUpgradeCost,
  getMaxModulesForLevel,
} from '../shared/catalog.ts';
import type {
  CliLogEntry,
  MapId,
  MatrixTheme,
  ObjectiveTarget,
  PlacedDefense,
  PlayerProfile,
} from '../shared/types.ts';
import {
  BaseDefenseSimState,
  buildSyslogSnapshotForCoach,
  createBaseDefenseSimState,
  executeBaseSimCliCommand,
  stepBaseDefenseSim,
  summarizeBaseDefenseSim,
} from '../utils/baseDefenseSim.ts';
import { soundFx } from '../utils/soundFx.ts';
import { BaseConfigTerminal } from './BaseConfigTerminal.tsx';
import { CyberCardTile } from './CyberCardTile.tsx';
import { IsometricArena } from './IsometricArena.tsx';
import { TacticalTerminal } from './TacticalTerminal.tsx';

interface BaseBuilderViewProps {
  profile: PlayerProfile;
  sessionToken?: string | null;
  harvestCooldownMinutes?: number;
  clockOffsetMs?: number;
  onServerTimeSync?: (serverTime?: number) => void;
  onProfileUpdated: (profile: PlayerProfile) => void;
}

type BuilderMode = 'EDITING' | 'TESTING' | 'SUMMARY';
type SimPanelTab = 'attacks' | 'terminal';
type EditPanelTab = 'inspector' | 'terminal' | 'audit';

interface InlineFeedback {
  kind: 'success' | 'error' | 'info';
  text: string;
}

const ZONE_LABELS: Record<'perimeter' | 'A' | 'B' | 'C' | 'core', string> = {
  perimeter: 'Périmètre externe',
  A: 'Secteur A',
  B: 'Secteur B',
  C: 'Secteur C',
  core: 'Cœur Réseau',
};

export const BaseBuilderView: React.FC<BaseBuilderViewProps> = ({
  profile,
  sessionToken = null,
  harvestCooldownMinutes = 300,
  clockOffsetMs = 0,
  onServerTimeSync,
  onProfileUpdated,
}) => {
  const { baseLayout } = profile;
  const mapDef = MAP_DEFINITIONS[baseLayout.mapId];

  const [mode, setMode] = useState<BuilderMode>('EDITING');
  const [simTab, setSimTab] = useState<SimPanelTab>('attacks');
  const [editTab, setEditTab] = useState<EditPanelTab>('inspector');
  const [starterMemoDismissed, setStarterMemoDismissed] = useState(false);
  const [quickFillParry, setQuickFillParry] = useState<string | null>(null);
  const [configCliPrefill, setConfigCliPrefill] = useState<string | null>(null);
  const [configCliBusy, setConfigCliBusy] = useState(false);
  const [configCliLogs, setConfigCliLogs] = useState<CliLogEntry[]>(() => [
    {
      id: 'bcli_welcome',
      timestamp: Date.now(),
      kind: 'coach',
      text: 'Terminal de configuration Ma Base. Tapez "show config s1", "show audit", "fw deny 3306,445 on s1", "vlan isolate C,CORE on s9" ou "help".',
    },
  ]);
  const [selectedCardId, setSelectedCardId] = useState<string>('def_firewall');
  const [selectedSlotId, setSelectedSlotId] = useState<string>(() => {
    const firstEmpty = mapDef.slots.find(
      (s) => !baseLayout.buildings.some((b) => b.slotId === s.id),
    );
    return firstEmpty?.id ?? mapDef.slots[0]?.id ?? 's1';
  });
  const [headerFeedback, setHeaderFeedback] = useState<InlineFeedback | null>(null);
  const [slotFeedback, setSlotFeedback] = useState<InlineFeedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [simState, setSimState] = useState<BaseDefenseSimState | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Ensure selectedSlotId always exists on current map
  useEffect(() => {
    if (!mapDef.slots.some((s) => s.id === selectedSlotId)) {
      setSelectedSlotId(mapDef.slots[0]?.id ?? 's1');
    }
  }, [mapDef, selectedSlotId]);

  // Live defense test simulation loop
  useEffect(() => {
    if (mode !== 'TESTING') return;
    const tickMs = 120;
    const timer = setInterval(() => {
      setSimState((prev) => {
        if (!prev || prev.finished) return prev;
        const next = stepBaseDefenseSim(prev, tickMs, baseLayout.mapId);
        if (next.finished) {
          if (next.victory) {
            soundFx.playVictory();
          } else {
            soundFx.playAlert();
          }
          setMode('SUMMARY');
        }
        return next;
      });
    }, tickMs);
    return () => clearInterval(timer);
  }, [mode, baseLayout.mapId]);

  const maxBuildings = getMaxModulesForLevel(profile.level) + Math.max(0, baseLayout.coreLevel - 1);
  const isAtCapacity = baseLayout.buildings.length >= maxBuildings;
  const upgradeCost = getCoreUpgradeCost(baseLayout.coreLevel);
  const safeCooldownMin = Math.max(5, Math.min(360, harvestCooldownMinutes || 300));
  const cooldownMs = safeCooldownMin * 60 * 1000;
  const cooldownLabel = safeCooldownMin >= 60 ? `${Math.round(safeCooldownMin / 60)}h` : `${safeCooldownMin} min`;
  const effectiveNowMs = nowMs + clockOffsetMs;
  const anchorHarvestAt =
    baseLayout.lastHarvestAt > 0 ? baseLayout.lastHarvestAt : effectiveNowMs;
  const nextHarvestAt = anchorHarvestAt + cooldownMs;
  const harvestRemainingMs = Math.max(0, nextHarvestAt - effectiveNowMs);
  const canHarvest = baseLayout.lastHarvestAt > 0 && harvestRemainingMs === 0;

  const formatCountdown = (ms: number): string => {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  };

  const unlockedDefenses = useMemo(
    () =>
      CYBER_CARDS.filter(
        (c) =>
          c.role === 'DEFENSE' &&
          c.id !== 'def_backup' &&
          profile.unlockedCardIds.includes(c.id),
      ),
    [profile.unlockedCardIds],
  );

  const baseAudit = useMemo(() => evaluateBaseAudit(baseLayout), [baseLayout]);

  const telemetryHubs = baseLayout.buildings.filter((b) => b.cardId === 'def_telemetry_hub').length;
  const patchFactories = baseLayout.buildings.filter((b) => b.cardId === 'def_patch_factory').length;
  const telemetryPower = baseLayout.buildings
    .filter((b) => b.cardId === 'def_telemetry_hub')
    .reduce((sum, b) => sum + b.level, 0);
  const patchPower = baseLayout.buildings
    .filter((b) => b.cardId === 'def_patch_factory')
    .reduce((sum, b) => sum + b.level, 0);
  const rawCreditsPerHarvest = 18 + baseLayout.coreLevel * 8 + telemetryPower * 12;
  const rawPatchesPerHarvest = 10 + baseLayout.coreLevel * 4 + patchPower * 10;
  const expectedCreditsPerHarvest = Math.max(
    6,
    Math.round(rawCreditsPerHarvest * baseAudit.harvestMultiplier),
  );
  const expectedPatchesPerHarvest = Math.max(
    4,
    Math.round(rawPatchesPerHarvest * baseAudit.harvestMultiplier),
  );

  const coreMaxHp = 500 + (baseLayout.coreLevel - 1) * 120;
  const outerMaxHp = 340 + (baseLayout.coreLevel - 1) * 60;
  const staticObjectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> = {
    A: {
      id: 'A',
      ...OBJECTIVE_COORDS.A,
      label: mapDef.sectorLabels.pointA,
      hp: outerMaxHp,
      maxHp: outerMaxHp,
      captured: false,
      shieldUntil: 0,
    },
    B: {
      id: 'B',
      ...OBJECTIVE_COORDS.B,
      label: mapDef.sectorLabels.pointB,
      hp: outerMaxHp,
      maxHp: outerMaxHp,
      captured: false,
      shieldUntil: 0,
    },
    C: {
      id: 'C',
      ...OBJECTIVE_COORDS.C,
      label: mapDef.sectorLabels.pointC,
      hp: outerMaxHp,
      maxHp: outerMaxHp,
      captured: false,
      shieldUntil: 0,
    },
    CORE: {
      id: 'CORE',
      ...OBJECTIVE_COORDS.CORE,
      label: mapDef.sectorLabels.core,
      hp: coreMaxHp,
      maxHp: coreMaxHp,
      captured: false,
      shieldUntil: 0,
    },
  };

  const staticDefenses: PlacedDefense[] = baseLayout.buildings
    .map((b) => {
      const slot = mapDef.slots.find((s) => s.id === b.slotId);
      const card = getCardById(b.cardId);
      if (!slot || !card) return null;
      const hp = card.stats.hp + (b.level - 1) * 75;
      return {
        instanceId: `base_${b.slotId}`,
        cardId: b.cardId,
        slotId: b.slotId,
        ownerId: profile.id,
        gx: slot.gx,
        gy: slot.gy,
        hp,
        maxHp: hp,
        lastFireAt: 0,
        stunnedUntil: 0,
        levelBoost: b.level - 1,
      };
    })
    .filter((d): d is PlacedDefense => d !== null);

  const focusedBuilding = baseLayout.buildings.find((b) => b.slotId === selectedSlotId);
  const focusedSlotMeta = mapDef.slots.find((s) => s.id === selectedSlotId);
  const selectedCard = getCardById(selectedCardId);
  const focusedBuildingCard = focusedBuilding ? getCardById(focusedBuilding.cardId) : undefined;

  const canAffordCoreUpgrade =
    profile.credits >= upgradeCost.credits && baseLayout.patches >= upgradeCost.patches;

  const handleHarvest = async () => {
    if (busy || mode !== 'EDITING') return;
    setBusy(true);
    setHeaderFeedback(null);
    try {
      const res = await fetch(`/api/base/${encodeURIComponent(profile.id)}/harvest`, {
        method: 'POST',
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
      });
      const data = (await res.json()) as {
        profile?: PlayerProfile;
        creditsGain?: number;
        patchesGain?: number;
        availabilityScore?: number;
        harvestMultiplier?: number;
        penaltySummary?: string | null;
        serverTime?: number;
        error?: string;
      };
      if (!res.ok || !data.profile) throw new Error(data.error ?? 'Récolte impossible.');
      onServerTimeSync?.(data.serverTime);
      onProfileUpdated(data.profile);
      soundFx.playVictory();
      const multNote =
        data.penaltySummary
          ? ` (${data.penaltySummary})`
          : '';
      setHeaderFeedback({
        kind: data.penaltySummary ? 'info' : 'success',
        text: `Récolte effectuée : +${data.creditsGain} crédits et +${data.patchesGain} correctifs${multNote}.`,
      });
    } catch (err) {
      setHeaderFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur récolte.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBaseConfigCliExecute = async (command: string) => {
    const clean = command.trim();
    if (!clean || configCliBusy) return;
    if (clean.toLowerCase() === 'clear') {
      setConfigCliLogs([]);
      return;
    }
    setConfigCliBusy(true);
    try {
      const res = await fetch(`/api/base/${encodeURIComponent(profile.id)}/configure-cli`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ command: clean }),
      });
      const data = (await res.json()) as {
        profile?: PlayerProfile;
        entries?: CliLogEntry[];
        configChanged?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? 'Erreur commande CLI.');
      }
      if (data.profile && data.configChanged) {
        onProfileUpdated(data.profile);
        soundFx.playDeploy('DEFENSE');
      }
      if (data.entries && data.entries.length > 0) {
        setConfigCliLogs((prev) => [...prev, ...data.entries!].slice(-48));
      }
    } catch (err) {
      setConfigCliLogs((prev) =>
        [
          ...prev,
          {
            id: `bcli_err_${Date.now()}`,
            timestamp: Date.now(),
            kind: 'stderr' as const,
            text: err instanceof Error ? err.message : 'Erreur réseau.',
          },
        ].slice(-48),
      );
    } finally {
      setConfigCliBusy(false);
    }
  };

  const handleOpenTerminalWithCommand = (command: string) => {
    setMode('EDITING');
    setEditTab('terminal');
    setConfigCliPrefill(command);
  };

  const handleUpgradeCore = async () => {
    if (busy || mode !== 'EDITING') return;
    setBusy(true);
    setHeaderFeedback(null);
    try {
      const res = await fetch(`/api/base/${encodeURIComponent(profile.id)}/upgrade-core`, {
        method: 'POST',
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
      });
      const data = (await res.json()) as { profile?: PlayerProfile; error?: string };
      if (!res.ok || !data.profile) throw new Error(data.error ?? 'Amélioration impossible.');
      onProfileUpdated(data.profile);
      soundFx.playVictory();
      setHeaderFeedback({
        kind: 'success',
        text: `Noyau Central amélioré au niveau ${data.profile.baseLayout.coreLevel} ! Capacité +1 bâtiment.`,
      });
    } catch (err) {
      setHeaderFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur amélioration.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSlotAction = async (
    slotId: string,
    action: 'place' | 'remove' | 'upgrade',
    cardId?: string,
    isReplace = false,
  ) => {
    if (busy || mode !== 'EDITING') return;
    setBusy(true);
    setSlotFeedback(null);
    try {
      const res = await fetch(`/api/base/${encodeURIComponent(profile.id)}/build`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ slotId, action, cardId }),
      });
      const data = (await res.json()) as { profile?: PlayerProfile; error?: string };
      if (!res.ok || !data.profile) throw new Error(data.error ?? 'Action refusée.');
      onProfileUpdated(data.profile);
      soundFx.playDeploy('DEFENSE');

      const cardName = cardId ? (getCardById(cardId)?.shortName ?? 'Module') : 'Module';
      if (action === 'place') {
        setSlotFeedback({
          kind: 'success',
          text: isReplace
            ? `${cardName} remplace désormais l’ancien module sur ${slotId.toUpperCase()}.`
            : `${cardName} installé sur ${slotId.toUpperCase()}.`,
        });
      } else if (action === 'upgrade') {
        const updated = data.profile.baseLayout.buildings.find((b) => b.slotId === slotId);
        setSlotFeedback({
          kind: 'success',
          text: `Module amélioré au niveau ${updated?.level ?? 2}/3.`,
        });
      } else {
        setSlotFeedback({
          kind: 'info',
          text: `Emplacement ${slotId.toUpperCase()} libéré.`,
        });
      }
    } catch (err) {
      setSlotFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur de construction.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectSlotOnCanvas = (slotId: string) => {
    if (mode !== 'EDITING') return;
    setSelectedSlotId(slotId);
    setSlotFeedback(null);
  };

  const handleConfigChange = async (mapId: MapId, matrixTheme: MatrixTheme) => {
    if (mode !== 'EDITING') return;
    try {
      const res = await fetch(`/api/base/${encodeURIComponent(profile.id)}/config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ mapId, matrixTheme }),
      });
      const data = (await res.json()) as { profile?: PlayerProfile };
      if (res.ok && data.profile) {
        onProfileUpdated(data.profile);
      }
    } catch {
      // ignore transient errors
    }
  };

  const handleStartTest = () => {
    const initial = createBaseDefenseSimState(profile);
    setSimState(initial);
    setSimTab('attacks');
    setQuickFillParry(null);
    setMode('TESTING');
    setHeaderFeedback(null);
    setSlotFeedback(null);
    soundFx.playDeploy('ATTACK');
  };

  const handleStopTest = () => {
    setMode('SUMMARY');
  };

  const handleExitTest = () => {
    setSimState(null);
    setQuickFillParry(null);
    setMode('EDITING');
  };

  const handleSimCliExecute = (command: string) => {
    setSimState((prev) => {
      if (!prev) return prev;
      const next = executeBaseSimCliCommand(prev, command);
      if (next.cliParriesCount > prev.cliParriesCount) {
        soundFx.playDeploy('DEFENSE');
      } else if (next.availabilityScore < prev.availabilityScore) {
        soundFx.playAlert();
      }
      return next;
    });
    setQuickFillParry(null);
  };

  const handlePrefillParry = (parryCmd: string) => {
    setQuickFillParry(parryCmd);
    setSimTab('terminal');
  };

  const handleReinforceNode = (slotId: string, recommendedCardId?: string) => {
    setSimState(null);
    setQuickFillParry(null);
    setMode('EDITING');
    setSelectedSlotId(slotId);

    const recCard = recommendedCardId ? getCardById(recommendedCardId) : undefined;
    const isUnlocked = recommendedCardId
      ? profile.unlockedCardIds.includes(recommendedCardId)
      : false;

    if (recommendedCardId && isUnlocked) {
      setSelectedCardId(recommendedCardId);
      setSlotFeedback({
        kind: 'info',
        text: `Nœud ${slotId.toUpperCase()} ciblé · Module conseillé (${recCard?.shortName ?? 'Défense'}) prêt à installer, remplacer ou améliorer.`,
      });
    } else if (recCard) {
      setSlotFeedback({
        kind: 'info',
        text: `Nœud ${slotId.toUpperCase()} ciblé · Parade idéale : ${recCard.name} (à débloquer dans l’Arsenal) ou améliorez un module ici.`,
      });
    } else {
      setSlotFeedback({
        kind: 'info',
        text: `Nœud ${slotId.toUpperCase()} sélectionné pour renforcement.`,
      });
    }
  };

  const activeObjectives =
    mode !== 'EDITING' && simState ? simState.objectives : staticObjectives;
  const activeDefenses =
    mode !== 'EDITING' && simState ? simState.defenses : staticDefenses;
  const activeAttacks = mode !== 'EDITING' && simState ? simState.attacks : [];
  const activeSignals = mode !== 'EDITING' && simState ? simState.signals : [];

  const simSummary = useMemo(() => {
    if (mode !== 'SUMMARY' || !simState) return null;
    return summarizeBaseDefenseSim(simState, baseLayout.mapId);
  }, [mode, simState, baseLayout.mapId]);

  const simCoachLogs = useMemo(
    () => (simState ? buildSyslogSnapshotForCoach(simState) : []),
    [simState],
  );

  const firstOccupiedSlot = baseLayout.buildings[0]?.slotId;

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4 pb-24 lg:pb-8 space-y-4">
      {/* Base Purpose & Resource Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-mono text-emerald-400">
              Ma Base Persistante · Noyau Niveau {baseLayout.coreLevel}/5
            </div>
            <h1 className="text-xl font-bold text-slate-100 mt-0.5">{mapDef.name}</h1>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Capacité {baseLayout.buildings.length}/{maxBuildings} modules · Usines SOC ({telemetryHubs}) · Usines Correctifs ({patchFactories})
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 flex items-center gap-2 font-mono text-xs tabular-nums">
              <Coins className="w-4 h-4 text-amber-400" />
              <span className="text-amber-300 font-semibold">{profile.credits} crédits</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <Wrench className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-sky-300 font-semibold">{baseLayout.patches} correctifs</span>
            </div>

            <button
              type="button"
              disabled={busy || !canHarvest || mode !== 'EDITING'}
              onClick={handleHarvest}
              title={
                canHarvest
                  ? `Récolter la production (1 fois toutes les ${cooldownLabel})`
                  : `Disponible dans ${formatCountdown(harvestRemainingMs)}`
              }
              className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                canHarvest && mode === 'EDITING'
                  ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                  : 'bg-slate-800 text-slate-400 border border-slate-700 cursor-not-allowed'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              {canHarvest
                ? `Récolter (+${expectedCreditsPerHarvest} cr · +${expectedPatchesPerHarvest} corr)`
                : `Récolte dans ${formatCountdown(harvestRemainingMs)}`}
            </button>

            {baseLayout.coreLevel < 5 && (
              <button
                type="button"
                disabled={busy || mode !== 'EDITING'}
                onClick={handleUpgradeCore}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  canAffordCoreUpgrade && mode === 'EDITING'
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'
                }`}
              >
                <ArrowUpCircle className="w-4 h-4" />
                Améliorer Noyau ({upgradeCost.credits} cr · {upgradeCost.patches} corr)
              </button>
            )}

            {mode === 'EDITING' ? (
              <button
                type="button"
                onClick={handleStartTest}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Tester ma défense (75s)
              </button>
            ) : (
              <button
                type="button"
                onClick={handleExitTest}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 text-slate-100 border border-slate-700 text-xs font-semibold hover:bg-slate-700 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Revenir à l’édition
              </button>
            )}
          </div>
        </div>

        {/* 3 Clear Pillars of Ma Base with Live DIC & Yield Status */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-3 border-t border-slate-800/80 text-xs">
          <div className="px-3 py-2.5 rounded-xl bg-slate-950/70 border border-slate-800/90 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-amber-300">
                1. Production ({cooldownLabel}) & Disponibilité DIC
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  baseAudit.availabilityScore >= 90
                    ? 'text-emerald-400'
                    : baseAudit.availabilityScore >= 70
                      ? 'text-amber-300'
                      : 'text-rose-400'
                }`}
              >
                {baseAudit.availabilityScore}% Dispo
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Rendement effectif :{' '}
              <span className="text-slate-200 font-mono tabular-nums">
                +{expectedCreditsPerHarvest} cr · +{expectedPatchesPerHarvest} corr ({Math.round(baseAudit.harvestMultiplier * 100)}%)
              </span>
              {baseAudit.harvestPenaltySummary ? (
                <span className="block text-rose-300 mt-0.5">{baseAudit.harvestPenaltySummary}</span>
              ) : (
                ' · Flux métier continus.'
              )}
            </p>
          </div>
          <div className="px-3 py-2.5 rounded-xl bg-slate-950/70 border border-slate-800/90 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-300">2. Audit Sécurité & Couverture</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  baseAudit.securityScore >= 75
                    ? 'text-emerald-400'
                    : baseAudit.securityScore >= 55
                      ? 'text-amber-300'
                      : 'text-rose-400'
                }`}
              >
                {baseAudit.securityScore}% Sécurité
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed font-mono tabular-nums">
              Visibilité SOC {baseAudit.telemetryScore}% · A {baseAudit.sectorScores.A.securityPct}% · B {baseAudit.sectorScores.B.securityPct}% · C {baseAudit.sectorScores.C.securityPct}% · Noyau {baseAudit.sectorScores.CORE.securityPct}%
            </p>
          </div>
          <div className="px-3 py-2.5 rounded-xl bg-slate-950/70 border border-slate-800/90 space-y-1">
            <div className="font-semibold text-sky-300">3. Paramétrage Terminal & Test 75s</div>
            <p className="text-slate-400 leading-relaxed">
              Configurez librement chaque switch au terminal (ports, VLAN, EDR, SOC) puis vérifiez vos règles face aux raids.
            </p>
          </div>
        </div>
      </div>

      {mode === 'EDITING' && baseLayout.buildings.length === 0 && !starterMemoDismissed && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-emerald-300">
              Premiers pas : installez vos premières défenses
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              1. Cliquez sur un switch numéroté de la carte (ex. s1) · 2. Sélectionnez un équipement (Pare-feu, VLAN, EDR ou Collecteur SOC) et cliquez sur Installer · 3. Ouvrez l’onglet Terminal CLI pour ajuster ses règles et lancez le test 75s.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStarterMemoDismissed(true)}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-slate-100 whitespace-nowrap shrink-0"
          >
            Masquer
          </button>
        </div>
      )}

      {headerFeedback && (
        <div
          className={`p-3 rounded-xl border text-xs sm:text-sm ${
            headerFeedback.kind === 'error'
              ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
              : headerFeedback.kind === 'info'
                ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
          }`}
        >
          {headerFeedback.text}
        </div>
      )}

      {/* Simulation Live Status Bar when TESTING or SUMMARY */}
      {mode === 'TESTING' && simState && (
        <div className="bg-slate-900 border border-sky-500/40 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-sky-300 font-semibold">
              Test {Math.max(0, Math.ceil((simState.durationMs - simState.elapsedMs) / 1000))}s
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-emerald-300">
              Bloquées : {simState.threatsNeutralized}/{simState.totalThreats} (Modules {simState.moduleBlocksCount} · CLI {simState.cliParriesCount})
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span
              className={
                simState.availabilityScore >= 80
                  ? 'text-sky-300'
                  : simState.availabilityScore >= 50
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }
            >
              Dispo : {simState.availabilityScore}%
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-slate-200">
              Noyau : {Math.max(0, Math.round((simState.objectives.CORE.hp / Math.max(1, simState.objectives.CORE.maxHp)) * 100))}%
            </span>
          </div>
          <button
            type="button"
            onClick={handleStopTest}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-semibold hover:bg-rose-500/30 flex items-center gap-1.5"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            Arrêter le test
          </button>
        </div>
      )}

      {mode === 'SUMMARY' && simSummary && (
        <div
          className={`rounded-2xl p-4 border space-y-3 ${
            simSummary.victory
              ? 'bg-emerald-950/30 border-emerald-500/40'
              : 'bg-rose-950/30 border-rose-500/40'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div
                className={`text-sm font-bold ${
                  simSummary.victory ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {simSummary.victory
                  ? 'Défense validée : votre base a repoussé le raid simulé !'
                  : 'Brèche critique : le Noyau est tombé pendant le test.'}
              </div>
              <p className="text-xs text-slate-300 mt-1">
                {simSummary.recommendation}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleReinforceNode(
                    simSummary.recommendedSlotId,
                    simSummary.recommendedCardId,
                  )
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 flex items-center gap-1.5"
              >
                <Shield className="w-3.5 h-3.5" />
                Renforcer {simSummary.recommendedSlotId.toUpperCase()}
              </button>
              <button
                type="button"
                onClick={handleStartTest}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Relancer
              </button>
              <button
                type="button"
                onClick={handleExitTest}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 text-slate-100 text-xs font-semibold hover:bg-slate-700"
              >
                Édition
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
            <span>Intégrité Noyau : {simSummary.coreIntegrityPct}%</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>Disponibilité DIC : {simState?.availabilityScore ?? 100}%</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              Bloquées : {simSummary.threatsNeutralized}/{simSummary.totalThreats} (Modules {simSummary.moduleBlocksCount} · CLI {simSummary.cliParriesCount})
            </span>
            {simSummary.weakestSector && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-amber-300">
                  Secteur le plus sollicité : {simSummary.weakestSector.label}
                </span>
              </>
            )}
          </div>

          {simSummary.ruleBreakdown.length > 0 && (
            <div className="pt-3 border-t border-slate-800/80 space-y-2">
              <div className="text-xs font-semibold text-slate-200">
                Bilan règle par règle après test ({simSummary.ruleBreakdown.length} constats)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
                {simSummary.ruleBreakdown.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 truncate">
                        {item.moduleName}
                      </span>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          item.outcome === 'effective'
                            ? 'text-emerald-400'
                            : item.outcome === 'availability_issue'
                              ? 'text-amber-300'
                              : 'text-rose-400'
                        }`}
                      >
                        {item.outcome === 'effective'
                          ? 'Efficace'
                          : item.outcome === 'availability_issue'
                            ? 'Rupture flux'
                            : 'Brèche'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      {item.attackOrFlow}
                    </div>
                    <p className="text-[11px] text-slate-300 leading-snug">
                      {item.explanation}
                    </p>
                    {item.recommendedCommand && item.outcome !== 'effective' && (
                      <button
                        type="button"
                        onClick={() => handleOpenTerminalWithCommand(item.recommendedCommand!)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-mono text-sky-300 hover:text-sky-200 underline underline-offset-2"
                      >
                        <Terminal className="w-3 h-3" />
                        Corriger au terminal : {item.recommendedCommand}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Isometric Base Editor + Inspector / Live Attack & CLI Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className={`${mode !== 'EDITING' ? 'lg:col-span-7' : 'lg:col-span-8'} flex flex-col gap-2.5`}>
          <div className="h-[360px] sm:h-[460px]">
            <IsometricArena
              mapId={baseLayout.mapId}
              matrixTheme={baseLayout.matrixTheme}
              playerSide="DEFENSE"
              phase={mode === 'EDITING' ? 'BUILDER' : 'ASSAULT'}
              selectedCardId={mode === 'EDITING' ? selectedCardId : null}
              selectedEntryId="N"
              selectedSlotId={mode === 'EDITING' ? selectedSlotId : null}
              objectives={activeObjectives}
              defenses={activeDefenses}
              attacks={activeAttacks}
              signals={activeSignals}
              onSelectSlot={handleSelectSlotOnCanvas}
              onSelectEntry={() => {}}
            />
          </div>

          {/* Sector Integrity Strip during TESTING / SUMMARY */}
          {mode !== 'EDITING' && simState && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(['A', 'B', 'C', 'CORE'] as const).map((k) => {
                const obj = simState.objectives[k];
                const pct = Math.max(0, Math.round((obj.hp / Math.max(1, obj.maxHp)) * 100));
                return (
                  <div key={k} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-slate-300 truncate font-medium">
                        {k === 'CORE' ? 'Noyau' : `Secteur ${k}`}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          obj.captured
                            ? 'text-rose-400'
                            : pct > 60
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {obj.captured ? 'BRÈCHE' : `${pct}%`}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden border border-slate-800">
                      <div
                        className={`h-full transition-all duration-150 ${
                          obj.captured
                            ? 'bg-rose-500'
                            : pct > 60
                              ? 'bg-emerald-500'
                              : 'bg-amber-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick Accessible Slot Strip (S1–S10) in EDITING */}
          {mode === 'EDITING' && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-2.5">
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-xs font-medium text-slate-300">
                  Emplacements réseau ({baseLayout.buildings.length}/{maxBuildings} utilisés)
                </span>
                <span className="text-[11px] text-slate-400">
                  Sélectionnez un point sur la carte ou ci-dessous
                </span>
              </div>
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                {mapDef.slots.map((slot) => {
                  const placed = baseLayout.buildings.find((b) => b.slotId === slot.id);
                  const placedCard = placed ? getCardById(placed.cardId) : undefined;
                  const isSel = selectedSlotId === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => handleSelectSlotOnCanvas(slot.id)}
                      title={`${slot.id.toUpperCase()} · ${slot.deviceLabel}${placedCard ? ` (${placedCard.shortName})` : ' (Libre)'}`}
                      className={`min-h-[42px] px-1.5 py-1 rounded-lg border text-left transition-colors flex flex-col justify-center ${
                        isSel
                          ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                          : placed
                            ? 'bg-slate-950 border-emerald-500/35 text-slate-200 hover:border-emerald-400/70'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-600'
                      }`}
                    >
                      <span className="font-mono text-[10px] font-bold leading-none">
                        {slot.id.toUpperCase()}
                      </span>
                      <span className="text-[10px] truncate mt-1 leading-none">
                        {placedCard ? placedCard.shortName : 'Libre'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Live Attack Commands + SOC Parry Terminal (in TESTING/SUMMARY) OR Node Inspector (EDITING) */}
        <aside
          className={`${
            mode !== 'EDITING' ? 'lg:col-span-5' : 'lg:col-span-4'
          } bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between space-y-4 min-h-[460px]`}
        >
          {mode !== 'EDITING' && simState ? (
            <div className="flex-1 min-h-0 flex flex-col space-y-3">
              {/* Switcher between Attack Command Feed and Live Defense Terminal */}
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div>
                  <div className="text-xs font-mono text-sky-400">
                    Inspection & Parade en direct
                  </div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Commandes d’attaque et accès visés
                  </h2>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSimTab('attacks')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold ${
                      simTab === 'attacks'
                        ? 'bg-slate-800 text-rose-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Attaques ({simState.attackLogs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimTab('terminal')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 ${
                      simTab === 'terminal'
                        ? 'bg-slate-800 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    Terminal SOC
                  </button>
                </div>
              </div>

              {simTab === 'attacks' ? (
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
                  {simState.attackLogs.length === 0 ? (
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400">
                      Initialisation des premiers vecteurs d’intrusion...
                    </div>
                  ) : (
                    simState.attackLogs.map((log) => {
                      const recCard = getCardById(log.recommendedCardId);
                      const statusLabel =
                        log.status === 'blocked_module'
                          ? 'Bloqué module'
                          : log.status === 'countered_cli'
                            ? 'Paré en CLI'
                            : log.status === 'breached'
                              ? 'Accès touché'
                              : 'Actif';
                      const statusColor =
                        log.status === 'blocked_module' || log.status === 'countered_cli'
                          ? 'text-emerald-400'
                          : log.status === 'breached'
                            ? 'text-rose-400'
                            : 'text-amber-300';

                      return (
                        <div
                          key={log.id}
                          className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-100">
                              {log.mitreId} · {log.cardName}
                            </span>
                            <span className={`font-mono font-semibold ${statusColor}`}>
                              {statusLabel}
                            </span>
                          </div>

                          {/* Exact Attacker Command Executed */}
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#050A12] border border-slate-800/90 font-mono text-[11px] text-rose-300 break-all">
                            $ {log.commandLine}
                          </div>

                          {/* Targeted Access & Origin */}
                          <div className="text-[11px] text-slate-300 space-y-0.5 font-mono tabular-nums">
                            <div>
                              <span className="text-slate-500">Accès ciblé :</span>{' '}
                              <span className="text-sky-300">{log.targetAccess}</span>
                            </div>
                            <div className="text-slate-400">
                              Source {log.sourceIp} · PID {log.pid} · {log.resolvedDetail}
                            </div>
                          </div>

                          {/* Direct Actions: Live CLI Parry + Reinforce Node */}
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {mode === 'TESTING' &&
                              (log.status === 'active' || log.status === 'breached') && (
                                <button
                                  type="button"
                                  onClick={() => handlePrefillParry(log.parryCommand)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold hover:bg-emerald-500/25 flex items-center gap-1"
                                >
                                  <Terminal className="w-3 h-3" />
                                  Parer : {log.parryCommand}
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() =>
                                handleReinforceNode(log.recommendedSlotId, log.recommendedCardId)
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-200 text-[11px] font-semibold hover:bg-sky-500/25 flex items-center gap-1"
                            >
                              <Shield className="w-3 h-3" />
                              Renforcer {log.recommendedSlotId.toUpperCase()} ({recCard?.shortName ?? 'Défense'})
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 flex flex-col">
                  <TacticalTerminal
                    role="DEFENSE"
                    logs={simState.cliLogs}
                    onExecute={handleSimCliExecute}
                    contextTitle={`Test Ma Base · ${mapDef.name}`}
                    currentObjective="Inspectez les accès touchés (tail, ps aux, ss -tulnp) et parez avec iptables, kill -9, patch ou vlan-isolate."
                    recentLogsForCoach={simCoachLogs}
                    coachGroundTruth={{
                      expectedRuleSummary:
                        'Parer les vecteurs actifs observés sans bloquer la supervision 10.10.0.5 / 8.8.8.8 ni tuer les PID légitimes 1 / 1021 / 1402.',
                      legitimateAssets: '10.10.0.5, 8.8.8.8, PID 1, 1021, 1402, secteur A',
                    }}
                    quickFillCommand={quickFillParry}
                    onQuickFillApplied={() => setQuickFillParry(null)}
                    disabled={mode !== 'TESTING'}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col space-y-3">
              {/* Editing Mode Workbench Tabs: Inspecteur | Terminal CLI | Audit Live */}
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditTab('inspector')}
                  className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    editTab === 'inspector'
                      ? 'bg-slate-800 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Inspecteur
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('terminal')}
                  className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap ${
                    editTab === 'terminal'
                      ? 'bg-slate-800 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  Terminal CLI
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('audit')}
                  className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap tabular-nums ${
                    editTab === 'audit'
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Audit ({baseAudit.findings.filter((f) => f.severity !== 'ok').length})
                </button>
              </div>

              {editTab === 'terminal' ? (
                <BaseConfigTerminal
                  logs={configCliLogs}
                  busy={configCliBusy}
                  selectedSlotId={selectedSlotId}
                  prefillCommand={configCliPrefill}
                  onPrefillConsumed={() => setConfigCliPrefill(null)}
                  onExecute={handleBaseConfigCliExecute}
                  onClear={() => setConfigCliLogs([])}
                />
              ) : editTab === 'audit' ? (
                <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
                  {/* Per-sector security exposure */}
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-200">
                      Exposition par secteur
                    </div>
                    <div className="space-y-1.5">
                      {(['A', 'B', 'C', 'CORE'] as const).map((sec) => {
                        const s = baseAudit.sectorScores[sec];
                        return (
                          <div
                            key={sec}
                            className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums border-b border-slate-800/60 pb-1.5 last:border-none last:pb-0"
                          >
                            <div className="min-w-0">
                              <div className="text-slate-200 font-semibold truncate">
                                {sec} · {s.label}
                              </div>
                              <div className="text-slate-400 truncate">
                                {s.coveredBy.length > 0 ? s.coveredBy.join(', ') : 'Non protégé'}
                                {s.exposedPorts.length > 0
                                  ? ` · Ports ouverts : ${s.exposedPorts.join(', ')}`
                                  : ''}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 font-semibold ${
                                s.status === 'NOMINAL'
                                  ? 'text-emerald-400'
                                  : s.status === 'EXPOSÉ'
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                              }`}
                            >
                              {s.securityPct}% {s.status}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Business Flows Continuity */}
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">Flux métier (Disponibilité)</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {baseAudit.availabilityScore}%
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {baseAudit.flows.map((fl) => (
                        <div
                          key={fl.id}
                          className="text-[11px] border-b border-slate-800/60 pb-1.5 last:border-none last:pb-0"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-200 font-medium">{fl.label}</span>
                            <span
                              className={`font-mono font-semibold ${
                                fl.healthy ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {fl.healthy ? 'OK' : 'RUPTURE'}
                            </span>
                          </div>
                          <div className="text-slate-400 mt-0.5 leading-snug">
                            {fl.ports} · {fl.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Live Audit Findings */}
                  <div className="space-y-2">
                    {baseAudit.findings.map((f) => (
                      <div
                        key={f.id}
                        className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{f.title}</span>
                          <span
                            className={`font-mono text-[11px] font-semibold shrink-0 ${
                              f.severity === 'critical'
                                ? 'text-rose-400'
                                : f.severity === 'warning'
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {f.severity === 'critical'
                              ? 'CRITIQUE'
                              : f.severity === 'warning'
                                ? 'ATTENTION'
                                : 'NOMINAL'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-relaxed">{f.detail}</p>
                        {f.suggestedCommand && (
                          <button
                            type="button"
                            onClick={() => handleOpenTerminalWithCommand(f.suggestedCommand!)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-mono text-sky-300 hover:text-sky-200 underline underline-offset-2"
                          >
                            <Terminal className="w-3 h-3" />
                            Charger dans le terminal : {f.suggestedCommand}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Slot Inspector */}
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono text-sky-400">
                          {focusedSlotMeta
                            ? `${focusedSlotMeta.id.toUpperCase()} · ${ZONE_LABELS[focusedSlotMeta.zone]}`
                            : 'Inspecteur de nœud'}
                        </div>
                        <div className="text-sm font-semibold text-slate-100 mt-0.5">
                          {focusedSlotMeta
                            ? focusedSlotMeta.deviceLabel
                            : 'Sélectionnez un nœud sur la carte'}
                        </div>
                      </div>
                      <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                        {baseLayout.buildings.length}/{maxBuildings}
                      </span>
                    </div>

                    {/* Inline contextual feedback right next to the action buttons */}
                    {slotFeedback && (
                      <div
                        className={`px-3 py-2 rounded-lg border text-xs ${
                          slotFeedback.kind === 'error'
                            ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                            : slotFeedback.kind === 'success'
                              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                              : 'bg-sky-950/40 border-sky-500/35 text-sky-100'
                        }`}
                      >
                        {slotFeedback.text}
                      </div>
                    )}

                    {focusedBuilding && focusedBuildingCard ? (
                      <div className="space-y-3">
                        <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-100">
                              {focusedBuildingCard.name}
                            </span>
                            <span className="font-mono text-xs text-sky-400 tabular-nums">
                              Niv. {focusedBuilding.level}/3
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {focusedBuildingCard.category === 'production'
                              ? 'Production 5h'
                              : 'Défense active'}{' '}
                            · {focusedBuildingCard.mitreId} · PV{' '}
                            {focusedBuildingCard.stats.hp + (focusedBuilding.level - 1) * 75}
                          </div>
                          <div className="pt-1.5 border-t border-slate-800 space-y-0.5 font-mono text-[11px] text-slate-300">
                            {describeNodeConfigLines(
                              focusedBuilding.cardId,
                              resolveNodeConfig(focusedBuilding, baseLayout.mapId),
                            ).map((line) => (
                              <div key={line}>{line}</div>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleOpenTerminalWithCommand(`show config ${focusedBuilding.slotId}`)
                          }
                          className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-slate-800 border border-sky-500/40 text-sky-200 text-xs font-semibold hover:bg-slate-700 flex items-center justify-center gap-1.5"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          Configurer {focusedBuilding.slotId.toUpperCase()} au Terminal
                        </button>

                        <div className="flex flex-wrap gap-2">
                          {focusedBuilding.level < 3 && (
                            <button
                              type="button"
                              disabled={busy || baseLayout.patches < focusedBuilding.level * 12}
                              onClick={() => handleSlotAction(focusedBuilding.slotId, 'upgrade')}
                              className={`flex-1 min-h-[42px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                baseLayout.patches >= focusedBuilding.level * 12
                                  ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                                  : 'bg-slate-800 text-slate-400 border border-slate-700 cursor-not-allowed'
                              }`}
                            >
                              Améliorer ({focusedBuilding.level * 12} corr)
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSlotAction(focusedBuilding.slotId, 'remove')}
                            className="min-h-[42px] px-3 py-1.5 rounded-lg bg-slate-800 text-rose-300 text-xs font-medium hover:bg-slate-700 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Retirer
                          </button>
                        </div>

                        {selectedCard && selectedCard.id !== focusedBuilding.cardId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSlotAction(
                                focusedBuilding.slotId,
                                'place',
                                selectedCard.id,
                                true,
                              )
                            }
                            className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/25 flex items-center justify-center gap-1.5"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Remplacer par {selectedCard.shortName} (sans place en plus)
                          </button>
                        )}
                      </div>
                    ) : selectedSlotId && selectedCard ? (
                      <div className="space-y-2.5">
                        <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-400">Module choisi :</span>
                          <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-emerald-400" />
                            {selectedCard.name}
                          </span>
                        </div>

                        {isAtCapacity ? (
                          <div className="space-y-2">
                            <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200 leading-relaxed">
                              Capacité atteinte ({baseLayout.buildings.length}/{maxBuildings} modules).
                              Pour construire ici : retirez ou remplacez un module existant, ou améliorez le Noyau.
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled
                                className="flex-1 min-h-[42px] px-3 py-2 rounded-lg bg-slate-800 text-slate-500 text-xs font-semibold cursor-not-allowed"
                              >
                                Installer {selectedCard.shortName} (complet)
                              </button>
                              {firstOccupiedSlot && (
                                <button
                                  type="button"
                                  onClick={() => handleSelectSlotOnCanvas(firstOccupiedSlot)}
                                  className="min-h-[42px] px-3 py-2 rounded-lg bg-slate-800 text-sky-300 border border-slate-700 text-xs font-medium hover:bg-slate-700"
                                >
                                  Voir {firstOccupiedSlot.toUpperCase()}
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSlotAction(selectedSlotId, 'place', selectedCard.id, false)
                            }
                            className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors"
                          >
                            Installer {selectedCard.shortName} sur {selectedSlotId.toUpperCase()}
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {/* Map & Matrix Customization */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-300">
                      Environnement & Police Hacker
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.values(MAP_DEFINITIONS).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleConfigChange(m.id, baseLayout.matrixTheme)}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium border text-left truncate ${
                            baseLayout.mapId === m.id
                              ? 'bg-slate-800 border-sky-400 text-slate-100'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleConfigChange(baseLayout.mapId, 'green')}
                        className={`flex-1 min-h-[36px] rounded-lg text-xs font-semibold border ${
                          baseLayout.matrixTheme === 'green'
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        Vert Matrice
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfigChange(baseLayout.mapId, 'blue')}
                        className={`flex-1 min-h-[36px] rounded-lg text-xs font-semibold border ${
                          baseLayout.matrixTheme === 'blue'
                            ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        Bleu Cyber
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-slate-800 text-xs text-slate-400 flex items-start gap-2">
            <Cpu className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Astuce tactique : lancez le test pour repérer les commandes d’attaque et ports exposés, parez au terminal en direct puis renforcez le nœud vulnérable.
            </span>
          </div>
        </aside>
      </div>

      {/* Building Palette */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-sm font-semibold text-slate-100">
            Palette de modules débloqués ({unlockedDefenses.length})
          </h2>
          <span className="text-xs text-slate-400">
            Choisissez un module ici puis cliquez sur un nœud pour l’installer ou remplacer
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
          {unlockedDefenses.map((card) => (
            <CyberCardTile
              key={card.id}
              card={card}
              compact
              selected={selectedCardId === card.id}
              affordable
              onClick={() => {
                setSelectedCardId(card.id);
                setSlotFeedback(null);
              }}
            />
          ))}
        </div>
      </section>
    </div>
  );
};
