import { buildAttackVectorTelemetry, resolveSlotForSector } from '../shared/attackTelemetry.ts';
import {
  evaluateBaseAudit,
  resolveNodeConfig,
  summarizeNodeConfigShort,
} from '../shared/baseAudit.ts';
import {
  CLI_COMMAND_CATALOG,
  MAP_DEFINITIONS,
  OBJECTIVE_COORDS,
  getCardById,
} from '../shared/catalog.ts';
import type {
  ActiveAttackUnit,
  BaseAuditReport,
  CliLogEntry,
  MapId,
  NetworkServicePort,
  ObjectiveTarget,
  PlacedDefense,
  PlayerProfile,
  RuleBreakdownEntry,
  SignalPulse,
  SyslogEvent,
} from '../shared/types.ts';

export interface SimEvent {
  id: string;
  text: string;
  kind: 'ok' | 'warn' | 'crit';
}

export interface SimAttackLog {
  id: string;
  attackInstanceId: string;
  cardId: string;
  cardName: string;
  mitreId: string;
  commandLine: string;
  targetAccess: string;
  targetPort: number;
  targetService: string;
  sector: 'A' | 'B' | 'C' | 'CORE';
  sourceIp: string;
  pid: number;
  recommendedCardId: string;
  recommendedSlotId: string;
  parryCommand: string;
  status: 'active' | 'blocked_module' | 'countered_cli' | 'breached';
  resolvedDetail: string;
  timestamp: number;
}

export interface PendingSimSpawn {
  spawnAtOffsetMs: number;
  cardId: string;
  entryId: 'N' | 'E' | 'S' | 'W';
  spawned: boolean;
}

export interface BaseDefenseSimState {
  startedAt: number;
  elapsedMs: number;
  durationMs: number;
  objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget>;
  defenses: PlacedDefense[];
  attacks: ActiveAttackUnit[];
  signals: SignalPulse[];
  pendingSpawns: PendingSimSpawn[];
  networkPorts: NetworkServicePort[];
  blockedIps: string[];
  cliLogs: CliLogEntry[];
  attackLogs: SimAttackLog[];
  totalThreats: number;
  threatsNeutralized: number;
  cliParriesCount: number;
  moduleBlocksCount: number;
  damageBySector: Record<'A' | 'B' | 'C' | 'CORE', number>;
  availabilityScore: number;
  baseAudit: BaseAuditReport;
  events: SimEvent[];
  finished: boolean;
  victory: boolean;
}

export interface BaseDefenseSimSummary {
  victory: boolean;
  coreIntegrityPct: number;
  availabilityScore: number;
  sectorsLost: string[];
  threatsNeutralized: number;
  totalThreats: number;
  cliParriesCount: number;
  moduleBlocksCount: number;
  weakestSector: { id: 'A' | 'B' | 'C' | 'CORE'; label: string; damage: number } | null;
  recommendedSlotId: string;
  recommendedCardId: string;
  recommendation: string;
  exposedLogs: SimAttackLog[];
  ruleBreakdown: RuleBreakdownEntry[];
}

const SIM_ATTACKER_IPS = [
  '198.51.100.44',
  '203.0.113.18',
  '192.0.2.77',
  '198.51.100.92',
];

const VALID_PATCH_SERVICES = new Set([
  'http', 'https', 'nginx', 'web', 'ssh', 'openssh', 'mysql', 'sql', 'smb', 'samba', 'mail', 'smtp', 'reverse-shell',
  '80', '22', '443', '3306', '445', 'a', 'b', 'c', 'core',
]);
const LEGIT_IPS = new Set(['10.10.0.5', '8.8.8.8', '10.10.1.10', '10.10.2.20', '10.10.3.30', '10.10.99.1']);
const LEGIT_PIDS = new Set([1, 1021, 1402]);

function buildSimPorts(mapId: MapId, defenses: PlacedDefense[]): NetworkServicePort[] {
  const mapDef = MAP_DEFINITIONS[mapId];
  const hasWaf = defenses.some((d) => d.cardId === 'def_waf' && d.config?.wafMode !== 'detect');
  const hasStrictFw = defenses.some(
    (d) =>
      d.cardId === 'def_firewall' &&
      (d.config?.fwPolicy === 'strict' || (d.config?.blockedPorts ?? []).includes(22)),
  );
  const fwBlocks3306 = defenses.some(
    (d) =>
      d.cardId === 'def_firewall' &&
      ((d.config?.blockedPorts ?? []).includes(3306) || d.config?.fwPolicy === 'strict'),
  );
  const fwBlocks445 = defenses.some(
    (d) =>
      d.cardId === 'def_firewall' &&
      ((d.config?.blockedPorts ?? []).includes(445) || d.config?.fwPolicy === 'strict'),
  );
  const hasMfa = defenses.some((d) => d.cardId === 'def_mfa');
  const hasVlanC = defenses.some(
    (d) => d.cardId === 'def_vlan' && (d.config?.isolatedSectors ?? []).includes('C'),
  );
  const hasVlanCore = defenses.some(
    (d) => d.cardId === 'def_vlan' && (d.config?.isolatedSectors ?? []).includes('CORE'),
  );

  return [
    {
      port: 80,
      protocol: 'tcp',
      service: 'http',
      sector: 'A',
      ip: '10.10.1.10',
      vulnerable: !hasWaf,
      banner: hasWaf
        ? `WAF filtrant actif (${mapDef.sectorLabels.pointA})`
        : `nginx/1.18 (${mapDef.sectorLabels.pointA} · sans WAF filtrant)`,
    },
    {
      port: 22,
      protocol: 'tcp',
      service: 'ssh',
      sector: 'B',
      ip: '10.10.2.20',
      vulnerable: !hasMfa && !hasStrictFw,
      banner: hasMfa
        ? `OpenSSH MFA (${mapDef.sectorLabels.pointB})`
        : hasStrictFw
          ? `OpenSSH filtré Pare-feu (${mapDef.sectorLabels.pointB})`
          : `OpenSSH 7.9 (${mapDef.sectorLabels.pointB} · mot de passe exposé)`,
    },
    {
      port: 3306,
      protocol: 'tcp',
      service: 'mysql',
      sector: 'C',
      ip: '10.10.3.30',
      vulnerable: !(hasVlanC || fwBlocks3306),
      banner:
        hasVlanC || fwBlocks3306
          ? `MySQL isolé/filtré (${mapDef.sectorLabels.pointC})`
          : `MySQL 5.7 (${mapDef.sectorLabels.pointC} · exposé)`,
    },
    {
      port: 445,
      protocol: 'tcp',
      service: 'smb',
      sector: 'CORE',
      ip: '10.10.99.1',
      vulnerable: !(hasVlanCore || fwBlocks445),
      banner:
        hasVlanCore || fwBlocks445
          ? `SMB segmenté (${mapDef.sectorLabels.core})`
          : `SMB v2 (${mapDef.sectorLabels.core} · pivot possible)`,
    },
  ];
}

export function createBaseDefenseSimState(profile: PlayerProfile): BaseDefenseSimState {
  const { baseLayout } = profile;
  const mapDef = MAP_DEFINITIONS[baseLayout.mapId];
  const now = Date.now();
  const coreMaxHp = 500 + (baseLayout.coreLevel - 1) * 120;
  const outerMaxHp = 340 + (baseLayout.coreLevel - 1) * 60;

  const objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> = {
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

  const audit = evaluateBaseAudit(baseLayout);

  const defenses: PlacedDefense[] = baseLayout.buildings
    .map<PlacedDefense | null>((b) => {
      const slot = mapDef.slots.find((s) => s.id === b.slotId);
      const card = getCardById(b.cardId);
      if (!slot || !card) return null;
      const hp = card.stats.hp + (b.level - 1) * 75;
      return {
        instanceId: `sim_def_${b.slotId}`,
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
        config: resolveNodeConfig(b, baseLayout.mapId),
      };
    })
    .filter((d): d is PlacedDefense => d !== null);

  const baseSpawns: Array<{ offset: number; cardId: string; entryId: 'N' | 'E' | 'S' | 'W' }> = [
    { offset: 400, cardId: 'atk_scan', entryId: 'N' },
    { offset: 6800, cardId: 'atk_phishing', entryId: 'E' },
    { offset: 13500, cardId: 'atk_bruteforce', entryId: 'S' },
    { offset: 20500, cardId: 'atk_pivot', entryId: 'W' },
    { offset: 27800, cardId: 'atk_sqli', entryId: 'N' },
    { offset: 35000, cardId: 'atk_powershell', entryId: 'E' },
    { offset: 42500, cardId: 'atk_c2', entryId: 'S' },
    { offset: 50000, cardId: 'atk_ransomware', entryId: 'W' },
  ];

  if (baseLayout.coreLevel >= 2) {
    baseSpawns.push(
      { offset: 56500, cardId: 'atk_cred_dump', entryId: 'N' },
      { offset: 61500, cardId: 'atk_c2', entryId: 'E' },
    );
  }
  if (baseLayout.coreLevel >= 4) {
    baseSpawns.push({ offset: 65000, cardId: 'atk_ddos', entryId: 'S' });
  }

  const pendingSpawns: PendingSimSpawn[] = baseSpawns.map((s) => ({
    spawnAtOffsetMs: s.offset,
    cardId: s.cardId,
    entryId: s.entryId,
    spawned: false,
  }));

  const initialEvents: SimEvent[] = [
    {
      id: 'sim_start',
      text: `Raid simulé lancé (${pendingSpawns.length} vecteurs sur 75s · Sécurité ${audit.securityScore}% · Dispo ${audit.availabilityScore}%).`,
      kind: 'warn',
    },
  ];
  const initialCliLogs: CliLogEntry[] = [
    {
      id: 'sim_cli_intro',
      timestamp: now,
      kind: 'coach',
      text: 'Test de défense SOC (75s). Tapez "tail" ou "ps" pour identifier l\'attaque, puis "iptables", "kill -9 <pid>", "patch <service>" ou "vlan-isolate <secteur>".',
    },
  ];
  if (audit.availabilityScore < 90) {
    const availMsgs = audit.findings
      .filter((f) => f.category === 'availability')
      .map((f) => f.title)
      .slice(0, 2)
      .join(' · ');
    initialEvents.unshift({
      id: 'sim_avail_warn',
      text: `Ruptures de flux détectées (${audit.availabilityScore}% Dispo) : ${availMsgs}`,
      kind: 'crit',
    });
    initialCliLogs.push({
      id: 'sim_avail_cli',
      timestamp: now,
      kind: 'alert',
      text: `[DIC Disponibilité ${audit.availabilityScore}%] Règles trop restrictives en cours : ${availMsgs}. La cadence défensive est ralentie.`,
    });
  }

  return {
    startedAt: now,
    elapsedMs: 0,
    durationMs: 75000,
    objectives,
    defenses,
    attacks: [],
    signals: [],
    pendingSpawns,
    networkPorts: buildSimPorts(baseLayout.mapId, defenses),
    blockedIps: [],
    cliLogs: initialCliLogs,
    attackLogs: [],
    totalThreats: pendingSpawns.length,
    threatsNeutralized: 0,
    cliParriesCount: 0,
    moduleBlocksCount: 0,
    damageBySector: { A: 0, B: 0, C: 0, CORE: 0 },
    availabilityScore: audit.availabilityScore,
    baseAudit: audit,
    events: initialEvents,
    finished: false,
    victory: false,
  };
}

export function stepBaseDefenseSim(
  prev: BaseDefenseSimState,
  dtMs: number,
  mapId: MapId,
): BaseDefenseSimState {
  if (prev.finished) return prev;

  const mapDef = MAP_DEFINITIONS[mapId];
  const elapsedMs = prev.elapsedMs + dtMs;
  const simNow = prev.startedAt + elapsedMs;

  const objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> = {
    A: { ...prev.objectives.A },
    B: { ...prev.objectives.B },
    C: { ...prev.objectives.C },
    CORE: { ...prev.objectives.CORE },
  };
  const defenses = prev.defenses.map((d) => ({ ...d }));
  const attacks = prev.attacks.map((a) => ({ ...a }));
  const signals = prev.signals.filter((s) => simNow - s.createdAt < 750);
  const pendingSpawns = prev.pendingSpawns.map((p) => ({ ...p }));
  const attackLogs = prev.attackLogs.map((l) => ({ ...l }));
  const damageBySector = { ...prev.damageBySector };
  const events = [...prev.events];
  let threatsNeutralized = prev.threatsNeutralized;
  let moduleBlocksCount = prev.moduleBlocksCount;

  const pushEvent = (text: string, kind: SimEvent['kind']) => {
    events.unshift({
      id: `ev_${elapsedMs}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      kind,
    });
    if (events.length > 10) events.length = 10;
  };

  // Spawn pending waves with full command + targeted access telemetry
  for (let i = 0; i < pendingSpawns.length; i++) {
    const sp = pendingSpawns[i];
    if (!sp.spawned && elapsedMs >= sp.spawnAtOffsetMs) {
      sp.spawned = true;
      const entry = mapDef.entries.find((e) => e.id === sp.entryId) ?? mapDef.entries[0];
      const card = getCardById(sp.cardId);
      if (card && entry) {
        const sourceIp = SIM_ATTACKER_IPS[i % SIM_ATTACKER_IPS.length];
        const pid = 4100 + i * 317;
        const sector = entry.targetPreference;
        const instanceId = `sim_atk_${i}_${elapsedMs}`;
        const meta = buildAttackVectorTelemetry({
          cardId: sp.cardId,
          sector,
          mapId,
          sourceIp,
          pid,
        });

        // If player already blocked this attacker IP via iptables during the test
        const alreadyBlocked = prev.blockedIps.includes(sourceIp);
        if (alreadyBlocked) {
          threatsNeutralized += 1;
          attackLogs.unshift({
            id: `alog_${instanceId}`,
            attackInstanceId: instanceId,
            cardId: card.id,
            cardName: card.name,
            mitreId: card.mitreId,
            commandLine: meta.commandLine,
            targetAccess: meta.targetAccess,
            targetPort: meta.targetPort,
            targetService: meta.targetService,
            sector,
            sourceIp,
            pid,
            recommendedCardId: meta.recommendedCardId,
            recommendedSlotId: meta.recommendedSlotId,
            parryCommand: meta.parryCommand,
            status: 'countered_cli',
            resolvedDetail: `Bloqué automatiquement par règle pare-feu (${sourceIp})`,
            timestamp: simNow,
          });
          pushEvent(`Règle CLI a bloqué ${meta.commandLine} (${sourceIp}).`, 'ok');
          continue;
        }

        attacks.push({
          instanceId,
          cardId: sp.cardId,
          ownerId: 'sim_red',
          entryId: entry.id,
          gx: entry.gx,
          gy: entry.gy,
          hp: card.stats.hp,
          maxHp: card.stats.hp,
          speed: card.stats.speed,
          power: card.stats.power,
          targetObjectiveId: sector,
          slowedUntil: 0,
          trappedUntil: 0,
          lastHitAt: 0,
          sourceIp,
          pid,
        });

        const socCoversSector = defenses.some(
          (d) =>
            d.hp > 0 &&
            d.cardId === 'def_telemetry_hub' &&
            (d.config?.socMode === 'deep' || (d.config?.watchSectors ?? []).includes(sector)),
        );

        attackLogs.unshift({
          id: `alog_${instanceId}`,
          attackInstanceId: instanceId,
          cardId: card.id,
          cardName: card.name,
          mitreId: card.mitreId,
          commandLine: socCoversSector
            ? meta.commandLine
            : `${meta.commandLine.split(' ')[0]} [détails masqués · SOC requis sur ${sector}]`,
          targetAccess: meta.targetAccess,
          targetPort: meta.targetPort,
          targetService: meta.targetService,
          sector,
          sourceIp,
          pid,
          recommendedCardId: meta.recommendedCardId,
          recommendedSlotId: meta.recommendedSlotId,
          parryCommand: meta.parryCommand,
          status: 'active',
          resolvedDetail: socCoversSector
            ? 'En progression vers la cible (surveillance SOC active)'
            : `En progression vers ${sector} (visibilité SOC limitée sur ce secteur)`,
          timestamp: simNow,
        });
      }
    }
  }

  // Availability strain slows defensive cadence when legitimate flows are broken
  const availCooldownMult = prev.availabilityScore < 85 ? 1.28 : 1;

  // Defenses act (incorporating configured CLI rules!)
  for (const def of defenses) {
    if (def.hp <= 0 || def.stunnedUntil > simNow) continue;
    const card = getCardById(def.cardId);
    if (!card) continue;
    if (simNow - def.lastFireAt < card.stats.cooldownSec * 1000 * availCooldownMult) continue;

    if (def.cardId === 'def_telemetry_hub') {
      def.lastFireAt = simNow;
      signals.push({
        id: `sig_flow_${def.instanceId}_${simNow}`,
        fromGx: def.gx,
        fromGy: def.gy,
        toGx: objectives.CORE.gx,
        toGy: objectives.CORE.gy,
        kind: 'resource_flow',
        createdAt: simNow,
      });
      continue;
    }

    if (def.cardId === 'def_patch_factory') {
      if (def.config?.patchCadence === 'off') continue;
      const damaged = defenses
        .filter((ally) => ally.hp > 0 && ally.hp < ally.maxHp)
        .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
      if (damaged) {
        def.lastFireAt = simNow;
        const cadenceBonus = def.config?.patchCadence === 'aggressive' ? 10 : 0;
        const healAmt = 22 + def.levelBoost * 10 + cadenceBonus;
        damaged.hp = Math.min(damaged.maxHp, damaged.hp + healAmt);
        signals.push({
          id: `sig_rec_${def.instanceId}_${simNow}`,
          fromGx: def.gx,
          fromGy: def.gy,
          toGx: damaged.gx,
          toGy: damaged.gy,
          kind: 'recovery',
          createdAt: simNow,
        });
      }
      continue;
    }

    let bestTarget: ActiveAttackUnit | null = null;
    let bestDist = card.stats.range + 0.85;
    for (const atk of attacks) {
      if (atk.hp <= 0) continue;
      const d = Math.hypot(atk.gx - def.gx, atk.gy - def.gy);
      if (d <= bestDist) {
        bestDist = d;
        bestTarget = atk;
      }
    }

    if (bestTarget) {
      def.lastFireAt = simNow;
      const isCounter = card.counters.includes(bestTarget.cardId);
      let ruleMult = 1;
      const cfg = def.config;
      const targetSector = (bestTarget.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE') || 'CORE';
      const targetPort =
        bestTarget.cardId === 'atk_sqli'
          ? 3306
          : bestTarget.cardId === 'atk_bruteforce'
            ? 22
            : bestTarget.cardId === 'atk_pivot' || bestTarget.cardId === 'atk_ransomware'
              ? 445
              : 80;

      if (def.cardId === 'def_firewall' && cfg) {
        if ((cfg.blockedPorts ?? []).includes(targetPort) || cfg.fwPolicy === 'strict') {
          ruleMult = 1.35;
        } else if (cfg.fwPolicy === 'permissive') {
          ruleMult = 0.75;
        }
      } else if (def.cardId === 'def_vlan' && cfg) {
        if ((cfg.isolatedSectors ?? []).includes(targetSector)) {
          ruleMult = 1.35;
        } else if ((cfg.isolatedSectors ?? []).length === 0) {
          ruleMult = 0.8;
        }
      } else if (def.cardId === 'def_edr' && cfg) {
        if (cfg.edrMode === 'strict') ruleMult += 0.25;
        if (cfg.edrMode === 'monitor') ruleMult = 0.65;
        if (
          cfg.blockUnsignedScripts &&
          (bestTarget.cardId === 'atk_powershell' || bestTarget.cardId === 'atk_malware')
        ) {
          ruleMult += 0.25;
        }
      } else if (def.cardId === 'def_waf' && cfg) {
        ruleMult = cfg.wafMode === 'strict' ? 1.35 : cfg.wafMode === 'detect' ? 0.65 : 1.05;
      } else if (def.cardId === 'def_ids' && cfg) {
        ruleMult = cfg.idsThreshold === 'high' ? 1.25 : cfg.idsThreshold === 'low' ? 0.8 : 1;
      } else if (def.cardId === 'def_mfa' && cfg) {
        ruleMult = cfg.mfaScope === 'all' ? 1.25 : 1;
      } else if (def.cardId === 'def_pam' && cfg) {
        ruleMult = cfg.pamMode === 'jit' ? 1.25 : 1;
      }

      const dmg = Math.round(
        card.stats.power * (1 + def.levelBoost * 0.25) * (isCounter ? 1.45 : 1) * ruleMult,
      );
      bestTarget.hp -= dmg;

      if (def.cardId === 'def_honeypot') {
        const extraTrap = (cfg?.decoyPorts ?? []).includes(targetPort) ? 900 : 0;
        bestTarget.trappedUntil = Math.max(bestTarget.trappedUntil, simNow + 1100 + extraTrap);
      } else if (def.cardId === 'def_vlan') {
        const extraSlow = (cfg?.isolatedSectors ?? []).includes(targetSector) ? 700 : 0;
        bestTarget.slowedUntil = Math.max(bestTarget.slowedUntil, simNow + 1100 + extraSlow);
      }

      signals.push({
        id: `sig_def_${def.instanceId}_${simNow}`,
        fromGx: def.gx,
        fromGy: def.gy,
        toGx: bestTarget.gx,
        toGy: bestTarget.gy,
        kind:
          def.cardId === 'def_ids' || def.cardId === 'def_honeypot'
            ? 'alert_signal'
            : 'defense_beam',
        createdAt: simNow,
      });

      if (bestTarget.hp <= 0) {
        threatsNeutralized += 1;
        moduleBlocksCount += 1;
        const atkCard = getCardById(bestTarget.cardId);
        const logIdx = attackLogs.findIndex(
          (l) => l.attackInstanceId === bestTarget!.instanceId,
        );
        if (logIdx !== -1) {
          attackLogs[logIdx] = {
            ...attackLogs[logIdx],
            status: 'blocked_module',
            resolvedDetail: `Bloqué par ${card.shortName} (${def.slotId.toUpperCase()}) · ${cfg ? summarizeNodeConfigShort(def.cardId, cfg) : 'règle active'}`,
          };
        }
        pushEvent(
          `${card.shortName} (${def.slotId.toUpperCase()}) a bloqué ${atkCard?.shortName ?? 'menace'}.`,
          'ok',
        );
      }
    }
  }

  // Attackers move & strike
  const dtSec = dtMs / 1000;
  for (const atk of attacks) {
    if (atk.hp <= 0) continue;
    const atkCard = getCardById(atk.cardId);
    const cooldownMs = (atkCard?.stats.cooldownSec ?? 1.0) * 1000;

    let targetKey = (atk.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE') || 'CORE';
    if (objectives[targetKey]?.captured) {
      targetKey = 'CORE';
      atk.targetObjectiveId = 'CORE';
    }
    const targetObj = objectives[targetKey] ?? objectives.CORE;
    const shielded = targetObj.shieldUntil > simNow;

    const nearbyDef = defenses.find(
      (d) => d.hp > 0 && Math.hypot(d.gx - atk.gx, d.gy - atk.gy) <= 1.45,
    );

    const distToObj = Math.hypot(targetObj.gx - atk.gx, targetObj.gy - atk.gy);
    const strikeRange = Math.max(1.3, atkCard?.stats.range ?? 1.4);

    if (nearbyDef && simNow - atk.lastHitAt >= cooldownMs) {
      atk.lastHitAt = simNow;
      nearbyDef.hp = Math.max(0, nearbyDef.hp - Math.round(atk.power * 0.8));
      signals.push({
        id: `sig_atk_def_${atk.instanceId}_${simNow}`,
        fromGx: atk.gx,
        fromGy: atk.gy,
        toGx: nearbyDef.gx,
        toGy: nearbyDef.gy,
        kind: 'attack_strike',
        createdAt: simNow,
      });
      if (nearbyDef.hp === 0) {
        const dc = getCardById(nearbyDef.cardId);
        pushEvent(
          `${dc?.shortName ?? 'Module'} (${nearbyDef.slotId.toUpperCase()}) neutralisé !`,
          'warn',
        );
      }
    } else if (distToObj <= strikeRange) {
      if (simNow - atk.lastHitAt >= cooldownMs) {
        atk.lastHitAt = simNow;
        const dmg = Math.round(atk.power * (shielded ? 0.35 : 0.95));
        targetObj.hp = Math.max(0, targetObj.hp - dmg);
        damageBySector[targetKey] += dmg;
        signals.push({
          id: `sig_atk_obj_${atk.instanceId}_${simNow}`,
          fromGx: atk.gx,
          fromGy: atk.gy,
          toGx: targetObj.gx,
          toGy: targetObj.gy,
          kind: 'attack_strike',
          createdAt: simNow,
        });

        const logIdx = attackLogs.findIndex((l) => l.attackInstanceId === atk.instanceId);
        if (logIdx !== -1 && attackLogs[logIdx].status === 'active') {
          attackLogs[logIdx] = {
            ...attackLogs[logIdx],
            status: 'breached',
            resolvedDetail: `Frappe l’accès ${attackLogs[logIdx].targetPort}/${attackLogs[logIdx].targetService} (-${dmg} PV)`,
          };
        }

        if (targetObj.hp === 0 && !targetObj.captured) {
          targetObj.captured = true;
          pushEvent(`Brèche détectée sur ${targetObj.label} !`, 'crit');
        }
      }
    } else if (atk.trappedUntil <= simNow) {
      const slowFactor = atk.slowedUntil > simNow ? 0.55 : 1;
      const step = atk.speed * dtSec * 0.95 * slowFactor;
      const dx = targetObj.gx - atk.gx;
      const dy = targetObj.gy - atk.gy;
      const norm = Math.max(0.001, Math.hypot(dx, dy));
      atk.gx += (dx / norm) * Math.min(step, norm);
      atk.gy += (dy / norm) * Math.min(step, norm);
    }
  }

  const aliveAttacks = attacks.filter((a) => a.hp > 0);
  const aliveDefenses = defenses.filter((d) => d.hp > 0);
  const allSpawned = pendingSpawns.every((p) => p.spawned);

  let finished = false;
  let victory = false;
  if (objectives.CORE.captured) {
    finished = true;
    victory = false;
  } else if (allSpawned && aliveAttacks.length === 0) {
    finished = true;
    victory = true;
  } else if (elapsedMs >= prev.durationMs) {
    finished = true;
    victory = !objectives.CORE.captured;
  }

  return {
    ...prev,
    elapsedMs,
    objectives,
    defenses: aliveDefenses,
    attacks: aliveAttacks,
    signals,
    pendingSpawns,
    attackLogs,
    threatsNeutralized,
    moduleBlocksCount,
    damageBySector,
    events,
    finished,
    victory,
  };
}

const CLI_ALIASES: Record<string, string> = {
  logs: 'tail',
  netstat: 'ss',
  apt: 'patch',
  'apt-upgrade': 'patch',
  vconfig: 'vlan-isolate',
};

function makeCliEntry(kind: CliLogEntry['kind'], text: string, mitreId?: string): CliLogEntry {
  return {
    id: `sim_cli_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    kind,
    text,
    mitreId,
  };
}

export function executeBaseSimCliCommand(
  prev: BaseDefenseSimState,
  rawCommand: string,
): BaseDefenseSimState {
  const clean = rawCommand.trim().slice(0, 240);
  if (!clean) return prev;

  const tokens = clean.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^['"]|['"]$/g, '')) ?? [];
  const rawVerb = (tokens[0] ?? '').toLowerCase();
  const cmd = CLI_ALIASES[rawVerb] ?? rawVerb;
  const args = tokens.slice(1);
  const simNow = prev.startedAt + prev.elapsedMs;

  const cmdEntry = makeCliEntry('command', clean);

  if (cmd === 'clear') {
    return { ...prev, cliLogs: [] };
  }

  if (cmd === 'help') {
    const allowed = CLI_COMMAND_CATALOG.filter((c) => c.role === 'BOTH' || c.role === 'DEFENSE');
    const txt = allowed.map((c) => `${c.syntax.padEnd(34, ' ')} ${c.description}`).join('\n');
    return {
      ...prev,
      cliLogs: [...prev.cliLogs, cmdEntry, makeCliEntry('stdout', txt)].slice(-32),
    };
  }

  if (cmd === 'tail' || cmd === 'grep') {
    const needle = cmd === 'grep' ? (args[0] ?? '').toLowerCase() : '';
    const list = prev.attackLogs.filter(
      (l) =>
        !needle ||
        needle.startsWith('/') ||
        l.commandLine.toLowerCase().includes(needle) ||
        l.sourceIp.includes(needle) ||
        l.targetService.toLowerCase().includes(needle),
    );
    const out =
      list.length > 0
        ? list
            .slice(0, 6)
            .map(
              (l) =>
                `[${l.mitreId}] src=${l.sourceIp} pid=${l.pid} accès=${l.targetPort}/${l.targetService} sec=${l.sector} · cmd="${l.commandLine}"`,
            )
            .join('\n')
        : 'Aucune attaque active ou journalisée pour le moment.';
    return {
      ...prev,
      cliLogs: [...prev.cliLogs, cmdEntry, makeCliEntry('stdout', out, 'M1047')].slice(-32),
    };
  }

  if (cmd === 'ss') {
    const portLines = prev.networkPorts.map(
      (p) =>
        `${p.protocol.toUpperCase()}  ${p.hardBlocked ? 'DROP  ' : 'LISTEN'}  ${p.ip}:${String(p.port).padEnd(5, ' ')} ${p.service} (${p.sector})`,
    );
    const atkLines = prev.attacks.map(
      (a) =>
        `TCP  ESTAB   ${a.sourceIp ?? '198.51.100.44'}:4444 -> ${a.targetObjectiveId} (PID ${a.pid ?? 4100})`,
    );
    return {
      ...prev,
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('stdout', [...portLines, ...atkLines].join('\n'), 'M1031'),
      ].slice(-32),
    };
  }

  if (cmd === 'ps') {
    const base = [
      'root         1  0.0  0.1 /sbin/init',
      'www-data  1021  0.1  0.4 nginx: worker process',
      'mysql     1402  0.5  2.1 /usr/sbin/mysqld',
    ];
    const atkProcs = prev.attacks.map(
      (a) =>
        `svc-net   ${String(a.pid ?? 4100).padStart(4, ' ')} 21.5 3.1 /tmp/.kworker_sync --beacon ${a.sourceIp ?? '198.51.100.44'} -> ${a.targetObjectiveId}`,
    );
    return {
      ...prev,
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('stdout', `USER       PID  %CPU %MEM COMMAND\n${[...base, ...atkProcs].join('\n')}`, 'M1040'),
      ].slice(-32),
    };
  }

  const attacks = prev.attacks.map((a) => ({ ...a }));
  const attackLogs = prev.attackLogs.map((l) => ({ ...l }));
  const networkPorts = prev.networkPorts.map((p) => ({ ...p }));
  const objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> = {
    A: { ...prev.objectives.A },
    B: { ...prev.objectives.B },
    C: { ...prev.objectives.C },
    CORE: { ...prev.objectives.CORE },
  };
  const blockedIps = [...prev.blockedIps];
  const signals = [...prev.signals];
  const events = [...prev.events];
  let threatsNeutralized = prev.threatsNeutralized;
  let cliParriesCount = prev.cliParriesCount;
  let availabilityScore = prev.availabilityScore;

  if (cmd === 'iptables' || cmd === 'ufw') {
    const ipMatch = args.join(' ').match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0];
    const portToken = args.find((a) => /^\d{2,5}$/.test(a));
    if (!ipMatch && !portToken) {
      return {
        ...prev,
        cliLogs: [
          ...prev.cliLogs,
          cmdEntry,
          makeCliEntry('stderr', 'Précisez une IP ou un port : ex. iptables -A INPUT -s 198.51.100.44 -j DROP'),
        ].slice(-32),
      };
    }

    if (ipMatch && LEGIT_IPS.has(ipMatch)) {
      availabilityScore = Math.max(0, availabilityScore - 30);
      events.unshift({
        id: `ev_fp_${simNow}`,
        text: `Faux positif : l'IP légitime ${ipMatch} a été bloquée (-30% Disponibilité).`,
        kind: 'crit',
      });
      return {
        ...prev,
        availabilityScore,
        events: events.slice(0, 10),
        cliLogs: [
          ...prev.cliLogs,
          cmdEntry,
          makeCliEntry('alert', `[DISPONIBILITÉ -30%] ${ipMatch} est une adresse légitime interne/DNS ! Ne la bloquez pas.`),
        ].slice(-32),
      };
    }

    let neutralizedNow = 0;
    if (ipMatch) {
      if (!blockedIps.includes(ipMatch)) blockedIps.push(ipMatch);
      for (const atk of attacks) {
        if (atk.hp > 0 && atk.sourceIp === ipMatch) {
          atk.hp = 0;
          neutralizedNow += 1;
          signals.push({
            id: `sig_cli_ip_${simNow}_${atk.instanceId}`,
            fromGx: 6,
            fromGy: 6,
            toGx: atk.gx,
            toGy: atk.gy,
            kind: 'defense_beam',
            createdAt: simNow,
          });
        }
      }
      for (let i = 0; i < attackLogs.length; i++) {
        if (attackLogs[i].sourceIp === ipMatch && (attackLogs[i].status === 'active' || attackLogs[i].status === 'breached')) {
          attackLogs[i].status = 'countered_cli';
          attackLogs[i].resolvedDetail = `IP ${ipMatch} bloquée via pare-feu CLI`;
        }
      }
    }
    if (portToken) {
      const portNum = Number(portToken);
      for (const p of networkPorts) {
        if (p.port === portNum) {
          p.hardBlocked = true;
          p.vulnerable = false;
        }
      }
    }

    threatsNeutralized += neutralizedNow;
    cliParriesCount += 1;
    events.unshift({
      id: `ev_cli_${simNow}`,
      text: `Parade CLI : règle pare-feu appliquée (${ipMatch ?? `port ${portToken}`}) — ${neutralizedNow} menace(s) stoppée(s).`,
      kind: 'ok',
    });

    return {
      ...prev,
      attacks: attacks.filter((a) => a.hp > 0),
      attackLogs,
      networkPorts,
      blockedIps,
      signals,
      threatsNeutralized,
      cliParriesCount,
      events: events.slice(0, 10),
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry(
          'success',
          `[M1037] Trafic ${ipMatch ?? `port ${portToken}`} bloqué en direct (${neutralizedNow} vecteur(s) neutralisé(s)).`,
          'M1037',
        ),
      ].slice(-32),
    };
  }

  if (cmd === 'kill') {
    const pidToken = args.find((a) => /^\d{1,6}$/.test(a));
    if (!pidToken) {
      return {
        ...prev,
        cliLogs: [...prev.cliLogs, cmdEntry, makeCliEntry('stderr', 'Usage : kill -9 <PID_NUMERIQUE>')].slice(-32),
      };
    }
    const pidNum = Number(pidToken);
    if (LEGIT_PIDS.has(pidNum)) {
      availabilityScore = Math.max(0, availabilityScore - 35);
      events.unshift({
        id: `ev_kill_fp_${simNow}`,
        text: `Service critique PID ${pidNum} interrompu (-35% Disponibilité) !`,
        kind: 'crit',
      });
      return {
        ...prev,
        availabilityScore,
        events: events.slice(0, 10),
        cliLogs: [
          ...prev.cliLogs,
          cmdEntry,
          makeCliEntry('alert', `[DISPONIBILITÉ -35%] PID ${pidNum} est un service légitime critique !`),
        ].slice(-32),
      };
    }
    let killed = 0;
    for (const atk of attacks) {
      if (atk.hp > 0 && atk.pid === pidNum) {
        atk.hp = 0;
        killed += 1;
        signals.push({
          id: `sig_cli_kill_${simNow}_${atk.instanceId}`,
          fromGx: 6,
          fromGy: 6,
          toGx: atk.gx,
          toGy: atk.gy,
          kind: 'defense_beam',
          createdAt: simNow,
        });
      }
    }
    for (let i = 0; i < attackLogs.length; i++) {
      if (attackLogs[i].pid === pidNum && (attackLogs[i].status === 'active' || attackLogs[i].status === 'breached')) {
        attackLogs[i].status = 'countered_cli';
        attackLogs[i].resolvedDetail = `Processus PID ${pidNum} stoppé par kill -9`;
      }
    }
    threatsNeutralized += killed;
    cliParriesCount += 1;
    events.unshift({
      id: `ev_kill_${simNow}`,
      text: `Parade CLI : kill -9 ${pidNum} (${killed} charge stoppée).`,
      kind: 'ok',
    });

    return {
      ...prev,
      attacks: attacks.filter((a) => a.hp > 0),
      attackLogs,
      signals,
      threatsNeutralized,
      cliParriesCount,
      events: events.slice(0, 10),
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('success', `[M1040] Processus PID ${pidNum} terminé (${killed} menace(s) arrêtée(s)).`, 'M1040'),
      ].slice(-32),
    };
  }

  if (cmd === 'patch') {
    const target = args[0]?.trim().toLowerCase();
    if (!target || !VALID_PATCH_SERVICES.has(target)) {
      return {
        ...prev,
        cliLogs: [
          ...prev.cliLogs,
          cmdEntry,
          makeCliEntry(
            'stderr',
            target
              ? `apt/patch: service "${target}" introuvable. Services disponibles : http, ssh, mysql, smb, mail.`
              : 'Usage : patch <service>',
          ),
        ].slice(-32),
      };
    }
    let patchedCount = 0;
    for (const p of networkPorts) {
      if (
        p.service.toLowerCase().includes(target) ||
        String(p.port) === target ||
        p.sector.toLowerCase() === target
      ) {
        p.vulnerable = false;
        p.hardBlocked = true;
        patchedCount += 1;
      }
    }
    for (let i = 0; i < attackLogs.length; i++) {
      const l = attackLogs[i];
      if (
        (l.targetService.toLowerCase().includes(target) || String(l.targetPort) === target) &&
        l.status === 'active'
      ) {
        const unit = attacks.find((a) => a.instanceId === l.attackInstanceId);
        if (unit && unit.hp > 0) {
          unit.hp = Math.max(0, unit.hp - 120);
          if (unit.hp === 0) {
            threatsNeutralized += 1;
            l.status = 'countered_cli';
            l.resolvedDetail = `Surface ${target} patchée en direct`;
          }
        }
      }
    }
    cliParriesCount += 1;
    events.unshift({
      id: `ev_patch_${simNow}`,
      text: `Correctif CLI déployé sur ${target} (${patchedCount} port(s) durci(s)).`,
      kind: 'ok',
    });

    return {
      ...prev,
      attacks: attacks.filter((a) => a.hp > 0),
      attackLogs,
      networkPorts,
      threatsNeutralized,
      cliParriesCount,
      events: events.slice(0, 10),
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('success', `[M1051] Service "${target}" patché et durci contre les exploits.`, 'M1051'),
      ].slice(-32),
    };
  }

  if (cmd === 'vlan-isolate') {
    const secArg = args.find((a) => ['A', 'B', 'C', 'CORE'].includes(a.toUpperCase()))?.toUpperCase() as
      | 'A'
      | 'B'
      | 'C'
      | 'CORE'
      | undefined;
    if (!secArg) {
      return {
        ...prev,
        cliLogs: [...prev.cliLogs, cmdEntry, makeCliEntry('stderr', 'Usage : vlan-isolate <Secteur: A|B|C>')].slice(-32),
      };
    }
    const sector = secArg;
    if (sector === 'CORE') {
      availabilityScore = Math.max(0, availabilityScore - 35);
      events.unshift({
        id: `ev_vlan_core_${simNow}`,
        text: 'Alerte : isoler CORE coupe tous les services NovaCorp (-35% Disponibilité) !',
        kind: 'crit',
      });
    }
    objectives[sector].shieldUntil = simNow + 8000;
    for (const atk of attacks) {
      if (atk.targetObjectiveId === sector) {
        atk.slowedUntil = simNow + 6000;
        atk.hp = Math.max(0, atk.hp - 75);
        if (atk.hp === 0) {
          threatsNeutralized += 1;
          const logIdx = attackLogs.findIndex((l) => l.attackInstanceId === atk.instanceId);
          if (logIdx !== -1) {
            attackLogs[logIdx].status = 'countered_cli';
            attackLogs[logIdx].resolvedDetail = `Bloqué par isolation VLAN ${sector}`;
          }
        }
      }
    }
    cliParriesCount += 1;
    events.unshift({
      id: `ev_vlan_${simNow}`,
      text: `Secteur ${sector} isolé par VLAN (bouclier actif + ralentissement).`,
      kind: 'ok',
    });

    return {
      ...prev,
      attacks: attacks.filter((a) => a.hp > 0),
      attackLogs,
      objectives,
      availabilityScore,
      threatsNeutralized,
      cliParriesCount,
      events: events.slice(0, 10),
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('success', `[M1030] Secteur ${sector} isolé par VLAN strict.`, 'M1030'),
      ].slice(-32),
    };
  }

  if (cmd === 'restore-backup') {
    const secArg = args.find((a) => ['A', 'B', 'C', 'CORE'].includes(a.toUpperCase()))?.toUpperCase() as
      | 'A'
      | 'B'
      | 'C'
      | 'CORE'
      | undefined;
    if (!secArg) {
      return {
        ...prev,
        cliLogs: [...prev.cliLogs, cmdEntry, makeCliEntry('stderr', 'Usage : restore-backup <Secteur: A|B|C|CORE>')].slice(-32),
      };
    }
    const sector = secArg;
    const obj = objectives[sector];
    if (!obj.captured) {
      obj.hp = Math.min(obj.maxHp, obj.hp + Math.round(obj.maxHp * 0.25));
      obj.shieldUntil = simNow + 6000;
      signals.push({
        id: `sig_restore_${simNow}`,
        fromGx: 6,
        fromGy: 6,
        toGx: obj.gx,
        toGy: obj.gy,
        kind: 'recovery',
        createdAt: simNow,
      });
    }
    cliParriesCount += 1;
    events.unshift({
      id: `ev_restore_${simNow}`,
      text: `Sauvegarde immuable restaurée sur ${sector}.`,
      kind: 'ok',
    });

    return {
      ...prev,
      objectives,
      signals,
      cliParriesCount,
      events: events.slice(0, 10),
      cliLogs: [
        ...prev.cliLogs,
        cmdEntry,
        makeCliEntry('success', `[M1053] Intégrité de ${sector} restaurée (+25% PV + bouclier).`, 'M1053'),
      ].slice(-32),
    };
  }

  return {
    ...prev,
    cliLogs: [
      ...prev.cliLogs,
      cmdEntry,
      makeCliEntry('stderr', `Commande défensive non reconnue : "${clean}". Tapez "help" pour la liste.`),
    ].slice(-32),
  };
}

export function summarizeBaseDefenseSim(
  sim: BaseDefenseSimState,
  mapId: MapId,
): BaseDefenseSimSummary {
  const mapDef = MAP_DEFINITIONS[mapId];
  const coreIntegrityPct = Math.max(
    0,
    Math.round((sim.objectives.CORE.hp / Math.max(1, sim.objectives.CORE.maxHp)) * 100),
  );
  const sectorsLost = (['A', 'B', 'C', 'CORE'] as const)
    .filter((k) => sim.objectives[k].captured)
    .map((k) => sim.objectives[k].label);

  let weakest: BaseDefenseSimSummary['weakestSector'] = null;
  for (const k of ['A', 'B', 'C', 'CORE'] as const) {
    const dmg = sim.damageBySector[k];
    if (dmg > 0 && (!weakest || dmg > weakest.damage)) {
      const label =
        k === 'A'
          ? mapDef.sectorLabels.pointA
          : k === 'B'
            ? mapDef.sectorLabels.pointB
            : k === 'C'
              ? mapDef.sectorLabels.pointC
              : mapDef.sectorLabels.core;
      weakest = { id: k, label, damage: dmg };
    }
  }

  const exposedLogs = sim.attackLogs.filter(
    (l) => l.status === 'breached' || l.status === 'active',
  );
  const topExposed = exposedLogs[0];
  const defaultSlot = resolveSlotForSector(mapId, weakest?.id ?? 'B').id;
  const recommendedSlotId = topExposed?.recommendedSlotId ?? defaultSlot;
  const recommendedCardId =
    topExposed?.recommendedCardId ??
    (weakest?.id === 'A'
      ? 'def_waf'
      : weakest?.id === 'B'
        ? 'def_edr'
        : weakest?.id === 'C'
          ? 'def_vlan'
          : 'def_firewall');

  let recommendation =
    'Excellente couverture ! Votre disposition et vos parades ont contenu les vecteurs combinés.';
  if (!sim.victory) {
    recommendation =
      'Le Noyau a cédé : renforcez le nœud vulnérable avec Segmentation VLAN, WAF ou Pare-feu Périmètre.';
  } else if (weakest) {
    const cardName = getCardById(recommendedCardId)?.name ?? 'Pare-feu';
    recommendation = `Le secteur ${weakest.label} a subi le plus d'attaques : renforcez le nœud ${recommendedSlotId.toUpperCase()} avec ${cardName}.`;
  }

  const ruleBreakdown: RuleBreakdownEntry[] = [];
  for (const log of sim.attackLogs) {
    if (log.status === 'blocked_module' || log.status === 'countered_cli') {
      ruleBreakdown.push({
        id: `sim_rb_ok_${log.id}`,
        outcome: 'effective',
        slotId: log.recommendedSlotId,
        moduleName: log.status === 'countered_cli' ? 'Parade Terminal SOC' : `Module ${log.recommendedSlotId.toUpperCase()}`,
        ruleSummary: log.resolvedDetail,
        attackOrFlow: `${log.cardName} (${log.targetAccess})`,
        mitreId: log.mitreId,
        explanation: `Vecteur intercepté avant compromission durable du secteur ${log.sector}.`,
      });
    } else if (log.status === 'breached') {
      const matchingFinding = sim.baseAudit.findings.find(
        (f) => f.sector === log.sector && f.category === 'exposure',
      );
      ruleBreakdown.push({
        id: `sim_rb_fail_${log.id}`,
        outcome: 'breached',
        slotId: matchingFinding?.slotId ?? log.recommendedSlotId,
        moduleName: `Exposition Secteur ${log.sector}`,
        ruleSummary: matchingFinding?.title ?? `Accès ${log.targetPort}/${log.targetService} insuffisamment filtré`,
        attackOrFlow: `${log.cardName} (${log.commandLine})`,
        mitreId: log.mitreId,
        explanation:
          matchingFinding?.detail ??
          `Le vecteur ${log.cardName} a atteint ${log.targetAccess}. Renforcez ou durcissez le switch ${log.recommendedSlotId.toUpperCase()}.`,
        recommendedCommand: matchingFinding?.suggestedCommand ?? log.parryCommand,
      });
    }
  }

  for (const f of sim.baseAudit.findings.filter((item) => item.category === 'availability')) {
    ruleBreakdown.push({
      id: `sim_rb_avail_${f.id}`,
      outcome: 'availability_issue',
      slotId: f.slotId,
      moduleName: f.slotId ? `Switch ${f.slotId.toUpperCase()}` : 'Flux Métier',
      ruleSummary: f.title,
      attackOrFlow: 'Disponibilité DIC',
      explanation: f.detail,
      recommendedCommand: f.suggestedCommand,
    });
  }

  return {
    victory: sim.victory,
    coreIntegrityPct,
    availabilityScore: sim.availabilityScore,
    sectorsLost,
    threatsNeutralized: sim.threatsNeutralized,
    totalThreats: sim.totalThreats,
    cliParriesCount: sim.cliParriesCount,
    moduleBlocksCount: sim.moduleBlocksCount,
    weakestSector: weakest,
    recommendedSlotId,
    recommendedCardId,
    recommendation,
    exposedLogs,
    ruleBreakdown,
  };
}

export function buildSyslogSnapshotForCoach(sim: BaseDefenseSimState): string[] {
  return sim.attackLogs.slice(0, 5).map(
    (l) =>
      `[${l.mitreId}] src=${l.sourceIp} pid=${l.pid} ${l.targetAccess} cmd="${l.commandLine}"`,
  );
}

// Keep unused import check clean if SyslogEvent is referenced externally
export type { SyslogEvent };
