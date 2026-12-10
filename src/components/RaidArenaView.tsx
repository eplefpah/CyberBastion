import React, { useEffect, useRef, useState } from 'react';
import { Award, Clock, RefreshCw, Swords, Terminal } from 'lucide-react';
import { resolveNodeConfig } from '../shared/baseAudit.ts';
import {
  CYBER_CARDS,
  MAP_DEFINITIONS,
  OBJECTIVE_COORDS,
  getCardById,
} from '../shared/catalog.ts';
import type {
  ActiveAttackUnit,
  CliLogEntry,
  ObjectiveTarget,
  PlacedDefense,
  PlayerProfile,
  RaidTargetSummary,
  RuleBreakdownEntry,
  SignalPulse,
} from '../shared/types.ts';
import { soundFx } from '../utils/soundFx.ts';
import { CoachDebriefPanel } from './CoachDebriefPanel.tsx';
import { CyberCardTile } from './CyberCardTile.tsx';
import { IsometricArena } from './IsometricArena.tsx';
import { TacticalTerminal } from './TacticalTerminal.tsx';

interface RaidArenaViewProps {
  profile: PlayerProfile;
  sessionToken: string | null;
  onProfileUpdated: (profile: PlayerProfile) => void;
  onBack: () => void;
}

export const RaidArenaView: React.FC<RaidArenaViewProps> = ({
  profile,
  sessionToken,
  onProfileUpdated,
  onBack,
}) => {
  const [targets, setTargets] = useState<RaidTargetSummary[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(true);
  const [activeTarget, setActiveTarget] = useState<RaidTargetSummary | null>(null);

  const [raidStatus, setRaidStatus] = useState<'SELECT' | 'RUNNING' | 'ENDED'>('SELECT');
  const [energy, setEnergy] = useState(9);
  const [timeLeft, setTimeLeft] = useState(90);
  const [selectedCardId, setSelectedCardId] = useState<string>('atk_scan');
  const [selectedEntryId, setSelectedEntryId] = useState<'N' | 'E' | 'S' | 'W'>('N');
  const [objectives, setObjectives] = useState<Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> | null>(null);
  const [defenses, setDefenses] = useState<PlacedDefense[]>([]);
  const [attacks, setAttacks] = useState<ActiveAttackUnit[]>([]);
  const [signals, setSignals] = useState<SignalPulse[]>([]);
  const [lootSummary, setLootSummary] = useState<{
    credits: number;
    patches: number;
    won: boolean;
    ruleBreakdown: RuleBreakdownEntry[];
  } | null>(null);
  const [showCli, setShowCli] = useState(true);
  const [cliLogs, setCliLogs] = useState<CliLogEntry[]>([]);
  const [commandsRun, setCommandsRun] = useState<string[]>([]);
  const [raidElapsed, setRaidElapsed] = useState(0);
  const pivotReachedRef = useRef(false);
  const lastReconAtRef = useRef(0);

  const unlockedAttacks = CYBER_CARDS.filter(
    (c) => c.role === 'ATTACK' && profile.unlockedCardIds.includes(c.id),
  );
  const [hand, setHand] = useState<string[]>(() => unlockedAttacks.slice(0, 4).map((c) => c.id));

  const simRef = useRef<{
    objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget>;
    defenses: PlacedDefense[];
    attacks: ActiveAttackUnit[];
    signals: SignalPulse[];
    energy: number;
    startedAt: number;
    endsAt: number;
    lastRiposteAt: number;
    finalized: boolean;
  } | null>(null);

  const fetchTargets = async () => {
    setLoadingTargets(true);
    try {
      const res = await fetch(`/api/raids/targets/${encodeURIComponent(profile.id)}`);
      if (res.ok) {
        const data = (await res.json()) as { targets: RaidTargetSummary[] };
        setTargets(data.targets ?? []);
      }
    } catch {
      // ignore
    } finally {
      setLoadingTargets(false);
    }
  };

  useEffect(() => {
    fetchTargets();
  }, [profile.id]);

  const startRaid = (target: RaidTargetSummary) => {
    const mapDef = MAP_DEFINITIONS[target.mapId];
    const coreMax = 520 + (target.coreLevel - 1) * 120;
    const outerMax = 330 + (target.coreLevel - 1) * 60;
    const freshObj: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> = {
      A: { id: 'A', ...OBJECTIVE_COORDS.A, label: mapDef.sectorLabels.pointA, hp: outerMax, maxHp: outerMax, captured: false, shieldUntil: 0 },
      B: { id: 'B', ...OBJECTIVE_COORDS.B, label: mapDef.sectorLabels.pointB, hp: outerMax, maxHp: outerMax, captured: false, shieldUntil: 0 },
      C: { id: 'C', ...OBJECTIVE_COORDS.C, label: mapDef.sectorLabels.pointC, hp: outerMax, maxHp: outerMax, captured: false, shieldUntil: 0 },
      CORE: { id: 'CORE', ...OBJECTIVE_COORDS.CORE, label: mapDef.sectorLabels.core, hp: coreMax, maxHp: coreMax, captured: false, shieldUntil: 0 },
    };

    const placedDefs: PlacedDefense[] = target.buildings
      .map<PlacedDefense | null>((b) => {
        const slot = mapDef.slots.find((s) => s.id === b.slotId);
        const card = getCardById(b.cardId);
        if (!slot || !card) return null;
        const hp = card.stats.hp + (b.level - 1) * 75;
        return {
          instanceId: `rdef_${b.slotId}`,
          cardId: b.cardId,
          slotId: b.slotId,
          ownerId: target.targetId,
          gx: slot.gx,
          gy: slot.gy,
          hp,
          maxHp: hp,
          lastFireAt: 0,
          stunnedUntil: 0,
          levelBoost: b.level - 1,
          config: resolveNodeConfig(b, target.mapId),
        };
      })
      .filter((d): d is PlacedDefense => d !== null);

    const now = Date.now();
    pivotReachedRef.current = false;
    lastReconAtRef.current = 0;
    simRef.current = {
      objectives: freshObj,
      defenses: placedDefs,
      attacks: [],
      signals: [],
      energy: 9,
      startedAt: now,
      endsAt: now + 90000,
      lastRiposteAt: now,
      finalized: false,
    };

    const initialHand = [...unlockedAttacks].sort(() => Math.random() - 0.5).slice(0, 4).map((c) => c.id);
    setHand(initialHand);
    setSelectedCardId(initialHand[0] ?? 'atk_scan');
    setActiveTarget(target);
    setObjectives(freshObj);
    setDefenses(placedDefs);
    setAttacks([]);
    setSignals([]);
    setEnergy(9);
    setTimeLeft(90);
    setLootSummary(null);
    setCliLogs([
      {
        id: 'raid_intro',
        timestamp: now,
        kind: 'coach',
        text: `Cible ${target.pseudo} (Noyau Niv.${target.coreLevel}). Le SOC adverse riposte activement : enchaînez scan (1 énergie) puis frappe/pivot (2 énergie). Note : pivot B CORE requis avant exfil CORE.`,
      },
    ]);
    setCommandsRun([]);
    setRaidElapsed(0);
    setRaidStatus('RUNNING');
  };

  useEffect(() => {
    if (raidStatus !== 'RUNNING' || !activeTarget) return;
    let last = Date.now();
    const timer = window.setInterval(() => {
      const sim = simRef.current;
      if (!sim || sim.finalized) return;
      const now = Date.now();
      const dt = Math.min(0.2, (now - last) / 1000);
      last = now;

      sim.energy = Math.min(10, sim.energy + dt * 0.9);
      sim.signals = sim.signals.filter((s) => now - s.createdAt < 650);

      // Active AI Defender Riposte every ~13s (slower if target broke its own Availability DIC)
      const availPenaltyMs = (activeTarget.availabilityScore ?? 100) < 85 ? 3500 : 0;
      const riposteIntervalMs = Math.max(8500, 14500 - activeTarget.coreLevel * 1200) + availPenaltyMs;
      if (now - sim.lastRiposteAt >= riposteIntervalMs && sim.attacks.length > 0) {
        sim.lastRiposteAt = now;
        const underFire = (['A', 'B', 'C', 'CORE'] as const)
          .filter((k) => !sim.objectives[k].captured && sim.objectives[k].hp < sim.objectives[k].maxHp)
          .sort((a, b) => sim.objectives[a].hp / sim.objectives[a].maxHp - sim.objectives[b].hp / sim.objectives[b].maxHp)[0];
        if (underFire) {
          sim.objectives[underFire].shieldUntil = now + 5000;
          sim.objectives[underFire].hp = Math.min(
            sim.objectives[underFire].maxHp,
            sim.objectives[underFire].hp + 45 + activeTarget.coreLevel * 10,
          );
        }
        const leadAtk = sim.attacks[0];
        if (leadAtk) {
          leadAtk.slowedUntil = now + 3500;
          leadAtk.hp = Math.max(0, leadAtk.hp - (45 + activeTarget.coreLevel * 15));
          sim.signals.push({
            id: `riposte_${now}`,
            fromGx: 6,
            fromGy: 6,
            toGx: leadAtk.gx,
            toGy: leadAtk.gy,
            kind: 'defense_beam',
            createdAt: now,
            label: 'RIPOSTE IA',
          });
        }
        setCliLogs((prev) =>
          [
            ...prev,
            {
              id: `ai_rip_${now}`,
              timestamp: now,
              kind: 'alert' as const,
              text: `[IA Défenseur] Riposte SOC automatique sur ${underFire ?? 'le périmètre'} (M1030 Isolation + correctif urgent).`,
            },
          ].slice(-36),
        );
      }

      // Defender buildings & configured CLI rules tick
      const defCooldownMult = (activeTarget.availabilityScore ?? 100) < 85 ? 1.25 : 1;
      for (const def of sim.defenses) {
        if (def.hp <= 0 || def.stunnedUntil > now) continue;
        const card = getCardById(def.cardId);
        if (!card) continue;
        if ((now - def.lastFireAt) / 1000 < card.stats.cooldownSec * defCooldownMult) continue;

        if (card.id === 'def_patch_factory') {
          if (def.config?.patchCadence === 'off') continue;
          const hurt = sim.defenses.find(
            (ally) => ally.hp > 0 && ally.hp < ally.maxHp && Math.hypot(ally.gx - def.gx, ally.gy - def.gy) <= card.stats.range,
          );
          if (hurt) {
            def.lastFireAt = now;
            const bonusHeal = def.config?.patchCadence === 'aggressive' ? 8 : 0;
            hurt.hp = Math.min(hurt.maxHp, hurt.hp + 18 + def.levelBoost * 6 + bonusHeal);
            sim.signals.push({
              id: `rsig_${now}_${Math.random()}`,
              fromGx: def.gx,
              fromGy: def.gy,
              toGx: hurt.gx,
              toGy: hurt.gy,
              kind: 'recovery',
              createdAt: now,
            });
            continue;
          }
        }

        const targetAtk = sim.attacks.find(
          (a) => a.hp > 0 && Math.hypot(a.gx - def.gx, a.gy - def.gy) <= card.stats.range,
        );
        if (targetAtk) {
          def.lastFireAt = now;
          const bonus = card.counters.includes(targetAtk.cardId) ? 1.45 : 1;
          let ruleMult = 1;
          const cfg = def.config;
          const targetSec = (targetAtk.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE') || 'CORE';
          if (card.id === 'def_firewall' && cfg) {
            if (cfg.fwPolicy === 'strict' || (cfg.blockedPorts ?? []).length >= 2) ruleMult = 1.25;
            else if (cfg.fwPolicy === 'permissive') ruleMult = 0.75;
          } else if (card.id === 'def_vlan' && cfg) {
            if ((cfg.isolatedSectors ?? []).includes(targetSec)) ruleMult = 1.3;
            else if ((cfg.isolatedSectors ?? []).length === 0) ruleMult = 0.8;
          } else if (card.id === 'def_edr' && cfg) {
            if (cfg.edrMode === 'strict') ruleMult += 0.2;
            if (cfg.edrMode === 'monitor') ruleMult = 0.7;
            if (cfg.blockUnsignedScripts) ruleMult += 0.15;
          } else if (card.id === 'def_waf' && cfg) {
            ruleMult = cfg.wafMode === 'strict' ? 1.3 : cfg.wafMode === 'detect' ? 0.65 : 1;
          }
          targetAtk.hp -= Math.round((card.stats.power + def.levelBoost * 10) * bonus * ruleMult);
          if (card.id === 'def_vlan' || card.id === 'def_pam') targetAtk.slowedUntil = now + 1800;
          if (card.id === 'def_honeypot') targetAtk.trappedUntil = now + 2200;
          sim.signals.push({
            id: `dsig_${now}_${Math.random()}`,
            fromGx: def.gx,
            fromGy: def.gy,
            toGx: targetAtk.gx,
            toGy: targetAtk.gy,
            kind: 'defense_beam',
            createdAt: now,
          });
        }
      }

      // Attack units advance
      for (const atk of sim.attacks) {
        if (atk.hp <= 0 || atk.trappedUntil > now) continue;
        const blocker = sim.defenses.find(
          (d) =>
            d.hp > 0 &&
            Math.hypot(d.gx - atk.gx, d.gy - atk.gy) <= 1.2 &&
            (d.cardId === 'def_vlan' || d.cardId === 'def_honeypot' || d.cardId === 'def_pam' || atk.cardId === 'atk_ddos'),
        );
        if (blocker) {
          if (now - atk.lastHitAt >= 850) {
            atk.lastHitAt = now;
            blocker.hp -= atk.power;
            if (atk.cardId === 'atk_ddos') blocker.stunnedUntil = now + 900;
            sim.signals.push({
              id: `asig_${now}_${Math.random()}`,
              fromGx: atk.gx,
              fromGy: atk.gy,
              toGx: blocker.gx,
              toGy: blocker.gy,
              kind: 'attack_strike',
              createdAt: now,
            });
          }
          continue;
        }

        let targetObj = sim.objectives[atk.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE'];
        if (!targetObj || targetObj.captured) {
          const nextKey = (['A', 'B', 'C'] as const).find((k) => !sim.objectives[k].captured) ?? 'CORE';
          atk.targetObjectiveId = nextKey;
          targetObj = sim.objectives[nextKey];
        }

        const dx = targetObj.gx - atk.gx;
        const dy = targetObj.gy - atk.gy;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0.9) {
          if (now - atk.lastHitAt >= 850) {
            atk.lastHitAt = now;
            targetObj.hp -= atk.power;
            sim.signals.push({
              id: `osig_${now}_${Math.random()}`,
              fromGx: atk.gx,
              fromGy: atk.gy,
              toGx: targetObj.gx,
              toGy: targetObj.gy,
              kind: 'attack_strike',
              createdAt: now,
            });
            if (targetObj.hp <= 0) {
              targetObj.hp = 0;
              targetObj.captured = true;
            }
          }
        } else {
          const factor = atk.slowedUntil > now ? 0.55 : 1;
          atk.gx += (dx / dist) * atk.speed * factor * dt;
          atk.gy += (dy / dist) * atk.speed * factor * dt;
        }
      }

      sim.defenses = sim.defenses.filter((d) => d.hp > 0);
      sim.attacks = sim.attacks.filter((a) => a.hp > 0);

      const remSec = Math.max(0, Math.ceil((sim.endsAt - now) / 1000));
      setObjectives({ ...sim.objectives });
      setDefenses([...sim.defenses]);
      setAttacks([...sim.attacks]);
      setSignals([...sim.signals]);
      setEnergy(sim.energy);
      setTimeLeft(remSec);

      if (sim.objectives.CORE.captured || now >= sim.endsAt) {
        sim.finalized = true;
        const capturedIds = (['A', 'B', 'C', 'CORE'] as const).filter(
          (k) => sim.objectives[k].captured,
        );
        const elapsedSec = Math.round((now - sim.startedAt) / 1000);
        setRaidElapsed(elapsedSec);
        setRaidStatus('ENDED');

        fetch('/api/raids/complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
          },
          body: JSON.stringify({
            attackerId: profile.id,
            targetId: activeTarget.targetId,
            capturedIds,
            elapsedSec,
          }),
        })
          .then((r) => r.json())
          .then(
            (data: {
              profile?: PlayerProfile;
              creditsEarned?: number;
              patchesEarned?: number;
              ruleBreakdown?: RuleBreakdownEntry[];
            }) => {
              if (data.profile) onProfileUpdated(data.profile);
              const won = capturedIds.includes('CORE') || capturedIds.length >= 2;
              if (won) soundFx.playVictory();
              setLootSummary({
                credits: data.creditsEarned ?? 0,
                patches: data.patchesEarned ?? 0,
                won,
                ruleBreakdown: data.ruleBreakdown ?? [],
              });
            },
          )
          .catch(() => {});
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [raidStatus, activeTarget, profile.id, sessionToken, onProfileUpdated]);

  const handleDeployAttack = (entryId: 'N' | 'E' | 'S' | 'W') => {
    setSelectedEntryId(entryId);
    if (raidStatus !== 'RUNNING' || !activeTarget || !simRef.current) return;
    const card = getCardById(selectedCardId);
    if (!card || card.role !== 'ATTACK') return;
    if (simRef.current.energy < card.cost) return;

    const mapDef = MAP_DEFINITIONS[activeTarget.mapId];
    const entry = mapDef.entries.find((e) => e.id === entryId) ?? mapDef.entries[0];

    simRef.current.energy -= card.cost;
    simRef.current.attacks.push({
      instanceId: `ratk_${Date.now()}_${Math.random()}`,
      cardId: card.id,
      ownerId: profile.id,
      entryId: entry.id,
      gx: entry.gx,
      gy: entry.gy,
      hp: card.stats.hp,
      maxHp: card.stats.hp,
      speed: card.stats.speed,
      power: card.stats.power,
      targetObjectiveId: entry.targetPreference,
      slowedUntil: 0,
      trappedUntil: 0,
      lastHitAt: 0,
    });

    soundFx.playDeploy('ATTACK');
    const pool = unlockedAttacks.map((c) => c.id).filter((id) => !hand.includes(id));
    if (pool.length > 0) {
      const nextId = pool[Math.floor(Math.random() * pool.length)];
      const updated = hand.map((id) => (id === card.id ? nextId : id));
      setHand(updated);
      setSelectedCardId(updated[0]);
    }
    setEnergy(simRef.current.energy);
    setAttacks([...simRef.current.attacks]);
  };

  const handleRaidCliCommand = async (rawCommand: string) => {
    if (!activeTarget || !simRef.current || raidStatus !== 'RUNNING') return;
    const sim = simRef.current;
    const clean = rawCommand.trim();
    const verb = clean.split(/\s+/)[0]?.toLowerCase() ?? '';
    const isRecon = verb === 'nmap' || verb === 'curl';
    const isStrike = ['hydra', 'sqlmap', 'ssh', 'exploit', 'pivot', 'exfil'].includes(verb);

    if (isRecon) {
      const now = Date.now();
      if (now - lastReconAtRef.current < 2500) {
        setCliLogs((prev) =>
          [
            ...prev,
            { id: `rcd_${now}`, timestamp: now, kind: 'stderr' as const, text: 'Cooldown scan actif (2.5s entre deux scans recon).' },
          ].slice(-36),
        );
        return;
      }
      if (sim.energy < 1) {
        setCliLogs((prev) =>
          [
            ...prev,
            { id: `rnr1_${now}`, timestamp: now, kind: 'stderr' as const, text: 'Énergie insuffisante (1 énergie requise pour un scan).' },
          ].slice(-36),
        );
        return;
      }
      lastReconAtRef.current = now;
      sim.energy = Math.max(0, sim.energy - 1);
      setEnergy(sim.energy);
    }

    if (isStrike && sim.energy < 2) {
      setCliLogs((prev) =>
        [
          ...prev,
          {
            id: `rnr2_${Date.now()}`,
            timestamp: Date.now(),
            kind: 'stderr' as const,
            text: 'Énergie insuffisante (2 énergie requise pour une frappe offensive CLI).',
          },
        ].slice(-36),
      );
      return;
    }

    setCommandsRun((prev) => [...prev, clean]);

    const res = await fetch('/api/raids/command', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: JSON.stringify({
        playerId: profile.id,
        targetId: activeTarget.targetId,
        command: clean,
        pivotToCoreReached: pivotReachedRef.current,
      }),
    });
    const data = (await res.json()) as {
      entries?: CliLogEntry[];
      effects?: {
        clearTerminal?: boolean;
        pivotReached?: boolean;
        spawnAttack?: { cardId: string; sector: 'A' | 'B' | 'C' | 'CORE'; bonusPower: number };
        directSectorDamage?: { sector: 'A' | 'B' | 'C' | 'CORE'; damage: number };
      };
      profile?: PlayerProfile;
      error?: string;
    };

    if (!res.ok) {
      setCliLogs((prev) =>
        [
          ...prev,
          { id: `rerr_${Date.now()}`, timestamp: Date.now(), kind: 'stderr' as const, text: data.error ?? 'Erreur CLI.' },
        ].slice(-36),
      );
      return;
    }

    if (data.profile) onProfileUpdated(data.profile);

    const eff = data.effects;
    if (eff?.clearTerminal) {
      setCliLogs([]);
      return;
    }
    if (typeof eff?.pivotReached === 'boolean') {
      pivotReachedRef.current = eff.pivotReached;
    }

    if (eff?.spawnAttack || eff?.directSectorDamage) {
      sim.energy = Math.max(0, sim.energy - 2);
      const mapDef = MAP_DEFINITIONS[activeTarget.mapId];
      const sector = eff.spawnAttack?.sector ?? eff.directSectorDamage?.sector ?? 'A';
      const entry = mapDef.entries.find((e) => e.targetPreference === sector) ?? mapDef.entries[0];

      if (eff.spawnAttack) {
        const card = getCardById(eff.spawnAttack.cardId);
        if (card) {
          sim.attacks.push({
            instanceId: `ratk_cli_${Date.now()}`,
            cardId: card.id,
            ownerId: profile.id,
            entryId: entry.id,
            gx: entry.gx,
            gy: entry.gy,
            hp: card.stats.hp,
            maxHp: card.stats.hp,
            speed: card.stats.speed,
            power: card.stats.power + eff.spawnAttack.bonusPower,
            targetObjectiveId: sector,
            slowedUntil: 0,
            trappedUntil: 0,
            lastHitAt: 0,
          });
          soundFx.playDeploy('ATTACK');
        }
      }

      if (eff.directSectorDamage) {
        const obj = sim.objectives[eff.directSectorDamage.sector];
        if (obj && !obj.captured) {
          const shieldFactor = obj.shieldUntil > Date.now() ? 0.35 : 1;
          obj.hp = Math.max(0, obj.hp - Math.round(eff.directSectorDamage.damage * shieldFactor));
          if (obj.hp <= 0) obj.captured = true;
          sim.signals.push({
            id: `rcli_${Date.now()}`,
            fromGx: entry.gx,
            fromGy: entry.gy,
            toGx: obj.gx,
            toGy: obj.gy,
            kind: 'attack_strike',
            createdAt: Date.now(),
          });
        }
      }
      setEnergy(sim.energy);
      setAttacks([...sim.attacks]);
      setObjectives({ ...sim.objectives });
    }

    if (data.entries) {
      setCliLogs((prev) => [...prev, ...(data.entries ?? [])].slice(-36));
    }
  };

  if (raidStatus === 'SELECT' || !activeTarget || !objectives) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-100">
              Raids sur Bastions Adverses
            </h1>
            <p className="text-sm text-slate-400 mt-0.5">
              Inspectez les bases persistantes des autres joueurs, choisissez votre angle d’approche et pillez crédits et correctifs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchTargets}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualiser
            </button>
            <button
              type="button"
              onClick={onBack}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-700 text-xs font-medium text-slate-300 hover:text-white"
            >
              Retour
            </button>
          </div>
        </div>

        {loadingTargets ? (
          <div className="text-sm text-slate-400 py-8">Recherche de bastions attaquables...</div>
        ) : targets.length === 0 ? (
          <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-sm text-slate-400">
            Les raids publics sont actuellement désactivés par l’administration.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {targets.map((t) => (
              <div
                key={t.targetId}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-sky-400">
                      Noyau Niv. {t.coreLevel} · {MAP_DEFINITIONS[t.mapId].name}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {t.buildings.length} modules
                    </span>
                  </div>
                  <h2 className="text-base font-bold text-slate-100">
                    {t.pseudo}
                  </h2>
                  <p className="text-xs text-slate-400 font-mono tabular-nums">
                    Sécurité {t.securityScore ?? 60}% · Dispo {t.availabilityScore ?? 100}%
                  </p>
                  <p className="text-xs text-amber-300 font-mono tabular-nums">
                    Butin estimé : +{t.estimatedLootCredits} crédits · +{t.estimatedLootPatches} correctifs
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => startRaid(t)}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-500 text-white text-xs font-semibold hover:bg-rose-400 flex items-center justify-center gap-2"
                >
                  <Swords className="w-4 h-4" />
                  Lancer le raid
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const mapDef = MAP_DEFINITIONS[activeTarget.mapId];

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-3 pb-20 lg:pb-6 flex flex-col gap-2.5 h-[calc(100dvh-56px)]">
      <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="text-xs sm:text-sm font-semibold text-rose-400 flex items-center gap-2">
          <Swords className="w-4 h-4" />
          Raid contre {activeTarget.pseudo}
        </div>
        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          {(['A', 'B', 'C', 'CORE'] as const).map((k) => (
            <span key={k} className={objectives[k].captured ? 'text-rose-400 font-bold' : 'text-emerald-400'}>
              {k === 'CORE' ? 'Noyau' : k} {objectives[k].captured ? 'Pris' : `${Math.round((objectives[k].hp / objectives[k].maxHp) * 100)}%`}
            </span>
          ))}
          <span className="text-amber-300 font-bold flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            {timeLeft}s
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCli((v) => !v)}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              showCli ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-300'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Terminal CLI
          </button>
          <button
            type="button"
            onClick={() => setRaidStatus('SELECT')}
            className="min-h-[36px] px-3 rounded-lg bg-slate-800 text-xs text-slate-300 hover:text-white"
          >
            Abandonner
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-0 relative">
          <IsometricArena
            mapId={activeTarget.mapId}
            matrixTheme={activeTarget.matrixTheme}
            playerSide="ATTACK"
            phase={raidStatus === 'RUNNING' ? 'ASSAULT' : 'LOBBY'}
            selectedCardId={selectedCardId}
            selectedEntryId={selectedEntryId}
            objectives={objectives}
            defenses={defenses}
            attacks={attacks}
            signals={signals}
            onSelectSlot={() => {}}
            onSelectEntry={handleDeployAttack}
          />

          {raidStatus === 'ENDED' && (
            <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 rounded-2xl overflow-y-auto">
              <div className="max-w-lg w-full bg-slate-900 border border-slate-700 rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2 text-lg font-bold text-slate-100">
                  <Award className="w-5 h-5 text-amber-400" />
                  {lootSummary?.won ? 'Bastion pillé !' : 'Raid terminé'}
                </div>
                <p className="text-sm text-slate-300">
                  {lootSummary
                    ? `Butin récupéré : +${lootSummary.credits} crédits et +${lootSummary.patches} correctifs.`
                    : 'Calcul du butin...'}
                </p>
                {lootSummary && lootSummary.ruleBreakdown.length > 0 && (
                  <div className="border-t border-slate-800 pt-3 space-y-2 max-h-48 overflow-y-auto pr-1">
                    <div className="text-xs font-semibold text-slate-200">
                      Bilan règle par règle de la base ciblée
                    </div>
                    {lootSummary.ruleBreakdown.map((item) => (
                      <div
                        key={item.id}
                        className="text-xs border-b border-slate-800/70 pb-2 last:border-none"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-200">{item.moduleName}</span>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              item.outcome === 'effective'
                                ? 'text-emerald-400'
                                : item.outcome === 'availability_issue'
                                  ? 'text-amber-300'
                                  : 'text-rose-400'
                            }`}
                          >
                            {item.outcome === 'effective'
                              ? 'Règle efficace'
                              : item.outcome === 'availability_issue'
                                ? 'Rupture flux'
                                : 'Faille exploitée'}
                          </span>
                        </div>
                        <p className="text-slate-400 mt-0.5 leading-snug">
                          {item.attackOrFlow} · {item.explanation}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                {lootSummary && (
                  <CoachDebriefPanel
                    modeLabel={`Raid sur ${activeTarget.pseudo}`}
                    role="ATTACK"
                    won={lootSummary.won}
                    durationSec={Math.max(10, raidElapsed)}
                    commandsExecuted={commandsRun}
                    mitreTags={['T1046', 'T1190', 'T1021']}
                  />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      fetchTargets();
                      setRaidStatus('SELECT');
                    }}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-500 text-white text-sm font-semibold hover:bg-rose-400"
                  >
                    Nouvelle cible
                  </button>
                  <button
                    type="button"
                    onClick={onBack}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-700 text-sm text-slate-200 hover:bg-slate-800"
                  >
                    Combats
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {showCli && (
          <div className="lg:w-[390px] h-56 lg:h-auto shrink-0">
            <TacticalTerminal
              role="ATTACK"
              logs={cliLogs}
              onExecute={handleRaidCliCommand}
              contextTitle={`Raid vs ${activeTarget.pseudo}`}
              currentObjective="Utilisez nmap -sV puis curl, sqlmap, hydra, exploit ou pivot (2 énergie par frappe) pour percer le bastion."
              compact
            />
          </div>
        )}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 shrink-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono font-bold tabular-nums text-amber-300">
            Énergie {Math.floor(energy)} / 10
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 hidden sm:inline">Débarquement :</span>
            {mapDef.entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => handleDeployAttack(entry.id)}
                className={`min-h-[36px] min-w-[36px] px-2.5 rounded-lg font-mono text-xs font-bold ${
                  selectedEntryId === entry.id
                    ? 'bg-rose-500 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {entry.id}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {hand.map((cid) => {
            const card = getCardById(cid);
            if (!card) return null;
            return (
              <CyberCardTile
                key={cid}
                card={card}
                compact
                selected={selectedCardId === cid}
                affordable={energy >= card.cost}
                onClick={() => setSelectedCardId(cid)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
