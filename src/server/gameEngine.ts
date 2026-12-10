import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { buildAttackVectorTelemetry } from '../shared/attackTelemetry.ts';
import {
  CYBER_CARDS,
  MAP_DEFINITIONS,
  OBJECTIVE_COORDS,
  getCardById,
  getMaxModulesForLevel,
} from '../shared/catalog.ts';
import type {
  ActiveAttackUnit,
  GameMode,
  MapId,
  MatchReport,
  MatchRoomState,
  MatrixTheme,
  MitreEventLog,
  ObjectiveTarget,
  PlacedDefense,
  RoomParticipant,
  SideRole,
} from '../shared/types.ts';
import {
  buildInitialNetworkPorts,
  executeSandboxedCliCommand,
  resolveCliCommandAlias,
} from './cliEngine.ts';
import {
  applyMatchRewards,
  getAdminConfig,
  getProfileById,
  recordCliProgress,
  saveMatchReport,
} from './store.ts';

interface InternalRoom {
  state: MatchRoomState;
  sockets: Map<string, WebSocket>;
  assaultStartedAt: number;
  round1CapturedIds: string[];
  round2CapturedIds: string[];
  threatsCounteredByPlayer: Record<string, number>;
  mitreStats: Map<string, { mitreId: string; title: string; count: number; countered: number }>;
  matchStartedAt: number;
}

const rooms = new Map<string, InternalRoom>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function buildObjectives(mapId: MapId): Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget> {
  const mapDef = MAP_DEFINITIONS[mapId];
  return {
    A: {
      id: 'A',
      gx: OBJECTIVE_COORDS.A.gx,
      gy: OBJECTIVE_COORDS.A.gy,
      label: mapDef.sectorLabels.pointA,
      hp: 360,
      maxHp: 360,
      captured: false,
      shieldUntil: 0,
    },
    B: {
      id: 'B',
      gx: OBJECTIVE_COORDS.B.gx,
      gy: OBJECTIVE_COORDS.B.gy,
      label: mapDef.sectorLabels.pointB,
      hp: 360,
      maxHp: 360,
      captured: false,
      shieldUntil: 0,
    },
    C: {
      id: 'C',
      gx: OBJECTIVE_COORDS.C.gx,
      gy: OBJECTIVE_COORDS.C.gy,
      label: mapDef.sectorLabels.pointC,
      hp: 360,
      maxHp: 360,
      captured: false,
      shieldUntil: 0,
    },
    CORE: {
      id: 'CORE',
      gx: OBJECTIVE_COORDS.CORE.gx,
      gy: OBJECTIVE_COORDS.CORE.gy,
      label: mapDef.sectorLabels.core,
      hp: 580,
      maxHp: 580,
      captured: false,
      shieldUntil: 0,
    },
  };
}

function buildRoleDeck(unlockedCardIds: string[], role: SideRole): string[] {
  const matching = CYBER_CARDS.filter(
    (c) => c.role === role && unlockedCardIds.includes(c.id),
  ).map((c) => c.id);
  if (matching.length >= 4) return matching;
  const starters = CYBER_CARDS.filter((c) => c.role === role && c.unlockCost === 0).map((c) => c.id);
  return Array.from(new Set([...matching, ...starters]));
}

function dealHand(deck: string[]): { hand: string[]; nextCardId: string } {
  const shuffled = [...deck].sort(() => Math.random() - 0.5);
  const hand = shuffled.slice(0, 4);
  const nextCardId = shuffled[4 % shuffled.length] ?? shuffled[0];
  return { hand, nextCardId };
}

function broadcastRoom(room: InternalRoom): void {
  room.state.serverTime = Date.now();
  const payload = JSON.stringify({ type: 'room:state', state: room.state });
  for (const ws of room.sockets.values()) {
    if (ws.readyState === 1) {
      ws.send(payload);
    }
  }
}

function sendError(ws: WebSocket, message: string): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'room:error', message }));
  }
}

export function listPublicRooms(): Array<{
  roomCode: string;
  mode: GameMode;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  playerCount: number;
  maxPlayers: number;
  phase: string;
}> {
  const result = [];
  for (const room of rooms.values()) {
    if (room.state.phase === 'LOBBY') {
      const maxPlayers = room.state.mode === '2V2' ? 4 : 2;
      result.push({
        roomCode: room.state.roomCode,
        mode: room.state.mode,
        mapId: room.state.mapId,
        matrixTheme: room.state.matrixTheme,
        playerCount: room.state.participants.length,
        maxPlayers,
        phase: room.state.phase,
      });
    }
  }
  return result;
}

export function attachWebSocketClient(ws: WebSocket): void {
  let boundRoomCode: string | null = null;
  let boundPlayerId: string | null = null;

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      sendError(ws, 'Message invalide.');
      return;
    }

    const type = String(msg.type ?? '');

    if (type === 'room:create') {
      const playerId = String(msg.playerId ?? '');
      const profile = getProfileById(playerId);
      if (!profile) {
        sendError(ws, 'Profil joueur introuvable. Reconnectez-vous.');
        return;
      }
      const mode: GameMode = msg.mode === '2V2' ? '2V2' : '1V1';
      const adminConfig = getAdminConfig();
      const requestedMap = String(msg.mapId ?? 'lycee') as MapId;
      const mapId: MapId = MAP_DEFINITIONS[requestedMap] ? requestedMap : 'lycee';
      const matrixTheme: MatrixTheme = msg.matrixTheme === 'blue' ? 'blue' : 'green';
      const roomCode = generateRoomCode();
      const deck = buildRoleDeck(profile.unlockedCardIds, 'DEFENSE');
      const { hand, nextCardId } = dealHand(deck);

      const participant: RoomParticipant = {
        playerId: profile.id,
        pseudo: profile.pseudo,
        level: profile.level,
        side: 'DEFENSE',
        connected: true,
        ready: false,
        energy: 8,
        maxEnergy: 10,
        deck,
        hand,
        nextCardId,
        modulesUsed: 0,
        maxModulesAllowed: getMaxModulesForLevel(profile.level),
      };

      const internal: InternalRoom = {
        state: {
          roomCode,
          mode,
          mapId,
          matrixTheme,
          round: 1,
          phase: 'LOBBY',
          phaseEndsAt: 0,
          serverTime: Date.now(),
          participants: [participant],
          objectives: buildObjectives(mapId),
          defenses: [],
          attacks: [],
          signals: [],
          mitreLogs: [],
          networkPorts: buildInitialNetworkPorts(mapId, []),
          syslogEvents: [],
          blockedIps: [],
          revealedSlots: [],
          cliLogsByPlayer: {},
          pivotToCoreByPlayer: {},
          roundScores: {
            round1AttackerPoints: 0,
            round1TimeSec: 0,
            round2AttackerPoints: 0,
            round2TimeSec: 0,
            round1Captured: [],
            round2Captured: [],
          },
          adminConfig,
          hostId: profile.id,
        },
        sockets: new Map([[profile.id, ws]]),
        assaultStartedAt: 0,
        round1CapturedIds: [],
        round2CapturedIds: [],
        threatsCounteredByPlayer: {},
        mitreStats: new Map(),
        matchStartedAt: Date.now(),
      };

      rooms.set(roomCode, internal);
      boundRoomCode = roomCode;
      boundPlayerId = profile.id;
      broadcastRoom(internal);
      return;
    }

    if (type === 'room:join') {
      const playerId = String(msg.playerId ?? '');
      const roomCode = String(msg.roomCode ?? '').trim().toUpperCase();
      const profile = getProfileById(playerId);
      if (!profile) {
        sendError(ws, 'Profil introuvable.');
        return;
      }
      const room = rooms.get(roomCode);
      if (!room) {
        sendError(ws, `Salle ${roomCode} introuvable.`);
        return;
      }

      const existing = room.state.participants.find((p) => p.playerId === profile.id);
      if (existing) {
        existing.connected = true;
        room.sockets.set(profile.id, ws);
        boundRoomCode = roomCode;
        boundPlayerId = profile.id;
        broadcastRoom(room);
        return;
      }

      if (room.state.phase !== 'LOBBY') {
        sendError(ws, 'La partie a déjà commencé.');
        return;
      }

      const maxPlayers = room.state.mode === '2V2' ? 4 : 2;
      if (room.state.participants.length >= maxPlayers) {
        sendError(ws, 'Cette salle est complète.');
        return;
      }

      const defCount = room.state.participants.filter((p) => p.side === 'DEFENSE').length;
      const atkCount = room.state.participants.filter((p) => p.side === 'ATTACK').length;
      const assignedSide: SideRole = atkCount <= defCount ? 'ATTACK' : 'DEFENSE';
      const deck = buildRoleDeck(profile.unlockedCardIds, assignedSide);
      const { hand, nextCardId } = dealHand(deck);

      room.state.participants.push({
        playerId: profile.id,
        pseudo: profile.pseudo,
        level: profile.level,
        side: assignedSide,
        connected: true,
        ready: false,
        energy: 8,
        maxEnergy: 10,
        deck,
        hand,
        nextCardId,
        modulesUsed: 0,
        maxModulesAllowed: getMaxModulesForLevel(profile.level),
      });

      room.sockets.set(profile.id, ws);
      boundRoomCode = roomCode;
      boundPlayerId = profile.id;
      broadcastRoom(room);
      return;
    }

    if (!boundRoomCode || !boundPlayerId) {
      sendError(ws, 'Rejoignez une salle d’abord.');
      return;
    }
    const room = rooms.get(boundRoomCode);
    if (!room) return;
    const participant = room.state.participants.find((p) => p.playerId === boundPlayerId);
    if (!participant) return;

    if (type === 'room:config' && room.state.phase === 'LOBBY') {
      if (room.state.hostId !== boundPlayerId) {
        sendError(ws, 'Seul l’hôte peut modifier la salle.');
        return;
      }
      if (msg.mapId && MAP_DEFINITIONS[msg.mapId as MapId]) {
        room.state.mapId = msg.mapId as MapId;
        room.state.objectives = buildObjectives(room.state.mapId);
      }
      if (msg.matrixTheme === 'green' || msg.matrixTheme === 'blue') {
        room.state.matrixTheme = msg.matrixTheme;
      }
      broadcastRoom(room);
      return;
    }

    if (type === 'room:switch_side' && room.state.phase === 'LOBBY') {
      const nextSide: SideRole = participant.side === 'DEFENSE' ? 'ATTACK' : 'DEFENSE';
      const maxPerSide = room.state.mode === '2V2' ? 2 : 1;
      const targetCount = room.state.participants.filter((p) => p.side === nextSide).length;
      if (targetCount >= maxPerSide) {
        sendError(ws, 'Cette équipe est déjà complète.');
        return;
      }
      const profile = getProfileById(participant.playerId);
      participant.side = nextSide;
      if (profile) {
        participant.deck = buildRoleDeck(profile.unlockedCardIds, nextSide);
        const dealt = dealHand(participant.deck);
        participant.hand = dealt.hand;
        participant.nextCardId = dealt.nextCardId;
      }
      broadcastRoom(room);
      return;
    }

    if (type === 'room:start' && room.state.phase === 'LOBBY') {
      if (room.state.hostId !== boundPlayerId) {
        sendError(ws, 'Seul l’hôte peut lancer le match.');
        return;
      }
      const hasDef = room.state.participants.some((p) => p.side === 'DEFENSE');
      const hasAtk = room.state.participants.some((p) => p.side === 'ATTACK');
      if (!hasDef || !hasAtk) {
        sendError(ws, 'Il faut au moins un joueur en Défense et un en Attaque.');
        return;
      }
      startRoundPrep(room, 1);
      broadcastRoom(room);
      return;
    }

    if (type === 'room:ready_assault' && room.state.phase === 'PREP') {
      participant.ready = true;
      if (room.state.participants.every((p) => p.ready)) {
        startAssaultPhase(room);
      }
      broadcastRoom(room);
      return;
    }

    if (type === 'game:play_defense') {
      if (participant.side !== 'DEFENSE') {
        sendError(ws, 'Action réservée à l’équipe Défense.');
        return;
      }
      if (room.state.phase !== 'PREP' && room.state.phase !== 'ASSAULT') {
        return;
      }
      const cardId = String(msg.cardId ?? '');
      const slotId = String(msg.slotId ?? '');
      const card = getCardById(cardId);
      if (!card || card.role !== 'DEFENSE') return;
      if (!participant.hand.includes(cardId)) return;
      if (participant.energy < card.cost) {
        sendError(ws, 'Énergie insuffisante.');
        return;
      }

      const mapDef = MAP_DEFINITIONS[room.state.mapId];
      const slot = mapDef.slots.find((s) => s.id === slotId);
      if (!slot) return;

      if (card.id === 'def_backup') {
        participant.energy -= card.cost;
        cycleCardInHand(participant, cardId);
        let repaired = false;
        for (const obj of Object.values(room.state.objectives)) {
          if (!obj.captured && obj.hp < obj.maxHp) {
            obj.hp = Math.min(obj.maxHp, obj.hp + Math.round(obj.maxHp * 0.35));
            obj.shieldUntil = Date.now() + 5000;
            repaired = true;
          }
        }
        if (!repaired) {
          room.state.objectives.CORE.shieldUntil = Date.now() + 6000;
        }
        room.state.signals.push({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
          fromGx: slot.gx,
          fromGy: slot.gy,
          toGx: 6,
          toGy: 6,
          kind: 'recovery',
          createdAt: Date.now(),
          label: 'Restauration N1',
        });
        logMitreEvent(room, card.mitreId, card.name, 'DEFENSE', 'restored', 'Restauration de l’intégrité des points protégés.');
        broadcastRoom(room);
        return;
      }

      const existingDef = room.state.defenses.find((d) => d.slotId === slotId);
      if (existingDef) {
        if (existingDef.cardId === cardId) {
          participant.energy -= card.cost;
          existingDef.hp = Math.min(existingDef.maxHp + 60, existingDef.hp + 90);
          existingDef.maxHp = Math.max(existingDef.maxHp, existingDef.hp);
          existingDef.levelBoost += 1;
          cycleCardInHand(participant, cardId);
          logMitreEvent(room, card.mitreId, card.name, 'DEFENSE', 'detected', `Renforcement en direct sur ${slot.deviceLabel}.`);
          broadcastRoom(room);
        } else {
          sendError(ws, 'Ce nœud réseau possède déjà un module.');
        }
        return;
      }

      if (participant.modulesUsed >= participant.maxModulesAllowed) {
        sendError(ws, `Limite atteinte (${participant.maxModulesAllowed} modules max pour votre niveau).`);
        return;
      }

      participant.energy -= card.cost;
      participant.modulesUsed += 1;
      cycleCardInHand(participant, cardId);

      const placed: PlacedDefense = {
        instanceId: `def_${crypto.randomBytes(4).toString('hex')}`,
        cardId: card.id,
        slotId: slot.id,
        ownerId: participant.playerId,
        gx: slot.gx,
        gy: slot.gy,
        hp: card.stats.hp,
        maxHp: card.stats.hp,
        lastFireAt: 0,
        stunnedUntil: 0,
        levelBoost: 0,
      };
      room.state.defenses.push(placed);
      refreshPortsFromDefenses(room);
      logMitreEvent(room, card.mitreId, card.name, 'DEFENSE', 'detected', `Déploiement sur ${slot.deviceLabel}.`);
      broadcastRoom(room);
      return;
    }

    if (type === 'game:play_attack') {
      if (participant.side !== 'ATTACK') {
        sendError(ws, 'Action réservée à l’équipe Attaque.');
        return;
      }
      if (room.state.phase !== 'ASSAULT') {
        sendError(ws, 'Attendez la phase d’Assaut en direct.');
        return;
      }
      const cardId = String(msg.cardId ?? '');
      const entryId = String(msg.entryId ?? 'N') as 'N' | 'E' | 'S' | 'W';
      const card = getCardById(cardId);
      if (!card || card.role !== 'ATTACK') return;
      if (!participant.hand.includes(cardId)) return;
      if (participant.energy < card.cost) {
        sendError(ws, 'Énergie insuffisante.');
        return;
      }

      const mapDef = MAP_DEFINITIONS[room.state.mapId];
      const entry = mapDef.entries.find((e) => e.id === entryId) ?? mapDef.entries[0];

      participant.energy -= card.cost;
      cycleCardInHand(participant, cardId);

      const sourceIp = generateAttackerIp();
      const pid = 3100 + Math.floor(Math.random() * 5800);
      const targetObjId = chooseNextObjective(room, entry.targetPreference);

      const unit: ActiveAttackUnit = {
        instanceId: `atk_${crypto.randomBytes(4).toString('hex')}`,
        cardId: card.id,
        ownerId: participant.playerId,
        entryId: entry.id,
        gx: entry.gx,
        gy: entry.gy,
        hp: card.stats.hp,
        maxHp: card.stats.hp,
        speed: card.stats.speed,
        power: card.stats.power,
        targetObjectiveId: targetObjId,
        slowedUntil: 0,
        trappedUntil: 0,
        lastHitAt: 0,
        sourceIp,
        pid,
      };

      const meta = buildAttackVectorTelemetry({
        cardId: card.id,
        sector: targetObjId as 'A' | 'B' | 'C' | 'CORE',
        mapId: room.state.mapId,
        sourceIp,
        pid,
      });

      room.state.attacks.push(unit);
      pushSyslogEvent(room, {
        id: `sys_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: Date.now(),
        level: 'CRIT',
        sourceIp,
        sector: targetObjId as 'A' | 'B' | 'C' | 'CORE',
        pid,
        mitreId: card.mitreId,
        message: `${card.shortName} détecté via entrée ${entry.id} (src=${sourceIp} pid=${pid})`,
        commandLine: meta.commandLine,
        targetAccess: meta.targetAccess,
        targetPort: meta.targetPort,
        targetService: meta.targetService,
        recommendedCardId: meta.recommendedCardId,
        recommendedSlotId: meta.recommendedSlotId,
        parryCommand: meta.parryCommand,
      });
      trackMitreStat(room, card.mitreId, card.name, false);
      logMitreEvent(room, card.mitreId, card.name, 'ATTACK', 'detected', `Vecteur lancé via ${entry.label} · ${meta.targetAccess}.`);
      broadcastRoom(room);
      return;
    }

    if (type === 'game:cli_command') {
      if (room.state.phase !== 'PREP' && room.state.phase !== 'ASSAULT') {
        return;
      }
      const rawCommand = String(msg.command ?? '').trim().slice(0, 240);
      if (!rawCommand) return;

      const firstToken = resolveCliCommandAlias(rawCommand.split(/\s+/)[0] ?? '');
      const isOffensiveStrike = ['hydra', 'sqlmap', 'ssh', 'exploit', 'pivot', 'exfil'].includes(firstToken);
      if (participant.side === 'ATTACK' && room.state.phase === 'PREP' && isOffensiveStrike) {
        const existingLogs = room.state.cliLogsByPlayer[participant.playerId] ?? [];
        room.state.cliLogsByPlayer[participant.playerId] = [
          ...existingLogs,
          { id: `cli_${crypto.randomBytes(4).toString('hex')}`, timestamp: Date.now(), kind: 'command' as const, text: rawCommand },
          {
            id: `cli_${crypto.randomBytes(4).toString('hex')}`,
            timestamp: Date.now(),
            kind: 'alert' as const,
            text: 'En phase de préparation, utilisez nmap ou curl pour cartographier la cible avant l’Assaut.',
          },
        ].slice(-36);
        broadcastRoom(room);
        return;
      }

      if (participant.side === 'ATTACK' && isOffensiveStrike && participant.energy < 2) {
        const existingLogs = room.state.cliLogsByPlayer[participant.playerId] ?? [];
        room.state.cliLogsByPlayer[participant.playerId] = [
          ...existingLogs,
          { id: `cli_${crypto.randomBytes(4).toString('hex')}`, timestamp: Date.now(), kind: 'command' as const, text: rawCommand },
          {
            id: `cli_${crypto.randomBytes(4).toString('hex')}`,
            timestamp: Date.now(),
            kind: 'stderr' as const,
            text: 'Énergie insuffisante (2 énergie requise pour exécuter un exploit CLI).',
          },
        ].slice(-36);
        broadcastRoom(room);
        return;
      }

      const cliRes = executeSandboxedCliCommand(rawCommand, {
        role: participant.side,
        mapId: room.state.mapId,
        ports: room.state.networkPorts,
        syslogEvents: room.state.syslogEvents,
        defenses: room.state.defenses,
        attacks: room.state.attacks,
        blockedIps: room.state.blockedIps,
        pivotToCoreReached: Boolean(room.state.pivotToCoreByPlayer?.[participant.playerId]),
      });

      const prevLogs = room.state.cliLogsByPlayer[participant.playerId] ?? [];
      if (cliRes.effects.clearTerminal) {
        room.state.cliLogsByPlayer[participant.playerId] = [];
      } else {
        room.state.cliLogsByPlayer[participant.playerId] = [...prevLogs, ...cliRes.entries].slice(-36);
      }

      const eff = cliRes.effects;
      if (eff.revealSlots) {
        room.state.revealedSlots = MAP_DEFINITIONS[room.state.mapId].slots.map((s) => s.id);
      }
      if (typeof eff.pivotReached === 'boolean') {
        room.state.pivotToCoreByPlayer = room.state.pivotToCoreByPlayer ?? {};
        room.state.pivotToCoreByPlayer[participant.playerId] = eff.pivotReached;
      }

      if (participant.side === 'ATTACK' && room.state.phase === 'ASSAULT' && (eff.spawnAttack || eff.directSectorDamage)) {
        participant.energy = Math.max(0, Number((participant.energy - 2).toFixed(2)));
        const mapDef = MAP_DEFINITIONS[room.state.mapId];
        const targetSector = eff.spawnAttack?.sector ?? eff.directSectorDamage?.sector ?? 'A';
        const matchingEntry =
          mapDef.entries.find((e) => e.targetPreference === targetSector) ?? mapDef.entries[0];

        if (eff.spawnAttack) {
          const card = getCardById(eff.spawnAttack.cardId);
          if (card) {
            const sourceIp = generateAttackerIp();
            const pid = 3100 + Math.floor(Math.random() * 5800);
            const unit: ActiveAttackUnit = {
              instanceId: `atk_${crypto.randomBytes(4).toString('hex')}`,
              cardId: card.id,
              ownerId: participant.playerId,
              entryId: matchingEntry.id,
              gx: matchingEntry.gx,
              gy: matchingEntry.gy,
              hp: card.stats.hp,
              maxHp: card.stats.hp,
              speed: card.stats.speed,
              power: card.stats.power + eff.spawnAttack.bonusPower,
              targetObjectiveId: targetSector,
              slowedUntil: 0,
              trappedUntil: 0,
              lastHitAt: 0,
              sourceIp,
              pid,
            };
            const meta = buildAttackVectorTelemetry({
              cardId: card.id,
              sector: targetSector,
              mapId: room.state.mapId,
              sourceIp,
              pid,
              customCommand: rawCommand,
            });
            room.state.attacks.push(unit);
            pushSyslogEvent(room, {
              id: `sys_${crypto.randomBytes(4).toString('hex')}`,
              timestamp: Date.now(),
              level: 'CRIT',
              sourceIp,
              sector: targetSector,
              pid,
              mitreId: eff.mitreId ?? card.mitreId,
              message: `Exploit CLI (${firstToken}) sur secteur ${targetSector} (src=${sourceIp} pid=${pid})`,
              commandLine: meta.commandLine,
              targetAccess: meta.targetAccess,
              targetPort: meta.targetPort,
              targetService: meta.targetService,
              recommendedCardId: meta.recommendedCardId,
              recommendedSlotId: meta.recommendedSlotId,
              parryCommand: meta.parryCommand,
            });
            trackMitreStat(room, card.mitreId, `${card.name} (CLI)`, false);
          }
        }

        if (eff.directSectorDamage) {
          const obj = room.state.objectives[eff.directSectorDamage.sector];
          if (obj && !obj.captured) {
            const shielded = obj.shieldUntil > Date.now();
            const dmg = shielded ? Math.round(eff.directSectorDamage.damage * 0.4) : eff.directSectorDamage.damage;
            obj.hp = Math.max(0, obj.hp - dmg);
            room.state.signals.push({
              id: `sig_${crypto.randomBytes(4).toString('hex')}`,
              fromGx: matchingEntry.gx,
              fromGy: matchingEntry.gy,
              toGx: obj.gx,
              toGy: obj.gy,
              kind: 'attack_strike',
              createdAt: Date.now(),
              label: `CLI ${firstToken}`,
            });
            if (obj.hp <= 0) {
              obj.captured = true;
              if (room.state.round === 1) room.round1CapturedIds.push(obj.id);
              else room.round2CapturedIds.push(obj.id);
              logMitreEvent(room, eff.mitreId ?? 'T1059', obj.label, 'ATTACK', 'breached', `Compromis par commande ${firstToken} !`);
            }
          }
        }
      }

      if (participant.side === 'DEFENSE') {
        let neutralized = 0;
        if (eff.blockIp) {
          if (!room.state.blockedIps.includes(eff.blockIp)) {
            room.state.blockedIps.push(eff.blockIp);
          }
          for (const atk of room.state.attacks) {
            if (atk.hp > 0 && atk.sourceIp === eff.blockIp) {
              atk.hp = 0;
              neutralized += 1;
              room.state.signals.push({
                id: `sig_${crypto.randomBytes(4).toString('hex')}`,
                fromGx: 6,
                fromGy: 6,
                toGx: atk.gx,
                toGy: atk.gy,
                kind: 'defense_beam',
                createdAt: Date.now(),
                label: 'DROP IP',
              });
            }
          }
        }
        if (typeof eff.killPid === 'number') {
          for (const atk of room.state.attacks) {
            if (atk.hp > 0 && atk.pid === eff.killPid) {
              atk.hp = 0;
              neutralized += 1;
              room.state.signals.push({
                id: `sig_${crypto.randomBytes(4).toString('hex')}`,
                fromGx: 6,
                fromGy: 6,
                toGx: atk.gx,
                toGy: atk.gy,
                kind: 'defense_beam',
                createdAt: Date.now(),
                label: `KILL ${eff.killPid}`,
              });
            }
          }
        }
        if (eff.patchTarget) {
          const t = eff.patchTarget.toLowerCase();
          for (const p of room.state.networkPorts) {
            if (
              p.service.toLowerCase().includes(t) ||
              String(p.port) === t ||
              p.sector.toLowerCase() === t
            ) {
              p.vulnerable = false;
              p.hardBlocked = true;
            }
          }
          logMitreEvent(room, 'M1051', `Correctif CLI (${eff.patchTarget})`, 'DEFENSE', 'blocked', `Surface ${eff.patchTarget} durcie en direct.`);
        }
        if (eff.isolateSector) {
          const sec = eff.isolateSector;
          for (const p of room.state.networkPorts) {
            if (p.sector === sec) {
              p.vulnerable = false;
              p.hardBlocked = true;
            }
          }
          const obj = room.state.objectives[sec];
          if (obj && !obj.captured) {
            obj.shieldUntil = Date.now() + 6000;
          }
          for (const atk of room.state.attacks) {
            if (atk.targetObjectiveId === sec) {
              atk.slowedUntil = Date.now() + 4500;
            }
          }
          logMitreEvent(room, 'M1030', `Isolation VLAN ${sec}`, 'DEFENSE', 'blocked', `Secteur ${sec} isolé par CLI.`);
        }
        if (eff.restoreSector) {
          const obj = room.state.objectives[eff.restoreSector];
          if (obj && !obj.captured) {
            obj.hp = Math.min(obj.maxHp, obj.hp + Math.round(obj.maxHp * 0.25));
            obj.shieldUntil = Date.now() + 6000;
            room.state.signals.push({
              id: `sig_${crypto.randomBytes(4).toString('hex')}`,
              fromGx: 6,
              fromGy: 6,
              toGx: obj.gx,
              toGy: obj.gy,
              kind: 'recovery',
              createdAt: Date.now(),
              label: `RESTORE ${eff.restoreSector}`,
            });
            logMitreEvent(room, 'M1053', `Restauration ${eff.restoreSector}`, 'DEFENSE', 'restored', `Intégrité ${eff.restoreSector} restaurée via CLI.`);
          }
        }
        if (neutralized > 0) {
          room.threatsCounteredByPlayer[participant.playerId] =
            (room.threatsCounteredByPlayer[participant.playerId] ?? 0) + neutralized;
          room.state.attacks = room.state.attacks.filter((a) => a.hp > 0);
          if (eff.energyBonus) {
            participant.energy = Math.min(participant.maxEnergy, Number((participant.energy + eff.energyBonus).toFixed(2)));
          }
          logMitreEvent(room, eff.mitreId ?? 'M1037', `Neutralisation CLI (${firstToken})`, 'DEFENSE', 'blocked', `${neutralized} menace(s) stoppée(s) en ligne de commande.`);
        }
      }

      recordCliProgress(participant.playerId, eff.questCategory, eff.commandValid).catch(() => {});
      broadcastRoom(room);
    }
  });

  ws.on('close', () => {
    if (boundRoomCode && boundPlayerId) {
      const room = rooms.get(boundRoomCode);
      if (!room) return;
      const p = room.state.participants.find((part) => part.playerId === boundPlayerId);
      if (p) {
        p.connected = false;
      }
      room.sockets.delete(boundPlayerId);
      if (room.sockets.size === 0 && room.state.phase === 'LOBBY') {
        rooms.delete(boundRoomCode);
      } else {
        broadcastRoom(room);
      }
    }
  });
}

function generateAttackerIp(): string {
  const prefixes = ['192.0.2', '198.51.100', '203.0.113'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  return `${prefix}.${12 + Math.floor(Math.random() * 210)}`;
}

function pushSyslogEvent(room: InternalRoom, ev: MatchRoomState['syslogEvents'][number]): void {
  room.state.syslogEvents = [ev, ...room.state.syslogEvents].slice(0, 20);
}

function refreshPortsFromDefenses(room: InternalRoom): void {
  const built = buildInitialNetworkPorts(room.state.mapId, room.state.defenses);
  for (const nextPort of built) {
    const prev = room.state.networkPorts.find((p) => p.port === nextPort.port);
    if (prev?.hardBlocked) {
      nextPort.hardBlocked = true;
      nextPort.vulnerable = false;
    }
  }
  room.state.networkPorts = built;
}

function cycleCardInHand(participant: RoomParticipant, usedCardId: string): void {
  const idx = participant.hand.indexOf(usedCardId);
  if (idx === -1) return;
  const upcoming = participant.nextCardId;
  participant.hand[idx] = upcoming;
  const pool = participant.deck.filter((id) => !participant.hand.includes(id));
  participant.nextCardId =
    pool.length > 0
      ? pool[Math.floor(Math.random() * pool.length)]
      : participant.deck[Math.floor(Math.random() * participant.deck.length)];
}

function startRoundPrep(room: InternalRoom, round: 1 | 2): void {
  room.state.round = round;
  room.state.phase = 'PREP';
  room.state.adminConfig = getAdminConfig();
  room.state.phaseEndsAt = Date.now() + room.state.adminConfig.prepDurationSec * 1000;
  room.state.objectives = buildObjectives(room.state.mapId);
  room.state.defenses = [];
  room.state.attacks = [];
  room.state.signals = [];
  room.state.mitreLogs = [];
  room.state.networkPorts = buildInitialNetworkPorts(room.state.mapId, []);
  room.state.syslogEvents = [];
  room.state.blockedIps = [];
  room.state.revealedSlots = [];
  room.state.cliLogsByPlayer = {};
  room.state.pivotToCoreByPlayer = {};

  const maxLevel = room.state.participants.reduce((m, part) => Math.max(m, part.level), 1);
  const minLevel = room.state.participants.reduce((m, part) => Math.min(m, part.level), maxLevel);
  const hasUnderdogGap = maxLevel - minLevel >= 3;
  room.state.levelBalanceNote = hasUnderdogGap
    ? `Équilibrage d'arène actif (+1.5 Énergie de départ accordé sous Niv. ${maxLevel - 2}).`
    : undefined;

  for (const p of room.state.participants) {
    const profile = getProfileById(p.playerId);
    p.ready = false;
    const underdogBoost = maxLevel - p.level >= 3 ? 1.5 : 0;
    p.energy = Math.min(p.maxEnergy, 8 + underdogBoost);
    p.modulesUsed = 0;
    p.maxModulesAllowed = getMaxModulesForLevel(p.level);
    if (profile) {
      p.deck = buildRoleDeck(profile.unlockedCardIds, p.side);
      const dealt = dealHand(p.deck);
      p.hand = dealt.hand;
      p.nextCardId = dealt.nextCardId;
    }
  }
}

function startAssaultPhase(room: InternalRoom): void {
  room.state.phase = 'ASSAULT';
  room.assaultStartedAt = Date.now();
  room.state.phaseEndsAt = Date.now() + room.state.adminConfig.assaultDurationSec * 1000;
  for (const p of room.state.participants) {
    p.energy = Math.min(p.maxEnergy, p.energy + 3);
  }
}

function chooseNextObjective(
  room: InternalRoom,
  preferred: 'A' | 'B' | 'C' | 'CORE',
): string {
  const prefObj = room.state.objectives[preferred];
  if (prefObj && !prefObj.captured) return preferred;
  const openOuter = (['A', 'B', 'C'] as const).find((k) => !room.state.objectives[k].captured);
  if (openOuter) return openOuter;
  return 'CORE';
}

function trackMitreStat(room: InternalRoom, mitreId: string, title: string, countered: boolean): void {
  const existing = room.mitreStats.get(mitreId) ?? {
    mitreId,
    title,
    count: 0,
    countered: 0,
  };
  if (countered) existing.countered += 1;
  else existing.count += 1;
  room.mitreStats.set(mitreId, existing);
}

function logMitreEvent(
  room: InternalRoom,
  mitreId: string,
  title: string,
  side: SideRole,
  outcome: MitreEventLog['outcome'],
  detail: string,
): void {
  room.state.mitreLogs = [
    {
      id: `log_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: Date.now(),
      mitreId,
      title,
      side,
      outcome,
      detail,
    },
    ...room.state.mitreLogs,
  ].slice(0, 16);
}

export function startSimulationLoop(): NodeJS.Timeout {
  let lastTick = Date.now();
  return setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.25, (now - lastTick) / 1000);
    lastTick = now;

    for (const room of rooms.values()) {
      tickRoom(room, now, dt);
    }
  }, 100);
}

function tickRoom(room: InternalRoom, now: number, dt: number): void {
  const { state } = room;
  if (state.phase === 'LOBBY' || state.phase === 'MATCH_END') return;

  if (state.phase === 'PREP') {
    if (now >= state.phaseEndsAt) {
      startAssaultPhase(room);
      broadcastRoom(room);
    }
    return;
  }

  if (state.phase === 'ROUND_END') {
    if (now >= state.phaseEndsAt) {
      if (state.round === 1) {
        for (const p of state.participants) {
          p.side = p.side === 'DEFENSE' ? 'ATTACK' : 'DEFENSE';
        }
        startRoundPrep(room, 2);
      } else {
        finalizeMatch(room).catch(() => {});
      }
      broadcastRoom(room);
    }
    return;
  }

  // === ASSAULT PHASE ===
  state.signals = state.signals.filter((s) => now - s.createdAt < 750);

  for (const p of state.participants) {
    p.energy = Math.min(p.maxEnergy, Number((p.energy + dt * 0.85).toFixed(2)));
  }

  // Defense turrets, sensors, and Mindustry production factories
  for (const def of state.defenses) {
    if (def.hp <= 0 || def.stunnedUntil > now) continue;
    const card = getCardById(def.cardId);
    if (!card) continue;

    if ((now - def.lastFireAt) / 1000 < card.stats.cooldownSec) continue;

    // Mindustry Telemetry Hub produces energy pulse to Noyau
    if (card.id === 'def_telemetry_hub') {
      def.lastFireAt = now;
      for (const p of state.participants) {
        if (p.side === 'DEFENSE') {
          p.energy = Math.min(p.maxEnergy, Number((p.energy + 0.65).toFixed(2)));
        }
      }
      state.signals.push({
        id: `sig_${crypto.randomBytes(4).toString('hex')}`,
        fromGx: def.gx,
        fromGy: def.gy,
        toGx: 6,
        toGy: 6,
        kind: 'resource_flow',
        createdAt: now,
      });
      continue;
    }

    // Mindustry Patch Factory repairs nearby defense structures
    if (card.id === 'def_patch_factory') {
      const damagedAlly = state.defenses.find(
        (ally) =>
          ally.instanceId !== def.instanceId &&
          ally.hp > 0 &&
          ally.hp < ally.maxHp &&
          Math.hypot(ally.gx - def.gx, ally.gy - def.gy) <= card.stats.range,
      );
      if (damagedAlly) {
        def.lastFireAt = now;
        damagedAlly.hp = Math.min(damagedAlly.maxHp, damagedAlly.hp + 20);
        state.signals.push({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
          fromGx: def.gx,
          fromGy: def.gy,
          toGx: damagedAlly.gx,
          toGy: damagedAlly.gy,
          kind: 'recovery',
          createdAt: now,
        });
        continue;
      }
    }

    // Standard combat engagement
    let nearest: ActiveAttackUnit | null = null;
    let bestDist = Infinity;
    for (const atk of state.attacks) {
      if (atk.hp <= 0) continue;
      const dist = Math.hypot(atk.gx - def.gx, atk.gy - def.gy);
      if (dist <= card.stats.range && dist < bestDist) {
        bestDist = dist;
        nearest = atk;
      }
    }

    if (nearest) {
      def.lastFireAt = now;
      const isCounter = card.counters.includes(nearest.cardId);
      const dmg = Math.round((card.stats.power + def.levelBoost * 8) * (isCounter ? 1.45 : 1));
      nearest.hp -= dmg;

      if (card.id === 'def_vlan' || card.id === 'def_pam') {
        nearest.slowedUntil = now + 1800;
      } else if (card.id === 'def_honeypot') {
        nearest.trappedUntil = now + 2200;
      } else if (card.id === 'def_ids') {
        state.signals.push({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
          fromGx: def.gx,
          fromGy: def.gy,
          toGx: 6,
          toGy: 6,
          kind: 'alert_signal',
          createdAt: now,
        });
        for (const p of state.participants) {
          if (p.side === 'DEFENSE') {
            p.energy = Math.min(p.maxEnergy, Number((p.energy + 0.35).toFixed(2)));
          }
        }
      }

      state.signals.push({
        id: `sig_${crypto.randomBytes(4).toString('hex')}`,
        fromGx: def.gx,
        fromGy: def.gy,
        toGx: nearest.gx,
        toGy: nearest.gy,
        kind: 'defense_beam',
        createdAt: now,
      });

      if (nearest.hp <= 0) {
        const atkCard = getCardById(nearest.cardId);
        if (atkCard) {
          trackMitreStat(room, atkCard.mitreId, atkCard.name, true);
        }
        room.threatsCounteredByPlayer[def.ownerId] =
          (room.threatsCounteredByPlayer[def.ownerId] ?? 0) + 1;
        logMitreEvent(
          room,
          card.mitreId,
          card.name,
          'DEFENSE',
          'blocked',
          `${atkCard?.shortName ?? 'Menace'} neutralisée${isCounter ? ' (Contre optimal)' : ''}.`,
        );
      }
    }
  }

  for (const atk of state.attacks) {
    if (atk.hp <= 0) continue;
    if (atk.trappedUntil > now) continue;

    const blocker = state.defenses.find(
      (d) =>
        d.hp > 0 &&
        Math.hypot(d.gx - atk.gx, d.gy - atk.gy) <= 1.2 &&
        (d.cardId === 'def_vlan' || d.cardId === 'def_honeypot' || d.cardId === 'def_pam' || atk.cardId === 'atk_ddos'),
    );

    if (blocker) {
      if (now - atk.lastHitAt >= 850) {
        atk.lastHitAt = now;
        blocker.hp -= atk.power;
        if (atk.cardId === 'atk_ddos') {
          blocker.stunnedUntil = now + 900;
        }
        state.signals.push({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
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

    const target = state.objectives[atk.targetObjectiveId as 'A' | 'B' | 'C' | 'CORE'];
    if (!target || target.captured) {
      atk.targetObjectiveId = chooseNextObjective(room, 'CORE');
      continue;
    }

    const dx = target.gx - atk.gx;
    const dy = target.gy - atk.gy;
    const dist = Math.hypot(dx, dy);

    if (dist <= 0.95) {
      if (now - atk.lastHitAt >= 900) {
        atk.lastHitAt = now;
        if (target.shieldUntil > now) {
          target.hp -= Math.round(atk.power * 0.35);
        } else {
          target.hp -= atk.power;
        }
        state.signals.push({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
          fromGx: atk.gx,
          fromGy: atk.gy,
          toGx: target.gx,
          toGy: target.gy,
          kind: 'attack_strike',
          createdAt: now,
        });

        if (target.hp <= 0) {
          target.hp = 0;
          target.captured = true;
          const atkCard = getCardById(atk.cardId);
          logMitreEvent(
            room,
            atkCard?.mitreId ?? 'T1486',
            target.label,
            'ATTACK',
            'breached',
            `Point ${target.id} compromis !`,
          );
          if (state.round === 1) room.round1CapturedIds.push(target.id);
          else room.round2CapturedIds.push(target.id);
        }
      }
    } else {
      const slowFactor = atk.slowedUntil > now ? 0.55 : 1;
      const step = atk.speed * slowFactor * dt;
      atk.gx += (dx / dist) * step;
      atk.gy += (dy / dist) * step;
    }
  }

  state.defenses = state.defenses.filter((d) => d.hp > 0);
  state.attacks = state.attacks.filter((a) => a.hp > 0);

  const coreCaptured = state.objectives.CORE.captured;
  if (coreCaptured || now >= state.phaseEndsAt) {
    const elapsedSec = Math.max(1, Math.round((now - room.assaultStartedAt) / 1000));
    const pointsCaptured =
      (state.objectives.A.captured ? 1 : 0) +
      (state.objectives.B.captured ? 1 : 0) +
      (state.objectives.C.captured ? 1 : 0) +
      (state.objectives.CORE.captured ? 3 : 0);

    if (state.round === 1) {
      state.roundScores.round1AttackerPoints = pointsCaptured;
      state.roundScores.round1TimeSec = elapsedSec;
      state.roundScores.round1Captured = [...room.round1CapturedIds];
    } else {
      state.roundScores.round2AttackerPoints = pointsCaptured;
      state.roundScores.round2TimeSec = elapsedSec;
      state.roundScores.round2Captured = [...room.round2CapturedIds];
    }

    state.phase = 'ROUND_END';
    state.phaseEndsAt = now + 5000;
  }

  broadcastRoom(room);
}

async function finalizeMatch(room: InternalRoom): Promise<void> {
  const { state } = room;
  state.phase = 'MATCH_END';

  const r1Pts = state.roundScores.round1AttackerPoints;
  const r2Pts = state.roundScores.round2AttackerPoints;

  let winnerSideRound2Attack: 'WIN' | 'DRAW' | 'LOSS' = 'DRAW';
  if (r2Pts > r1Pts) winnerSideRound2Attack = 'WIN';
  else if (r2Pts < r1Pts) winnerSideRound2Attack = 'LOSS';
  else if (r2Pts > 0 && state.roundScores.round2TimeSec < state.roundScores.round1TimeSec) {
    winnerSideRound2Attack = 'WIN';
  } else if (r1Pts > 0 && state.roundScores.round1TimeSec < state.roundScores.round2TimeSec) {
    winnerSideRound2Attack = 'LOSS';
  }

  const mult = state.adminConfig.creditMultiplier || 1;
  const reportPlayers: MatchReport['players'] = [];
  const winnerIds: string[] = [];
  const winnerNames: string[] = [];

  for (const p of state.participants) {
    const isRound2Attacker = p.side === 'ATTACK';
    let result: 'WIN' | 'DRAW' | 'LOSS';
    if (winnerSideRound2Attack === 'DRAW') result = 'DRAW';
    else if (isRound2Attacker) result = winnerSideRound2Attack;
    else result = winnerSideRound2Attack === 'WIN' ? 'LOSS' : 'WIN';

    if (result === 'WIN') {
      winnerIds.push(p.playerId);
      winnerNames.push(p.pseudo);
    }

    const creditsEarned = Math.round((result === 'WIN' ? 45 : result === 'DRAW' ? 25 : 15) * mult);
    const xpEarned = result === 'WIN' ? 60 : result === 'DRAW' ? 35 : 20;
    const trophiesEarned: string[] = [];

    if (result === 'WIN') {
      trophiesEarned.push('first_win');
      if (state.mode === '2V2') trophiesEarned.push('team_captain');
    }
    const defendedPoints = isRound2Attacker ? r1Pts : r2Pts;
    if (defendedPoints === 0) {
      trophiesEarned.push('zero_breach');
    }
    const atkTime = isRound2Attacker
      ? state.roundScores.round2TimeSec
      : state.roundScores.round1TimeSec;
    const atkCaptured = isRound2Attacker ? room.round2CapturedIds : room.round1CapturedIds;
    if (atkCaptured.includes('CORE') && atkTime <= 90) {
      trophiesEarned.push('blitz_capture');
    }

    await applyMatchRewards({
      playerId: p.playerId,
      result,
      creditsEarned,
      xpEarned,
      trophiesEarned,
      captureTimeSec: atkCaptured.includes('CORE') ? atkTime : null,
      threatsCountered: room.threatsCounteredByPlayer[p.playerId] ?? 0,
    });

    reportPlayers.push({
      playerId: p.playerId,
      pseudo: p.pseudo,
      finalResult: result,
      creditsEarned,
      xpEarned,
      trophiesEarned,
    });
  }

  state.winnerPlayerIds = winnerIds;
  state.winnerSummaryText =
    winnerNames.length > 0
      ? `Vainqueur : ${winnerNames.join(' & ')} (${r1Pts} pts vs ${r2Pts} pts)`
      : `Égalité parfaite (${r1Pts} pts vs ${r2Pts} pts)`;

  const report: MatchReport = {
    id: `rep_${crypto.randomBytes(5).toString('hex')}`,
    roomCode: state.roomCode,
    mode: state.mode,
    mapId: state.mapId,
    createdAt: Date.now(),
    durationSec: Math.round((Date.now() - room.matchStartedAt) / 1000),
    winnerSummary: state.winnerSummaryText,
    players: reportPlayers,
    objectivesSummary: {
      round1Captured: room.round1CapturedIds,
      round2Captured: room.round2CapturedIds,
    },
    mitreSummary: Array.from(room.mitreStats.values()),
    seasonName: state.adminConfig.seasonName,
  };

  await saveMatchReport(report);
}
