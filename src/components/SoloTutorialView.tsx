import React, { useEffect, useRef, useState } from 'react';
import { Award, Play, RotateCcw, Shield } from 'lucide-react';
import {
  CYBER_CARDS,
  MAP_DEFINITIONS,
  OBJECTIVE_COORDS,
  TUTORIAL_WAVES,
  getCardById,
} from '../shared/catalog.ts';
import {
  ActiveAttackUnit,
  ObjectiveTarget,
  PlacedDefense,
  PlayerProfile,
  SignalPulse,
} from '../shared/types.ts';
import { soundFx } from '../utils/soundFx.ts';
import { CyberCardTile } from './CyberCardTile.tsx';
import { IsometricArena } from './IsometricArena.tsx';

interface SoloTutorialViewProps {
  profile: PlayerProfile;
  onWaveCompleted: (waveNumber: number, credits: number) => Promise<void>;
  onExit: () => void;
}

function createInitialObjectives(): Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> {
  const m = MAP_DEFINITIONS.lycee;
  return {
    A: { id: 'A', ...OBJECTIVE_COORDS.A, label: m.sectorLabels.pointA, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    B: { id: 'B', ...OBJECTIVE_COORDS.B, label: m.sectorLabels.pointB, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    C: { id: 'C', ...OBJECTIVE_COORDS.C, label: m.sectorLabels.pointC, hp: 340, maxHp: 340, captured: false, shieldUntil: 0 },
    CORE: { id: 'CORE', ...OBJECTIVE_COORDS.CORE, label: m.sectorLabels.core, hp: 520, maxHp: 520, captured: false, shieldUntil: 0 },
  };
}

export const SoloTutorialView: React.FC<SoloTutorialViewProps> = ({
  profile,
  onWaveCompleted,
  onExit,
}) => {
  const [waveIdx, setWaveIdx] = useState(0);
  const [status, setStatus] = useState<'BRIEFING' | 'RUNNING' | 'WON' | 'LOST'>('BRIEFING');
  const [energy, setEnergy] = useState(8);
  const [selectedCardId, setSelectedCardId] = useState<string>('def_firewall');
  const [objectives, setObjectives] = useState(createInitialObjectives);
  const [defenses, setDefenses] = useState<PlacedDefense[]>([]);
  const [attacks, setAttacks] = useState<ActiveAttackUnit[]>([]);
  const [signals, setSignals] = useState<SignalPulse[]>([]);
  const [rewardMessage, setRewardMessage] = useState<string | null>(null);

  const wave = TUTORIAL_WAVES[waveIdx];
  const availableDefCards = CYBER_CARDS.filter(
    (c) => c.role === 'DEFENSE' && profile.unlockedCardIds.includes(c.id),
  );

  const simRef = useRef({
    objectives: createInitialObjectives(),
    defenses: [] as PlacedDefense[],
    attacks: [] as ActiveAttackUnit[],
    signals: [] as SignalPulse[],
    energy: 8,
    pendingSpawns: 0,
    startedAt: 0,
  });

  const spawnTimeoutsRef = useRef<number[]>([]);

  const clearSpawns = () => {
    for (const id of spawnTimeoutsRef.current) {
      window.clearTimeout(id);
    }
    spawnTimeoutsRef.current = [];
  };

  useEffect(() => {
    setSelectedCardId(wave.recommendedCardId);
  }, [wave]);

  useEffect(() => {
    return () => clearSpawns();
  }, []);

  const startWave = () => {
    clearSpawns();
    const freshObj = createInitialObjectives();
    simRef.current = {
      objectives: freshObj,
      defenses: [],
      attacks: [],
      signals: [],
      energy: 9,
      pendingSpawns: wave.enemySpawns.length,
      startedAt: Date.now(),
    };
    setObjectives(freshObj);
    setDefenses([]);
    setAttacks([]);
    setSignals([]);
    setEnergy(9);
    setRewardMessage(null);
    setStatus('RUNNING');

    wave.enemySpawns.forEach((spawn, idx) => {
      const tid = window.setTimeout(() => {
        const entry = MAP_DEFINITIONS.lycee.entries.find((e) => e.id === spawn.entryId) ?? MAP_DEFINITIONS.lycee.entries[0];
        const card = getCardById(spawn.cardId);
        if (!card) return;
        simRef.current.attacks.push({
          instanceId: `tut_atk_${Date.now()}_${idx}`,
          cardId: card.id,
          ownerId: 'ai_wave',
          entryId: entry.id,
          gx: entry.gx,
          gy: entry.gy,
          hp: card.stats.hp,
          maxHp: card.stats.hp,
          speed: card.stats.speed * 0.85,
          power: card.stats.power,
          targetObjectiveId: entry.targetPreference,
          slowedUntil: 0,
          trappedUntil: 0,
          lastHitAt: 0,
        });
        simRef.current.pendingSpawns = Math.max(0, simRef.current.pendingSpawns - 1);
        soundFx.playAlert();
      }, spawn.delayMs);
      spawnTimeoutsRef.current.push(tid);
    });
  };

  useEffect(() => {
    if (status !== 'RUNNING') return;
    let last = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      const sim = simRef.current;

      sim.energy = Math.min(10, sim.energy + dt * 0.8);
      sim.signals = sim.signals.filter((s) => now - s.createdAt < 650);

      for (const def of sim.defenses) {
        if (def.hp <= 0) continue;
        const card = getCardById(def.cardId);
        if (!card) continue;
        if ((now - def.lastFireAt) / 1000 < card.stats.cooldownSec) continue;

        if (card.id === 'def_telemetry_hub') {
          def.lastFireAt = now;
          sim.energy = Math.min(10, sim.energy + 0.65);
          sim.signals.push({
            id: `rsig_${now}_${Math.random()}`,
            fromGx: def.gx,
            fromGy: def.gy,
            toGx: 6,
            toGy: 6,
            kind: 'resource_flow',
            createdAt: now,
          });
          continue;
        }

        if (card.id === 'def_patch_factory') {
          const hurt = sim.defenses.find(
            (ally) => ally.hp > 0 && ally.hp < ally.maxHp && Math.hypot(ally.gx - def.gx, ally.gy - def.gy) <= card.stats.range,
          );
          if (hurt) {
            def.lastFireAt = now;
            hurt.hp = Math.min(hurt.maxHp, hurt.hp + 20);
            sim.signals.push({
              id: `psig_${now}_${Math.random()}`,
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

        const target = sim.attacks.find(
          (a) => a.hp > 0 && Math.hypot(a.gx - def.gx, a.gy - def.gy) <= card.stats.range,
        );
        if (target) {
          def.lastFireAt = now;
          const bonus = card.counters.includes(target.cardId) ? 1.5 : 1;
          target.hp -= Math.round(card.stats.power * bonus);
          if (card.id === 'def_vlan' || card.id === 'def_pam') target.slowedUntil = now + 1800;
          if (card.id === 'def_honeypot') target.trappedUntil = now + 2200;
          sim.signals.push({
            id: `sig_${now}_${Math.random()}`,
            fromGx: def.gx,
            fromGy: def.gy,
            toGx: target.gx,
            toGy: target.gy,
            kind: 'defense_beam',
            createdAt: now,
          });
        }
      }

      for (const atk of sim.attacks) {
        if (atk.hp <= 0 || atk.trappedUntil > now) continue;
        const blocker = sim.defenses.find(
          (d) =>
            d.hp > 0 &&
            (d.cardId === 'def_vlan' || d.cardId === 'def_honeypot' || d.cardId === 'def_pam') &&
            Math.hypot(d.gx - atk.gx, d.gy - atk.gy) <= 1.15,
        );
        if (blocker) {
          if (now - atk.lastHitAt >= 900) {
            atk.lastHitAt = now;
            blocker.hp -= atk.power;
          }
          continue;
        }
        let targetObj = sim.objectives[atk.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE'];
        if (!targetObj || targetObj.captured) {
          const fallback = (['A', 'B', 'C'] as const).find((k) => !sim.objectives[k].captured) ?? 'CORE';
          atk.targetObjectiveId = fallback;
          targetObj = sim.objectives[fallback];
        }
        const dx = targetObj.gx - atk.gx;
        const dy = targetObj.gy - atk.gy;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0.9) {
          if (now - atk.lastHitAt >= 900) {
            atk.lastHitAt = now;
            targetObj.hp -= targetObj.shieldUntil > now ? Math.round(atk.power * 0.3) : atk.power;
            sim.signals.push({
              id: `asig_${now}_${Math.random()}`,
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

      setObjectives({ ...sim.objectives });
      setDefenses([...sim.defenses]);
      setAttacks([...sim.attacks]);
      setSignals([...sim.signals]);
      setEnergy(sim.energy);

      if (sim.objectives.CORE.captured) {
        clearSpawns();
        setStatus('LOST');
      } else if (sim.pendingSpawns === 0 && sim.attacks.length === 0) {
        clearSpawns();
        setStatus('WON');
        soundFx.playVictory();
        onWaveCompleted(wave.waveNumber, wave.rewardCredits)
          .then(() => {
            setRewardMessage(`+${wave.rewardCredits} crédits, +8 correctifs et +35 XP ajoutés à votre profil.`);
          })
          .catch(() => {});
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [status, wave, onWaveCompleted]);

  const handleSelectSlot = (slotId: string) => {
    if (status !== 'RUNNING') return;
    const card = getCardById(selectedCardId);
    if (!card) return;
    const sim = simRef.current;
    if (sim.energy < card.cost) return;
    const slot = MAP_DEFINITIONS.lycee.slots.find((s) => s.id === slotId);
    if (!slot) return;

    if (card.id === 'def_backup') {
      sim.energy -= card.cost;
      for (const obj of Object.values(sim.objectives)) {
        if (!obj.captured) {
          obj.hp = Math.min(obj.maxHp, obj.hp + 140);
          obj.shieldUntil = Date.now() + 5000;
        }
      }
      soundFx.playDeploy('DEFENSE');
      setEnergy(sim.energy);
      return;
    }

    if (sim.defenses.some((d) => d.slotId === slotId)) return;

    sim.energy -= card.cost;
    sim.defenses.push({
      instanceId: `tdef_${Date.now()}_${Math.random()}`,
      cardId: card.id,
      slotId: slot.id,
      ownerId: 'player',
      gx: slot.gx,
      gy: slot.gy,
      hp: card.stats.hp,
      maxHp: card.stats.hp,
      lastFireAt: 0,
      stunnedUntil: 0,
      levelBoost: 0,
    });
    soundFx.playDeploy('DEFENSE');
    setDefenses([...sim.defenses]);
    setEnergy(sim.energy);
  };

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 pb-24 lg:pb-8 flex flex-col gap-3 h-[calc(100dvh-56px)]">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div>
          <div className="text-xs font-mono text-sky-400">
            Survie par Vagues ({waveIdx + 1}/{TUTORIAL_WAVES.length}) · {wave.mitreFocus}
          </div>
          <h1 className="text-base sm:text-lg font-bold text-slate-100 mt-0.5">
            {wave.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            {wave.briefing}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {status === 'BRIEFING' && (
            <button
              type="button"
              onClick={startWave}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs sm:text-sm hover:bg-emerald-400 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Lancer la vague
            </button>
          )}
          <button
            type="button"
            onClick={onExit}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-700 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
          >
            Quitter
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 relative">
        <IsometricArena
          mapId="lycee"
          matrixTheme="green"
          playerSide="DEFENSE"
          phase={status === 'RUNNING' ? 'ASSAULT' : 'LOBBY'}
          selectedCardId={selectedCardId}
          selectedEntryId="N"
          objectives={objectives}
          defenses={defenses}
          attacks={attacks}
          signals={signals}
          onSelectSlot={handleSelectSlot}
          onSelectEntry={() => {}}
        />

        {(status === 'WON' || status === 'LOST') && (
          <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 rounded-2xl">
            <div className="max-w-md w-full bg-slate-900 border border-slate-700 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-lg font-bold text-slate-100">
                {status === 'WON' ? (
                  <Award className="w-5 h-5 text-amber-400" />
                ) : (
                  <Shield className="w-5 h-5 text-rose-400" />
                )}
                {status === 'WON' ? 'Vague maîtrisée' : 'Le Noyau a été compromis'}
              </div>
              <p className="text-sm text-slate-300">
                {status === 'WON'
                  ? rewardMessage ?? `Vous avez protégé le bastion contre cette vague.`
                  : 'Placez vos défenses et votre Usine SOC dès le début de la vague pour intercepter les menaces.'}
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                {status === 'WON' && waveIdx < TUTORIAL_WAVES.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setWaveIdx((i) => i + 1);
                      setStatus('BRIEFING');
                    }}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400"
                  >
                    Vague suivante ({waveIdx + 2}/{TUTORIAL_WAVES.length})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startWave}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Rejouer la vague
                  </button>
                )}
                <button
                  type="button"
                  onClick={onExit}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-700 text-sm text-slate-200 hover:bg-slate-800"
                >
                  Combats
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 shrink-0 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono font-bold tabular-nums text-amber-300">
            Énergie {Math.floor(energy)} / 10
          </span>
          <span className="text-slate-400">
            Sélectionnez une carte puis touchez un nœud libre sur la base
          </span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {availableDefCards.map((card) => (
            <CyberCardTile
              key={card.id}
              card={card}
              compact
              selected={selectedCardId === card.id}
              affordable={energy >= card.cost}
              onClick={() => setSelectedCardId(card.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
