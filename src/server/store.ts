import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CAMPAIGN_MISSIONS,
  CYBER_CARDS,
  DAILY_QUEST_TEMPLATES,
  DEFAULT_ADMIN_CONFIG,
  DEFAULT_BASE_LAYOUT,
  MAP_DEFINITIONS,
  SYSTEM_FORTRESSES,
  computeLeagueFromElo,
  computeLevelFromXp,
  getCoreUpgradeCost,
  getMaxModulesForLevel,
} from '../shared/catalog.ts';
import {
  buildRaidRuleBreakdown,
  evaluateBaseAudit,
  executeBaseConfigCli,
  getDefaultNodeConfig,
} from '../shared/baseAudit.ts';
import type {
  AdminConfig,
  BaseAuditReport,
  BugBountyReport,
  CliExecutionEffects,
  CliLogEntry,
  DailyQuestProgress,
  MapId,
  MatchReport,
  MatrixTheme,
  MissionCompletionRecord,
  MissionSessionSnapshot,
  NetworkServicePort,
  PlayerProfile,
  RaidTargetSummary,
  RuleBreakdownEntry,
  SyslogEvent,
} from '../shared/types.ts';
import {
  executeSandboxedCliCommand,
  validateMissionStepCommand,
  type ProceduralMissionTruth,
} from './cliEngine.ts';

interface DatabaseSchema {
  profiles: Record<string, PlayerProfile>;
  pseudoIndex: Record<string, string>;
  pinHashes: Record<string, string>;
  reports: MatchReport[];
  bugBounties: BugBountyReport[];
  adminConfig: AdminConfig;
  adminPasscodeHash: string | null;
}

interface InternalMissionSession {
  sessionId: string;
  playerId: string;
  missionId: string;
  startedAt: number;
  currentStepStartedAt: number;
  currentStepIndex: number;
  completedStepIds: string[];
  hintsUsedByStep: Record<string, number>;
  totalHintsUsed: number;
  helpUsedCount: number;
  mistakesCount: number;
  mistakesLog: string[];
  availabilityScore: number;
  securityScore: number;
  commandsHistory: string[];
  mitreTags: string[];
  blockedIps: string[];
  pivotReached: boolean;
  truth: ProceduralMissionTruth;
  ports: NetworkServicePort[];
  logs: SyslogEvent[];
  completed: boolean;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'cyberbastion-db.json');

const STARTER_CARD_IDS = CYBER_CARDS.filter((c) => c.unlockCost === 0).map((c) => c.id);

const DEFAULT_DB: DatabaseSchema = {
  profiles: {},
  pseudoIndex: {},
  pinHashes: {},
  reports: [],
  bugBounties: [],
  adminConfig: DEFAULT_ADMIN_CONFIG,
  adminPasscodeHash: null,
};

let dbCache: DatabaseSchema | null = null;
let writeQueue: Promise<void> = Promise.resolve();

const playerTokens = new Map<string, { playerId: string; expiresAt: number }>();
const missionSessions = new Map<string, InternalMissionSession>();

function todayIsoDate(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function buildDailyQuestsForDate(dateStr: string): DailyQuestProgress[] {
  let seed = 0;
  for (let i = 0; i < dateStr.length; i++) {
    seed = (seed * 31 + dateStr.charCodeAt(i)) >>> 0;
  }
  const picked: DailyQuestProgress[] = [];
  const total = DAILY_QUEST_TEMPLATES.length;
  for (let offset = 0; offset < 3 && offset < total; offset++) {
    const idx = (seed + offset * 2) % total;
    const tpl = DAILY_QUEST_TEMPLATES[idx];
    if (!picked.some((q) => q.id === tpl.id)) {
      picked.push({
        ...tpl,
        progress: 0,
        claimed: false,
      });
    }
  }
  return picked;
}

// Non-punitive active-days streak (no reset after missed days)
function syncStreakAndQuests(profile: PlayerProfile, now = Date.now()): boolean {
  let changed = false;
  const today = todayIsoDate(now);

  if (!profile.lastActiveDate) {
    profile.lastActiveDate = today;
    profile.streakDays = Math.max(1, profile.streakDays || 1);
    changed = true;
  } else if (profile.lastActiveDate !== today) {
    profile.streakDays = Math.max(1, (profile.streakDays || 1) + 1);
    profile.lastActiveDate = today;
    changed = true;
  }

  if (
    profile.dailyQuestDate !== today ||
    !Array.isArray(profile.dailyQuests) ||
    profile.dailyQuests.length === 0
  ) {
    profile.dailyQuestDate = today;
    profile.dailyQuests = buildDailyQuestsForDate(today);
    changed = true;
  }

  return changed;
}

function advanceDailyQuests(
  profile: PlayerProfile,
  metric: DailyQuestProgress['metric'],
  amount = 1,
): void {
  syncStreakAndQuests(profile);
  for (const q of profile.dailyQuests) {
    if (q.metric === metric && !q.claimed && q.progress < q.target) {
      q.progress = Math.min(q.target, q.progress + amount);
    }
  }
}

function normalizeProfile(raw: PlayerProfile, hasPin = false): PlayerProfile {
  const elo = typeof raw.elo === 'number' && Number.isFinite(raw.elo) ? Math.max(400, raw.elo) : 1000;
  const today = todayIsoDate();
  const normalized: PlayerProfile = {
    ...raw,
    elo,
    hasPin: Boolean(raw.hasPin || hasPin),
    onboardingCompleted:
      typeof raw.onboardingCompleted === 'boolean' ? raw.onboardingCompleted : true,
    classCode: raw.classCode ? String(raw.classCode).trim().toUpperCase().slice(0, 24) : undefined,
    league: computeLeagueFromElo(elo),
    streakDays: typeof raw.streakDays === 'number' && raw.streakDays >= 1 ? raw.streakDays : 1,
    lastActiveDate: typeof raw.lastActiveDate === 'string' && raw.lastActiveDate ? raw.lastActiveDate : today,
    completedMissions:
      raw.completedMissions && typeof raw.completedMissions === 'object' ? raw.completedMissions : {},
    commonMistakes:
      raw.commonMistakes && typeof raw.commonMistakes === 'object' ? raw.commonMistakes : {},
    dailyQuestDate: typeof raw.dailyQuestDate === 'string' && raw.dailyQuestDate ? raw.dailyQuestDate : today,
    dailyQuests:
      Array.isArray(raw.dailyQuests) && raw.dailyQuests.length > 0
        ? raw.dailyQuests
        : buildDailyQuestsForDate(today),
    cliStats: {
      commandsRun: raw.cliStats?.commandsRun ?? 0,
      commandsSucceeded: raw.cliStats?.commandsSucceeded ?? 0,
      scansRun: raw.cliStats?.scansRun ?? 0,
      blocksRun: raw.cliStats?.blocksRun ?? 0,
      exploitsRun: raw.cliStats?.exploitsRun ?? 0,
    },
    unlockedCardIds: Array.from(new Set([...STARTER_CARD_IDS, ...(raw.unlockedCardIds ?? [])])),
    trophies: Array.isArray(raw.trophies) ? raw.trophies : [],
    baseLayout: raw.baseLayout
      ? {
          coreLevel: Math.max(1, Math.min(5, raw.baseLayout.coreLevel ?? 1)),
          mapId: MAP_DEFINITIONS[raw.baseLayout.mapId] ? raw.baseLayout.mapId : 'lycee',
          matrixTheme: raw.baseLayout.matrixTheme === 'blue' ? 'blue' : 'green',
          buildings: Array.isArray(raw.baseLayout.buildings) ? raw.baseLayout.buildings : [],
          patches: typeof raw.baseLayout.patches === 'number' ? raw.baseLayout.patches : 20,
          lastHarvestAt:
            typeof raw.baseLayout.lastHarvestAt === 'number' &&
            Number.isFinite(raw.baseLayout.lastHarvestAt) &&
            raw.baseLayout.lastHarvestAt > 0
              ? raw.baseLayout.lastHarvestAt
              : Date.now(),
        }
      : { ...structuredClone(DEFAULT_BASE_LAYOUT), lastHarvestAt: Date.now() },
    stats: {
      wins: raw.stats?.wins ?? 0,
      draws: raw.stats?.draws ?? 0,
      losses: raw.stats?.losses ?? 0,
      matchesPlayed: raw.stats?.matchesPlayed ?? 0,
      raidsWon: raw.stats?.raidsWon ?? 0,
      bestCaptureSec: raw.stats?.bestCaptureSec ?? null,
      threatsCountered: raw.stats?.threatsCountered ?? 0,
    },
  };
  syncStreakAndQuests(normalized);
  return normalized;
}

export async function initStore(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    const pinHashes = parsed.pinHashes ?? {};
    const normalizedProfiles: Record<string, PlayerProfile> = {};
    let migratedHarvestTs = false;
    for (const [id, p] of Object.entries(parsed.profiles ?? {})) {
      if (!(typeof p?.baseLayout?.lastHarvestAt === 'number' && p.baseLayout.lastHarvestAt > 0)) {
        migratedHarvestTs = true;
      }
      normalizedProfiles[id] = normalizeProfile(p, Boolean(pinHashes[id]));
    }
    dbCache = {
      profiles: normalizedProfiles,
      pseudoIndex: parsed.pseudoIndex ?? {},
      pinHashes,
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
      bugBounties: Array.isArray(parsed.bugBounties) ? parsed.bugBounties : [],
      adminConfig: {
        ...DEFAULT_ADMIN_CONFIG,
        ...(parsed.adminConfig ?? {}),
      },
      adminPasscodeHash: parsed.adminPasscodeHash ?? null,
    };
    if (migratedHarvestTs) {
      await persistDb();
    }
  } catch {
    dbCache = structuredClone(DEFAULT_DB);
    await persistDb();
  }
}

async function persistDb(): Promise<void> {
  if (!dbCache) return;
  const snapshot = JSON.stringify(dbCache, null, 2);
  writeQueue = writeQueue.then(async () => {
    const tmpPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tmpPath, snapshot, 'utf-8');
    await fs.rename(tmpPath, DB_PATH);
  });
  return writeQueue;
}

function getDb(): DatabaseSchema {
  if (!dbCache) {
    dbCache = structuredClone(DEFAULT_DB);
  }
  return dbCache;
}

export function sanitizePseudo(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9À-ÿ _-]/g, '').slice(0, 22);
}

export function sanitizeClassCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
  return clean.length > 0 ? clean : undefined;
}

function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasscodeHash(passcode: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function issuePlayerToken(playerId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  playerTokens.set(token, {
    playerId,
    expiresAt: Date.now() + 1000 * 60 * 60 * 8,
  });
  return token;
}

export function validatePlayerToken(authHeader: string | undefined, expectedPlayerId?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const entry = playerTokens.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    playerTokens.delete(token);
    return null;
  }
  if (expectedPlayerId && entry.playerId !== expectedPlayerId) {
    return null;
  }
  return entry.playerId;
}

export async function authenticateOrRegisterProfile(params: {
  rawPseudo: string;
  pin: string;
  classCode?: string;
  knownLastHarvestAt?: number;
}): Promise<{ profile: PlayerProfile; sessionToken: string; isNewProfile: boolean }> {
  const pseudo = sanitizePseudo(params.rawPseudo);
  if (pseudo.length < 2) {
    throw new Error('Le pseudo doit contenir au moins 2 caractères.');
  }
  const cleanPin = params.pin.trim();
  if (cleanPin.length < 4) {
    throw new Error('Le code PIN personnel doit contenir au moins 4 caractères.');
  }
  const classCode = sanitizeClassCode(params.classCode);

  const now = Date.now();
  const safeKnownHarvest =
    typeof params.knownLastHarvestAt === 'number' &&
    Number.isFinite(params.knownLastHarvestAt) &&
    params.knownLastHarvestAt > 0 &&
    params.knownLastHarvestAt <= now
      ? params.knownLastHarvestAt
      : 0;

  const db = getDb();
  const key = pseudo.toLowerCase();
  const existingId = db.pseudoIndex[key];

  if (existingId && db.profiles[existingId]) {
    const existingHash = db.pinHashes[existingId];
    if (existingHash) {
      if (!verifyPasscodeHash(cleanPin, existingHash)) {
        throw new Error('Code PIN incorrect pour ce profil. Demandez à l’enseignant si vous l’avez oublié.');
      }
    } else {
      db.pinHashes[existingId] = hashPasscode(cleanPin);
    }

    const hadMissingHarvest = !(
      typeof db.profiles[existingId].baseLayout?.lastHarvestAt === 'number' &&
      db.profiles[existingId].baseLayout.lastHarvestAt > 0
    );
    const normalized = normalizeProfile(db.profiles[existingId], true);
    if (classCode) {
      normalized.classCode = classCode;
    }
    const synced = syncStreakAndQuests(normalized, now);
    if (
      hadMissingHarvest ||
      safeKnownHarvest > normalized.baseLayout.lastHarvestAt ||
      synced ||
      !existingHash ||
      classCode
    ) {
      if (safeKnownHarvest > normalized.baseLayout.lastHarvestAt) {
        normalized.baseLayout.lastHarvestAt = safeKnownHarvest;
      }
      normalized.updatedAt = now;
      db.profiles[existingId] = normalized;
      await persistDb();
    } else {
      db.profiles[existingId] = normalized;
    }
    return {
      profile: normalized,
      sessionToken: issuePlayerToken(existingId),
      isNewProfile: false,
    };
  }

  const today = todayIsoDate(now);
  const id = `plr_${crypto.randomBytes(6).toString('hex')}`;
  const profile: PlayerProfile = {
    id,
    pseudo,
    classCode,
    hasPin: true,
    onboardingCompleted: false,
    level: 1,
    xp: 0,
    credits: 35,
    elo: 1000,
    league: computeLeagueFromElo(1000),
    streakDays: 1,
    lastActiveDate: today,
    completedMissions: {},
    commonMistakes: {},
    dailyQuestDate: today,
    dailyQuests: buildDailyQuestsForDate(today),
    cliStats: {
      commandsRun: 0,
      commandsSucceeded: 0,
      scansRun: 0,
      blocksRun: 0,
      exploitsRun: 0,
    },
    unlockedCardIds: [...STARTER_CARD_IDS],
    trophies: [],
    baseLayout: {
      ...structuredClone(DEFAULT_BASE_LAYOUT),
      lastHarvestAt: now,
    },
    stats: {
      wins: 0,
      draws: 0,
      losses: 0,
      matchesPlayed: 0,
      raidsWon: 0,
      bestCaptureSec: null,
      threatsCountered: 0,
    },
    updatedAt: now,
  };

  db.profiles[id] = profile;
  db.pseudoIndex[key] = id;
  db.pinHashes[id] = hashPasscode(cleanPin);
  await persistDb();

  return {
    profile,
    sessionToken: issuePlayerToken(id),
    isNewProfile: true,
  };
}

export async function completePlayerOnboarding(playerId: string): Promise<PlayerProfile> {
  const db = getDb();
  const existing = db.profiles[playerId];
  if (!existing) {
    throw new Error('Profil introuvable.');
  }
  const normalized = normalizeProfile(existing, Boolean(db.pinHashes[playerId]));
  if (!normalized.onboardingCompleted) {
    normalized.onboardingCompleted = true;
    normalized.updatedAt = Date.now();
    db.profiles[playerId] = normalized;
    await persistDb();
  }
  return normalized;
}

export function getProfileById(playerId: string): PlayerProfile | null {
  const db = getDb();
  const p = db.profiles[playerId];
  if (!p) return null;
  const normalized = normalizeProfile(p, Boolean(db.pinHashes[playerId]));
  db.profiles[playerId] = normalized;
  return normalized;
}

export function listAllProfiles(): PlayerProfile[] {
  const db = getDb();
  return Object.values(db.profiles)
    .map((p) => normalizeProfile(p, Boolean(db.pinHashes[p.id])))
    .sort((a, b) => (b.elo !== a.elo ? b.elo - a.elo : b.xp - a.xp));
}

export async function deletePlayerProfile(playerId: string): Promise<boolean> {
  const db = getDb();
  const target = db.profiles[playerId];
  if (!target) return false;
  delete db.profiles[playerId];
  delete db.pinHashes[playerId];
  const key = target.pseudo.toLowerCase();
  if (db.pseudoIndex[key] === playerId) {
    delete db.pseudoIndex[key];
  }
  await persistDb();
  return true;
}

export function getPublicLeaderboard(classFilter?: string) {
  const cleanClass = sanitizeClassCode(classFilter);
  return listAllProfiles()
    .filter((p) => !cleanClass || p.classCode === cleanClass)
    .slice(0, 50)
    .map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      pseudo: p.pseudo,
      classCode: p.classCode,
      level: p.level,
      elo: p.elo,
      league: p.league,
      coreLevel: p.baseLayout.coreLevel,
      wins: p.stats.wins,
      raidsWon: p.stats.raidsWon,
      threatsCountered: p.stats.threatsCountered,
      trophiesCount: p.trophies.length,
      xp: p.xp,
    }));
}

export async function unlockCardForProfile(
  playerId: string,
  cardId: string,
): Promise<PlayerProfile> {
  const db = getDb();
  const profile = db.profiles[playerId];
  if (!profile) throw new Error('Profil introuvable.');
  const card = CYBER_CARDS.find((c) => c.id === cardId);
  if (!card) throw new Error('Carte inconnue.');
  if (profile.unlockedCardIds.includes(cardId)) return profile;
  if (profile.level < card.requiredLevel) {
    throw new Error(`Niveau ${card.requiredLevel} requis pour débloquer cette carte.`);
  }
  if (profile.credits < card.unlockCost) {
    throw new Error(`Crédits insuffisants (${card.unlockCost} requis).`);
  }

  profile.credits -= card.unlockCost;
  profile.unlockedCardIds = [...profile.unlockedCardIds, cardId];
  if (profile.unlockedCardIds.length >= 12 && !profile.trophies.includes('mitre_analyst')) {
    profile.trophies = [...profile.trophies, 'mitre_analyst'];
  }
  if (profile.unlockedCardIds.length >= 20 && !profile.trophies.includes('mitre_master')) {
    profile.trophies = [...profile.trophies, 'mitre_master'];
  }
  profile.updatedAt = Date.now();
  await persistDb();
  return profile;
}

function formatRemainingCooldown(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

export async function harvestBaseResources(playerId: string): Promise<{
  profile: PlayerProfile;
  creditsGain: number;
  patchesGain: number;
  availabilityScore: number;
  harvestMultiplier: number;
  penaltySummary: string | null;
}> {
  const db = getDb();
  const profile = db.profiles[playerId];
  if (!profile) throw new Error('Profil introuvable.');

  const cooldownMin = Math.max(5, Math.min(360, db.adminConfig.harvestCooldownMinutes || 300));
  const cooldownMs = cooldownMin * 60 * 1000;

  const now = Date.now();
  let lastHarvestAt = profile.baseLayout.lastHarvestAt || 0;
  if (lastHarvestAt <= 0) {
    lastHarvestAt = now;
    profile.baseLayout.lastHarvestAt = now;
    profile.updatedAt = now;
    await persistDb();
  }
  const elapsedMs = now - lastHarvestAt;
  if (elapsedMs < cooldownMs) {
    const remainingMs = cooldownMs - elapsedMs;
    throw new Error(
      `Récolte limitée à une fois toutes les ${cooldownMin >= 60 ? `${Math.round(cooldownMin / 60)}h` : `${cooldownMin} min`}. Prochaine récolte dans ${formatRemainingCooldown(remainingMs)}.`,
    );
  }

  const telemetryPower = profile.baseLayout.buildings
    .filter((b) => b.cardId === 'def_telemetry_hub')
    .reduce((sum, b) => sum + b.level, 0);
  const patchPower = profile.baseLayout.buildings
    .filter((b) => b.cardId === 'def_patch_factory')
    .reduce((sum, b) => sum + b.level, 0);

  const audit = evaluateBaseAudit(profile.baseLayout);
  const mult = db.adminConfig.creditMultiplier || 1;
  const baseCredits = (18 + profile.baseLayout.coreLevel * 8 + telemetryPower * 12) * mult;
  const basePatches = 10 + profile.baseLayout.coreLevel * 4 + patchPower * 10;

  const creditsGain = Math.max(6, Math.round(baseCredits * audit.harvestMultiplier));
  const patchesGain = Math.max(4, Math.round(basePatches * audit.harvestMultiplier));

  profile.credits += creditsGain;
  profile.baseLayout.patches += patchesGain;
  profile.baseLayout.lastHarvestAt = now;
  profile.updatedAt = now;
  await persistDb();
  return {
    profile,
    creditsGain,
    patchesGain,
    availabilityScore: audit.availabilityScore,
    harvestMultiplier: audit.harvestMultiplier,
    penaltySummary: audit.harvestPenaltySummary,
  };
}

export async function updateBaseConfig(
  playerId: string,
  mapId: MapId,
  matrixTheme: MatrixTheme,
): Promise<PlayerProfile> {
  const db = getDb();
  const profile = db.profiles[playerId];
  if (!profile) throw new Error('Profil introuvable.');
  if (MAP_DEFINITIONS[mapId]) {
    profile.baseLayout.mapId = mapId;
  }
  profile.baseLayout.matrixTheme = matrixTheme === 'blue' ? 'blue' : 'green';
  profile.updatedAt = Date.now();
  await persistDb();
  return profile;
}

export async function mutateBaseBuilding(params: {
  playerId: string;
  slotId: string;
  action: 'place' | 'remove' | 'upgrade';
  cardId?: string;
}): Promise<PlayerProfile> {
  const db = getDb();
  const profile = db.profiles[params.playerId];
  if (!profile) throw new Error('Profil introuvable.');

  const mapDef = MAP_DEFINITIONS[profile.baseLayout.mapId];
  const slot = mapDef.slots.find((s) => s.id === params.slotId);
  if (!slot) throw new Error('Emplacement réseau invalide.');

  const maxAllowed = getMaxModulesForLevel(profile.level) + Math.max(0, profile.baseLayout.coreLevel - 1);
  const existingIdx = profile.baseLayout.buildings.findIndex((b) => b.slotId === params.slotId);

  if (params.action === 'remove') {
    if (existingIdx !== -1) profile.baseLayout.buildings.splice(existingIdx, 1);
  } else if (params.action === 'upgrade') {
    if (existingIdx === -1) throw new Error('Aucun module à améliorer ici.');
    const b = profile.baseLayout.buildings[existingIdx];
    if (b.level >= 3) throw new Error('Ce module est déjà au niveau maximal (3).');
    const costPatches = b.level * 12;
    if (profile.baseLayout.patches < costPatches) {
      throw new Error(`Correctifs insuffisants (${costPatches} requis).`);
    }
    profile.baseLayout.patches -= costPatches;
    b.level += 1;
  } else if (params.action === 'place') {
    const cardId = String(params.cardId ?? '');
    const card = CYBER_CARDS.find((c) => c.id === cardId && c.role === 'DEFENSE');
    if (!card) throw new Error('Module défensif invalide.');
    if (!profile.unlockedCardIds.includes(cardId)) {
      throw new Error('Débloquez cette carte dans l’Arsenal d’abord.');
    }
    if (card.id === 'def_backup') {
      throw new Error('Secours N1 est une carte active de combat, pas un bâtiment permanent.');
    }
    if (existingIdx === -1) {
      if (profile.baseLayout.buildings.length >= maxAllowed) {
        throw new Error(`Capacité maximale atteinte (${maxAllowed} bâtiments). Améliorez votre Noyau !`);
      }
      profile.baseLayout.buildings.push({
        slotId: params.slotId,
        cardId,
        level: 1,
        config: getDefaultNodeConfig(cardId, slot.zone),
      });
    } else {
      profile.baseLayout.buildings[existingIdx] = {
        slotId: params.slotId,
        cardId,
        level: 1,
        config: getDefaultNodeConfig(cardId, slot.zone),
      };
    }
  }

  profile.updatedAt = Date.now();
  await persistDb();
  return profile;
}

export async function configureBaseBuildingCli(params: {
  playerId: string;
  command: string;
}): Promise<{
  profile: PlayerProfile;
  entries: CliLogEntry[];
  audit: BaseAuditReport;
  configChanged: boolean;
  feedback: string;
}> {
  const db = getDb();
  const profile = db.profiles[params.playerId];
  if (!profile) throw new Error('Profil introuvable.');

  const result = executeBaseConfigCli({
    rawCommand: params.command,
    baseLayout: profile.baseLayout,
  });

  if (result.configChanged && result.updatedBuildings) {
    profile.baseLayout = {
      ...profile.baseLayout,
      buildings: result.updatedBuildings,
    };
    profile.updatedAt = Date.now();
    await persistDb();
  }

  return {
    profile,
    entries: result.entries,
    audit: result.audit,
    configChanged: result.configChanged,
    feedback: result.feedback,
  };
}

export async function upgradeCoreLevel(playerId: string): Promise<PlayerProfile> {
  const db = getDb();
  const profile = db.profiles[playerId];
  if (!profile) throw new Error('Profil introuvable.');
  if (profile.baseLayout.coreLevel >= 5) {
    throw new Error('Votre Noyau Central est déjà au niveau maximal (5).');
  }
  const cost = getCoreUpgradeCost(profile.baseLayout.coreLevel);
  if (profile.credits < cost.credits || profile.baseLayout.patches < cost.patches) {
    throw new Error(`Ressources insuffisantes (${cost.credits} crédits et ${cost.patches} correctifs requis).`);
  }
  profile.credits -= cost.credits;
  profile.baseLayout.patches -= cost.patches;
  profile.baseLayout.coreLevel += 1;
  profile.xp += 45;
  profile.level = computeLevelFromXp(profile.xp);
  profile.updatedAt = Date.now();
  await persistDb();
  return profile;
}

// === Server-Authoritative Campaign Sessions with Procedural Targets ===
function randOctet(): number {
  return 20 + Math.floor(Math.random() * 195);
}

function randMaliciousPid(): number {
  const candidates = [4118, 5284, 6190, 6732, 7420, 8145, 8891, 9034];
  const base = candidates[Math.floor(Math.random() * candidates.length)];
  return base + Math.floor(Math.random() * 80);
}

function toSessionSnapshot(s: InternalMissionSession): MissionSessionSnapshot {
  const hintStepMinutes = Math.max(1, Math.min(30, getDb().adminConfig.hintStepMinutes || 10));
  return {
    sessionId: s.sessionId,
    missionId: s.missionId,
    startedAt: s.startedAt,
    currentStepStartedAt: s.currentStepStartedAt,
    hintStepMinutes,
    currentStepIndex: s.currentStepIndex,
    completedStepIds: [...s.completedStepIds],
    hintsUsedByStep: { ...s.hintsUsedByStep },
    totalHintsUsed: s.totalHintsUsed,
    helpUsedCount: s.helpUsedCount,
    mistakesCount: s.mistakesCount,
    mistakesLog: [...s.mistakesLog],
    availabilityScore: s.availabilityScore,
    securityScore: s.securityScore,
    commandsHistory: [...s.commandsHistory],
    mitreTags: [...s.mitreTags],
  };
}

export function startMissionSession(playerId: string, missionId: string): {
  session: MissionSessionSnapshot;
  initialPorts: NetworkServicePort[];
  initialLogs: SyslogEvent[];
} {
  const db = getDb();
  const profile = getProfileById(playerId);
  if (!profile) throw new Error('Profil introuvable.');
  const mission = CAMPAIGN_MISSIONS.find((m) => m.id === missionId);
  if (!mission) throw new Error('Mission introuvable.');

  if (db.adminConfig.progressiveChapters && mission.chapter > 1) {
    const prevChapter = CAMPAIGN_MISSIONS.find((m) => m.chapter === mission.chapter - 1);
    if (prevChapter && !profile.completedMissions[prevChapter.id]) {
      throw new Error(`Chapitre verrouillé : terminez d’abord le Chapitre ${prevChapter.chapter}.`);
    }
  }

  const attackerIp = `198.51.100.${randOctet()}`;
  const c2Ip = `203.0.113.${randOctet()}`;
  const maliciousPid = randMaliciousPid();
  const compromisedSector: 'A' | 'B' | 'C' =
    mission.chapter === 6 ? (Math.random() < 0.5 ? 'B' : 'C') : 'B';

  const ports = mission.initialPorts.map((p) => {
    const clone = { ...p };
    if (mission.chapter === 6 && clone.service === 'smb') {
      clone.sector = compromisedSector;
      clone.ip = compromisedSector === 'B' ? '10.40.2.12' : '10.40.3.18';
    }
    return clone;
  });

  const logs: SyslogEvent[] = mission.initialLogs.map((l) => {
    const clone = { ...l };
    if (mission.chapter === 2 && clone.level === 'CRIT') {
      clone.sourceIp = attackerIp;
      clone.pid = maliciousPid;
      clone.message = clone.message.replace(/198\.51\.100\.\d+/g, attackerIp).replace(/\b4412\b/g, String(maliciousPid));
    } else if (mission.chapter === 4 && clone.level !== 'INFO') {
      clone.sourceIp = c2Ip;
      clone.pid = maliciousPid;
      clone.message = clone.message.replace(/203\.0\.113\.\d+/g, c2Ip);
    } else if (mission.chapter === 6 && clone.level !== 'INFO') {
      const secIp = compromisedSector === 'B' ? '10.40.2.12' : '10.40.3.18';
      clone.pid = maliciousPid;
      if (clone.sector !== 'CORE') clone.sector = compromisedSector;
      clone.sourceIp = secIp;
      clone.message = clone.message
        .replace(/sector [BC]/g, `sector ${compromisedSector}`)
        .replace(/10\.40\.\d+\.\d+/g, secIp)
        .replace(/\b8891\b/g, String(maliciousPid));
    }
    return clone;
  });

  if (mission.role === 'DEFENSE' && !logs.some((l) => l.sourceIp === '10.10.0.5')) {
    logs.unshift({
      id: `log_noise_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: Date.now() - 18000,
      level: 'INFO',
      sourceIp: '10.10.0.5',
      sector: 'A',
      pid: 1021,
      mitreId: 'M1047',
      message: 'CRON[1021]: Supervision Prometheus healthcheck HTTP 200 OK from 10.10.0.5',
    });
  }

  const webPort = ports.find((p) => p.port === 80 || p.port === 443);
  const sshPort = ports.find((p) => p.port === 22);

  const sessionId = `msess_${crypto.randomBytes(6).toString('hex')}`;
  const nowTs = Date.now();
  const internal: InternalMissionSession = {
    sessionId,
    playerId,
    missionId,
    startedAt: nowTs,
    currentStepStartedAt: nowTs,
    currentStepIndex: 0,
    completedStepIds: [],
    hintsUsedByStep: {},
    totalHintsUsed: 0,
    helpUsedCount: 0,
    mistakesCount: 0,
    mistakesLog: [],
    availabilityScore: 100,
    securityScore: 100,
    commandsHistory: [],
    mitreTags: [],
    blockedIps: [],
    pivotReached: false,
    truth: {
      attackerIp,
      c2Ip,
      maliciousPid,
      compromisedSector,
      targetSector: mission.chapter === 5 ? 'C' : 'CORE',
      webIp: webPort?.ip ?? mission.targetIp,
      sshIp: sshPort?.ip ?? mission.targetIp,
    },
    ports,
    logs,
    completed: false,
  };

  missionSessions.set(sessionId, internal);
  return {
    session: toSessionSnapshot(internal),
    initialPorts: ports,
    initialLogs: logs,
  };
}

export function revealMissionHint(params: {
  playerId: string;
  sessionId: string;
  tier: 1 | 2 | 3;
}): { hintText: string; tier: 1 | 2 | 3; session: MissionSessionSnapshot } {
  const internal = missionSessions.get(params.sessionId);
  if (!internal || internal.playerId !== params.playerId) {
    throw new Error('Session de mission introuvable.');
  }
  const mission = CAMPAIGN_MISSIONS.find((m) => m.id === internal.missionId);
  if (!mission) throw new Error('Mission introuvable.');
  const step = mission.steps[Math.min(mission.steps.length - 1, internal.currentStepIndex)];
  if (!step) throw new Error('Toutes les étapes sont déjà terminées.');

  const tier = params.tier === 3 ? 3 : params.tier === 2 ? 2 : 1;
  const prevRevealed = internal.hintsUsedByStep[step.id] ?? 0;

  // Enforce staggered unlock timer per tier (e.g. 10 min, 20 min, 30 min) on newly unlocked tiers
  if (tier > prevRevealed) {
    const hintStepMinutes = Math.max(1, Math.min(30, getDb().adminConfig.hintStepMinutes || 10));
    const requiredMs = tier * hintStepMinutes * 60 * 1000;
    const elapsedStepMs = Date.now() - internal.currentStepStartedAt;
    if (elapsedStepMs < requiredMs) {
      const remainingMs = requiredMs - elapsedStepMs;
      throw new Error(
        `Indice ${tier} verrouillé : patientez encore ${formatRemainingCooldown(remainingMs)} (déblocage à ${tier * hintStepMinutes} min).`,
      );
    }
    internal.totalHintsUsed += tier - prevRevealed;
    internal.hintsUsedByStep[step.id] = tier;
  }

  const rawHint = step.hints[tier - 1] ?? step.hints[0];
  const resolved = rawHint
    .replaceAll('{{attackerIp}}', internal.truth.attackerIp)
    .replaceAll('{{c2Ip}}', internal.truth.c2Ip)
    .replaceAll('{{maliciousPid}}', String(internal.truth.maliciousPid))
    .replaceAll('{{compromisedSector}}', internal.truth.compromisedSector);

  return {
    hintText: resolved,
    tier,
    session: toSessionSnapshot(internal),
  };
}

export async function runMissionCommand(params: {
  playerId: string;
  sessionId: string;
  command: string;
}): Promise<{
  entries: CliLogEntry[];
  effects: CliExecutionEffects;
  stepCompleted: boolean;
  feedback?: string;
  session: MissionSessionSnapshot;
  profile: PlayerProfile;
}> {
  const internal = missionSessions.get(params.sessionId);
  if (!internal || internal.playerId !== params.playerId) {
    throw new Error('Session de mission introuvable ou expirée. Relancez la mission.');
  }
  const mission = CAMPAIGN_MISSIONS.find((m) => m.id === internal.missionId);
  if (!mission) throw new Error('Mission introuvable.');

  const cleanCmd = params.command.trim().slice(0, 240);
  const cliRes = executeSandboxedCliCommand(cleanCmd, {
    role: mission.role,
    mapId: mission.mapId,
    ports: internal.ports,
    syslogEvents: internal.logs,
    defenses: [],
    attacks: [],
    blockedIps: internal.blockedIps,
    pivotToCoreReached: internal.pivotReached,
  });

  if (cleanCmd) {
    internal.commandsHistory = [...internal.commandsHistory, cleanCmd].slice(-40);
  }
  if (cliRes.effects.mitreId && !internal.mitreTags.includes(cliRes.effects.mitreId)) {
    internal.mitreTags.push(cliRes.effects.mitreId);
  }
  if (cliRes.effects.blockIp && !internal.blockedIps.includes(cliRes.effects.blockIp)) {
    internal.blockedIps.push(cliRes.effects.blockIp);
  }
  if (cliRes.effects.pivotReached) {
    internal.pivotReached = true;
  }

  let stepCompleted = false;
  let feedback: string | undefined;

  if (cliRes.effects.cmd === 'help') {
    internal.helpUsedCount += 1;
    const totalHelpPct = Math.min(64, internal.helpUsedCount * 8);
    cliRes.entries.push({
      id: `help_cost_${Date.now()}`,
      timestamp: Date.now(),
      kind: 'alert',
      text: `Coût aide terminal : -8% sur les crédits de cette mission (cumul aide : -${totalHelpPct}%).`,
    });
    feedback = `Aide affichée (-8% sur les crédits gagnés · cumul aide -${totalHelpPct}%).`;
  }

  if (internal.currentStepIndex < mission.steps.length) {
    const val = validateMissionStepCommand({
      rawCommand: cleanCmd,
      mission,
      stepIndex: internal.currentStepIndex,
      truth: internal.truth,
      effects: cliRes.effects,
      pivotReached: internal.pivotReached,
      ports: internal.ports,
    });

    if (typeof val.availabilityDelta === 'number' && val.availabilityDelta < 0) {
      internal.availabilityScore = Math.max(0, internal.availabilityScore + val.availabilityDelta);
    }

    if (val.mistakeTag) {
      internal.mistakesCount += 1;
      internal.securityScore = Math.max(10, internal.securityScore - 8);
      if (val.feedback) {
        internal.mistakesLog = [...internal.mistakesLog, `${cleanCmd} -> ${val.feedback}`].slice(-12);
      } else {
        internal.mistakesLog = [...internal.mistakesLog, `${cleanCmd} (${val.mistakeTag})`].slice(-12);
      }

      const db = getDb();
      const rawProf = db.profiles[params.playerId];
      if (rawProf) {
        rawProf.commonMistakes = rawProf.commonMistakes ?? {};
        rawProf.commonMistakes[val.mistakeTag] = (rawProf.commonMistakes[val.mistakeTag] ?? 0) + 1;
      }
    }

    if (val.feedback) {
      feedback = val.feedback;
    }

    if (val.stepCompleted) {
      const currentStep = mission.steps[internal.currentStepIndex];
      if (currentStep && !internal.completedStepIds.includes(currentStep.id)) {
        internal.completedStepIds.push(currentStep.id);
      }
      internal.currentStepIndex += 1;
      internal.currentStepStartedAt = Date.now();
      stepCompleted = true;
    }
  }

  const updatedProfile =
    (await recordCliProgress(params.playerId, cliRes.effects.questCategory, cliRes.effects.commandValid)) ??
    getProfileById(params.playerId)!;

  return {
    entries: cliRes.entries,
    effects: cliRes.effects,
    stepCompleted,
    feedback,
    session: toSessionSnapshot(internal),
    profile: updatedProfile,
  };
}

export async function completeCampaignMission(params: {
  playerId: string;
  sessionId: string;
  quizAnswers?: number[];
}): Promise<{
  profile: PlayerProfile;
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
}> {
  const internal = missionSessions.get(params.sessionId);
  if (!internal || internal.playerId !== params.playerId) {
    throw new Error('Session de mission introuvable.');
  }
  if (internal.completed) {
    throw new Error('Cette session de mission a déjà été validée.');
  }

  const db = getDb();
  const raw = db.profiles[params.playerId];
  if (!raw) throw new Error('Profil introuvable.');
  const profile = normalizeProfile(raw, Boolean(db.pinHashes[params.playerId]));

  const mission = CAMPAIGN_MISSIONS.find((m) => m.id === internal.missionId);
  if (!mission) throw new Error('Mission introuvable.');

  if (internal.completedStepIds.length < mission.steps.length) {
    throw new Error('Complétez toutes les étapes vérifiées côté serveur avant de valider la mission.');
  }

  // Authoritative server timer (never trust client elapsedSec)
  const elapsedSec = Math.max(4, Math.round((Date.now() - internal.startedAt) / 1000));

  const quizAnswers = Array.isArray(params.quizAnswers) ? params.quizAnswers : [];
  const quizResults = mission.quizQuestions.map((q, idx) => {
    const selected = quizAnswers[idx];
    const correct = selected === q.correctIndex;
    return {
      questionId: q.id,
      correct,
      explanation: q.explanation,
    };
  });
  const quizCorrect = quizResults.filter((r) => r.correct).length;
  const quizTotal = mission.quizQuestions.length;

  // Multi-criteria stars: zero error + zero hints + par time + perfect quiz + availability >= 95
  let stars: 1 | 2 | 3 = 1;
  if (
    internal.mistakesCount === 0 &&
    internal.totalHintsUsed === 0 &&
    elapsedSec <= mission.parTimeSec &&
    quizCorrect === quizTotal &&
    internal.availabilityScore >= 95
  ) {
    stars = 3;
  } else if (
    internal.mistakesCount <= 2 &&
    internal.totalHintsUsed <= 2 &&
    internal.availabilityScore >= 60 &&
    quizCorrect >= Math.max(1, quizTotal - 1)
  ) {
    stars = 2;
  }

  const prevRecord = profile.completedMissions[mission.id];
  const firstClear = !prevRecord;
  const mult = db.adminConfig.creditMultiplier || 1;

  // Progressive loot penalty: -12% per hint on credits & patches (max -75%), plus -8% per terminal help call on credits (max -64%, combined credit cap -85%)
  const hintPenaltyPct = Math.min(75, internal.totalHintsUsed * 12);
  const helpPenaltyPct = Math.min(64, internal.helpUsedCount * 8);
  const creditPenaltyPct = Math.min(85, hintPenaltyPct + helpPenaltyPct);
  const creditLootFactor = Math.max(0.15, 1 - creditPenaltyPct / 100);
  const patchLootFactor = Math.max(0.25, 1 - hintPenaltyPct / 100);

  // Prevent credit farming on repeat clears
  let creditsEarned = 0;
  let patchesEarned = 0;
  let xpEarned = 0;
  if (firstClear) {
    const starBonus = stars === 3 ? 1 : stars === 2 ? 0.85 : 0.7;
    creditsEarned = Math.max(1, Math.round(mission.rewardCredits * starBonus * creditLootFactor * mult));
    patchesEarned = Math.max(1, Math.round(mission.rewardPatches * starBonus * patchLootFactor));
    xpEarned = Math.round(mission.rewardXp * starBonus);
  } else if (stars > prevRecord.stars) {
    creditsEarned = Math.max(1, Math.round(15 * creditLootFactor * mult));
    patchesEarned = Math.max(1, Math.round(5 * patchLootFactor));
    xpEarned = 20;
  } else {
    xpEarned = 10;
  }

  internal.completed = true;
  profile.credits += creditsEarned;
  profile.baseLayout.patches += patchesEarned;
  profile.xp += xpEarned;
  profile.level = computeLevelFromXp(profile.xp);
  profile.elo = Math.max(400, profile.elo + (firstClear ? 10 : stars > (prevRecord?.stars ?? 0) ? 4 : 0));
  profile.league = computeLeagueFromElo(profile.elo);

  const updatedRecord: MissionCompletionRecord = {
    missionId: mission.id,
    stars: prevRecord ? (Math.max(prevRecord.stars, stars) as 1 | 2 | 3) : stars,
    bestTimeSec: prevRecord ? Math.min(prevRecord.bestTimeSec, elapsedSec) : elapsedSec,
    bestAvailability: prevRecord
      ? Math.max(prevRecord.bestAvailability ?? 100, internal.availabilityScore)
      : internal.availabilityScore,
    quizScore: prevRecord
      ? Math.max(prevRecord.quizScore ?? 0, quizCorrect)
      : quizCorrect,
    completedAt: Date.now(),
  };
  profile.completedMissions = {
    ...profile.completedMissions,
    [mission.id]: updatedRecord,
  };

  advanceDailyQuests(profile, 'missions_won', 1);

  if (
    CAMPAIGN_MISSIONS.every((m) => Boolean(profile.completedMissions[m.id])) &&
    !profile.trophies.includes('campaign_veteran')
  ) {
    profile.trophies = [...profile.trophies, 'campaign_veteran'];
  }

  profile.updatedAt = Date.now();
  db.profiles[params.playerId] = profile;
  await persistDb();

  return {
    profile,
    stars,
    creditsEarned,
    patchesEarned,
    xpEarned,
    firstClear,
    elapsedSec,
    mistakesCount: internal.mistakesCount,
    totalHintsUsed: internal.totalHintsUsed,
    helpUsedCount: internal.helpUsedCount,
    hintPenaltyPct,
    helpPenaltyPct,
    creditPenaltyPct,
    availabilityScore: internal.availabilityScore,
    quizCorrect,
    quizTotal,
    quizResults,
    mistakesLog: internal.mistakesLog,
  };
}

// === Bug Bounty Exercice ===
export async function submitBugBounty(params: {
  playerId: string;
  category: string;
  detail: string;
}): Promise<{ report: BugBountyReport; profile: PlayerProfile }> {
  const db = getDb();
  const profile = db.profiles[params.playerId];
  if (!profile) throw new Error('Profil introuvable.');
  const detail = params.detail.trim().slice(0, 320);
  if (detail.length < 10) {
    throw new Error('Décrivez précisément l’anomalie observée (10 caractères min).');
  }
  const report: BugBountyReport = {
    id: `bug_${crypto.randomBytes(4).toString('hex')}`,
    playerId: profile.id,
    pseudo: profile.pseudo,
    category: params.category.trim().slice(0, 60) || 'Technique',
    detail,
    createdAt: Date.now(),
    status: 'open',
  };
  db.bugBounties = [report, ...db.bugBounties].slice(0, 100);
  profile.xp += 15;
  profile.level = computeLevelFromXp(profile.xp);
  profile.updatedAt = Date.now();
  await persistDb();
  return { report, profile };
}

export function listBugBounties(): BugBountyReport[] {
  return getDb().bugBounties;
}

export async function rewardBugBounty(reportId: string): Promise<BugBountyReport | null> {
  const db = getDb();
  const item = db.bugBounties.find((b) => b.id === reportId);
  if (!item) return null;
  if (item.status !== 'validated') {
    item.status = 'validated';
    const author = db.profiles[item.playerId];
    if (author) {
      author.credits += 30;
      author.xp += 25;
      author.level = computeLevelFromXp(author.xp);
    }
    await persistDb();
  }
  return item;
}

// === Asynchronous Raids ===
export function listRaidTargets(requestingPlayerId: string): RaidTargetSummary[] {
  const db = getDb();
  const playerTargets: RaidTargetSummary[] = Object.values(db.profiles)
    .filter((p) => p.id !== requestingPlayerId && p.baseLayout.buildings.length > 0)
    .slice(0, 12)
    .map((p) => {
      const audit = evaluateBaseAudit(p.baseLayout);
      return {
        targetId: p.id,
        pseudo: p.pseudo,
        level: p.level,
        coreLevel: p.baseLayout.coreLevel,
        mapId: p.baseLayout.mapId,
        matrixTheme: p.baseLayout.matrixTheme,
        buildings: p.baseLayout.buildings,
        estimatedLootCredits: 25 + p.baseLayout.coreLevel * 12,
        estimatedLootPatches: 10 + p.baseLayout.coreLevel * 6,
        isSystemFortress: false,
        securityScore: audit.securityScore,
        availabilityScore: audit.availabilityScore,
      };
    });

  const sysTargets: RaidTargetSummary[] = SYSTEM_FORTRESSES.map((sf) => {
    const audit = evaluateBaseAudit({
      coreLevel: sf.coreLevel,
      mapId: sf.mapId,
      matrixTheme: sf.matrixTheme,
      buildings: sf.buildings,
      patches: 0,
      lastHarvestAt: Date.now(),
    });
    return {
      ...sf,
      securityScore: audit.securityScore,
      availabilityScore: audit.availabilityScore,
    };
  });

  return [...playerTargets, ...sysTargets];
}

export async function completeRaidMission(params: {
  attackerId: string;
  targetId: string;
  capturedIds: string[];
  elapsedSec: number;
}): Promise<{
  profile: PlayerProfile;
  creditsEarned: number;
  patchesEarned: number;
  ruleBreakdown: RuleBreakdownEntry[];
}> {
  const db = getDb();
  const profile = db.profiles[params.attackerId];
  if (!profile) throw new Error('Profil introuvable.');

  const allTargets = listRaidTargets(params.attackerId);
  const target = allTargets.find((t) => t.targetId === params.targetId);
  const coreCaptured = params.capturedIds.includes('CORE');
  const outerCount = params.capturedIds.filter((id) => id === 'A' || id === 'B' || id === 'C').length;
  const success = coreCaptured || outerCount >= 2;

  const mult = db.adminConfig.creditMultiplier || 1;
  const baseCredits = target?.estimatedLootCredits ?? 30;
  const basePatches = target?.estimatedLootPatches ?? 15;
  const lootRatio = coreCaptured ? 1 : outerCount * 0.28 + 0.15;

  const creditsEarned = Math.round(baseCredits * lootRatio * mult);
  const patchesEarned = Math.round(basePatches * lootRatio);
  const xpEarned = success ? 45 : 15;

  profile.credits += creditsEarned;
  profile.baseLayout.patches += patchesEarned;
  profile.xp += xpEarned;
  profile.level = computeLevelFromXp(profile.xp);
  profile.stats.matchesPlayed += 1;
  if (success) {
    profile.stats.wins += 1;
    profile.stats.raidsWon += 1;
    profile.elo = Math.max(400, (profile.elo ?? 1000) + 14);
    advanceDailyQuests(profile, 'raids_won', 1);
    if (!profile.trophies.includes('first_win')) profile.trophies.push('first_win');
    if (!profile.trophies.includes('raid_conqueror')) profile.trophies.push('raid_conqueror');
  } else {
    profile.stats.losses += 1;
    profile.elo = Math.max(400, (profile.elo ?? 1000) - 6);
  }
  profile.league = computeLeagueFromElo(profile.elo);
  if (coreCaptured && params.elapsedSec <= 90 && !profile.trophies.includes('blitz_capture')) {
    profile.trophies.push('blitz_capture');
  }

  const ruleBreakdown = target
    ? buildRaidRuleBreakdown({
        baseLayout: {
          coreLevel: target.coreLevel,
          mapId: target.mapId,
          matrixTheme: target.matrixTheme,
          buildings: target.buildings,
          patches: 0,
          lastHarvestAt: Date.now(),
        },
        capturedIds: params.capturedIds,
        victoryForAttacker: success,
      })
    : [];

  const report: MatchReport = {
    id: `rep_${crypto.randomBytes(5).toString('hex')}`,
    roomCode: 'RAID',
    mode: 'RAID',
    mapId: target?.mapId ?? 'lycee',
    createdAt: Date.now(),
    durationSec: Math.max(5, Math.round(params.elapsedSec)),
    winnerSummary: success
      ? `Raid victorieux contre ${target?.pseudo ?? 'Bastion'}`
      : `Raid repoussé par ${target?.pseudo ?? 'Bastion'}`,
    players: [
      {
        playerId: profile.id,
        pseudo: profile.pseudo,
        finalResult: success ? 'WIN' : 'LOSS',
        creditsEarned,
        xpEarned,
        trophiesEarned: [],
      },
    ],
    objectivesSummary: {
      round1Captured: params.capturedIds,
      round2Captured: [],
    },
    mitreSummary: [],
    seasonName: db.adminConfig.seasonName,
  };

  db.reports = [report, ...db.reports].slice(0, 100);
  profile.updatedAt = Date.now();
  await persistDb();
  return { profile, creditsEarned, patchesEarned, ruleBreakdown };
}

export async function applyMatchRewards(params: {
  playerId: string;
  result: 'WIN' | 'DRAW' | 'LOSS';
  creditsEarned: number;
  xpEarned: number;
  trophiesEarned: string[];
  captureTimeSec?: number | null;
  threatsCountered?: number;
}): Promise<PlayerProfile | null> {
  const db = getDb();
  const rawProfile = db.profiles[params.playerId];
  if (!rawProfile) return null;
  const profile = normalizeProfile(rawProfile, Boolean(db.pinHashes[params.playerId]));

  profile.credits += Math.max(0, params.creditsEarned);
  profile.xp += Math.max(0, params.xpEarned);
  profile.level = computeLevelFromXp(profile.xp);
  profile.stats.matchesPlayed += 1;
  if (params.result === 'WIN') {
    profile.stats.wins += 1;
    profile.elo = Math.max(400, profile.elo + 24);
  } else if (params.result === 'DRAW') {
    profile.stats.draws += 1;
    profile.elo = Math.max(400, profile.elo + 4);
  } else {
    profile.stats.losses += 1;
    profile.elo = Math.max(400, profile.elo - 16);
  }
  profile.league = computeLeagueFromElo(profile.elo);
  advanceDailyQuests(profile, 'matches_played', 1);

  if (typeof params.threatsCountered === 'number' && params.threatsCountered > 0) {
    profile.stats.threatsCountered += params.threatsCountered;
  }
  if (
    typeof params.captureTimeSec === 'number' &&
    params.captureTimeSec > 0 &&
    (profile.stats.bestCaptureSec === null || params.captureTimeSec < profile.stats.bestCaptureSec)
  ) {
    profile.stats.bestCaptureSec = params.captureTimeSec;
  }

  for (const trophy of params.trophiesEarned) {
    if (!profile.trophies.includes(trophy)) {
      profile.trophies = [...profile.trophies, trophy];
    }
  }
  profile.updatedAt = Date.now();
  db.profiles[params.playerId] = profile;
  await persistDb();
  return profile;
}

export async function recordCliProgress(
  playerId: string,
  category: 'scan' | 'block' | 'exploit' | 'other',
  valid: boolean,
): Promise<PlayerProfile | null> {
  const db = getDb();
  const raw = db.profiles[playerId];
  if (!raw) return null;
  const profile = normalizeProfile(raw, Boolean(db.pinHashes[playerId]));

  profile.cliStats.commandsRun += 1;
  if (valid) {
    profile.cliStats.commandsSucceeded += 1;
    advanceDailyQuests(profile, 'cli_commands', 1);
    if (category === 'scan') {
      profile.cliStats.scansRun += 1;
      advanceDailyQuests(profile, 'scans_run', 1);
    } else if (category === 'block') {
      profile.cliStats.blocksRun += 1;
      advanceDailyQuests(profile, 'blocks_run', 1);
    } else if (category === 'exploit') {
      profile.cliStats.exploitsRun += 1;
    }
    if (profile.cliStats.commandsSucceeded >= 25 && !profile.trophies.includes('cli_operator')) {
      profile.trophies = [...profile.trophies, 'cli_operator'];
    }
  }

  profile.updatedAt = Date.now();
  db.profiles[playerId] = profile;
  await persistDb();
  return profile;
}

export async function claimDailyQuest(
  playerId: string,
  questId: string,
): Promise<PlayerProfile> {
  const db = getDb();
  const raw = db.profiles[playerId];
  if (!raw) throw new Error('Profil introuvable.');
  const profile = normalizeProfile(raw, Boolean(db.pinHashes[playerId]));

  const quest = profile.dailyQuests.find((q) => q.id === questId);
  if (!quest) throw new Error('Quête quotidienne introuvable.');
  if (quest.claimed) throw new Error('Récompense déjà réclamée.');
  if (quest.progress < quest.target) {
    throw new Error(`Objectif incomplet (${quest.progress}/${quest.target}).`);
  }

  const mult = db.adminConfig.creditMultiplier || 1;
  quest.claimed = true;
  profile.credits += Math.round(quest.rewardCredits * mult);
  profile.baseLayout.patches += quest.rewardPatches;
  profile.xp += quest.rewardXp;
  profile.level = computeLevelFromXp(profile.xp);
  profile.updatedAt = Date.now();
  db.profiles[playerId] = profile;
  await persistDb();
  return profile;
}

export async function awardTutorialReward(
  playerId: string,
  waveNumber: number,
  credits: number,
): Promise<PlayerProfile> {
  const db = getDb();
  const profile = db.profiles[playerId];
  if (!profile) throw new Error('Profil introuvable.');
  const mult = db.adminConfig.creditMultiplier || 1;
  const safeCredits = Math.round(Math.min(70, Math.max(10, credits)) * mult);
  profile.credits += safeCredits;
  profile.baseLayout.patches += 8;
  profile.xp += 35;
  profile.level = computeLevelFromXp(profile.xp);
  profile.stats.threatsCountered += 3;
  if (waveNumber >= 6 && !profile.trophies.includes('tutorial_master')) {
    profile.trophies = [...profile.trophies, 'tutorial_master'];
  }
  profile.updatedAt = Date.now();
  await persistDb();
  return profile;
}

export async function saveMatchReport(report: MatchReport): Promise<void> {
  const db = getDb();
  db.reports = [report, ...db.reports].slice(0, 100);
  await persistDb();
}

export function getMatchReports(): MatchReport[] {
  return getDb().reports;
}

export async function deleteMatchReport(reportId: string): Promise<void> {
  const db = getDb();
  db.reports = db.reports.filter((r) => r.id !== reportId);
  await persistDb();
}

export function getAdminConfig(): AdminConfig {
  return getDb().adminConfig;
}

export async function updateAdminConfig(next: Partial<AdminConfig>): Promise<AdminConfig> {
  const db = getDb();
  const cur = db.adminConfig;
  db.adminConfig = {
    seasonName: (next.seasonName ?? cur.seasonName).trim().slice(0, 80) || DEFAULT_ADMIN_CONFIG.seasonName,
    announcement: (next.announcement ?? cur.announcement).trim().slice(0, 260),
    weeklyChallenge: (next.weeklyChallenge ?? cur.weeklyChallenge).trim().slice(0, 200),
    creditMultiplier: Math.min(3, Math.max(0.5, Number(next.creditMultiplier ?? cur.creditMultiplier) || 1)),
    prepDurationSec: Math.min(90, Math.max(15, Number(next.prepDurationSec ?? cur.prepDurationSec) || 35)),
    assaultDurationSec: Math.min(180, Math.max(45, Number(next.assaultDurationSec ?? cur.assaultDurationSec) || 90)),
    harvestCooldownMinutes: Math.min(
      360,
      Math.max(5, Number(next.harvestCooldownMinutes ?? cur.harvestCooldownMinutes) || 300),
    ),
    hintStepMinutes: Math.min(
      30,
      Math.max(1, Number(next.hintStepMinutes ?? cur.hintStepMinutes) || 10),
    ),
    progressiveChapters:
      typeof next.progressiveChapters === 'boolean' ? next.progressiveChapters : cur.progressiveChapters,
    allowPublicRaids:
      typeof next.allowPublicRaids === 'boolean' ? next.allowPublicRaids : cur.allowPublicRaids,
  };
  await persistDb();
  return db.adminConfig;
}

// === Administrator Passcode Security (scrypt + env precedence) ===
const adminTokens = new Map<string, number>();

export function getAdminAuthStatus(): { configured: boolean; usingEnv: boolean } {
  const envCode = (process.env.ADMIN_PASSCODE ?? '').trim();
  if (envCode.length > 0) {
    return { configured: true, usingEnv: true };
  }
  return { configured: Boolean(getDb().adminPasscodeHash), usingEnv: false };
}

export async function setupInitialAdminPasscode(passcode: string): Promise<string> {
  const status = getAdminAuthStatus();
  if (status.configured) {
    throw new Error('Un code administrateur est déjà configuré.');
  }
  const clean = passcode.trim();
  if (clean.length < 4) {
    throw new Error('Le code administrateur doit contenir au moins 4 caractères.');
  }
  const db = getDb();
  db.adminPasscodeHash = hashPasscode(clean);
  await persistDb();
  return issueAdminToken();
}

export function verifyAdminLogin(passcode: string): string | null {
  const envCode = (process.env.ADMIN_PASSCODE ?? '').trim();
  const clean = passcode.trim();
  if (envCode.length > 0) {
    const a = Buffer.from(clean);
    const b = Buffer.from(envCode);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return issueAdminToken();
  }
  const stored = getDb().adminPasscodeHash;
  if (!stored) return null;
  if (!verifyPasscodeHash(clean, stored)) return null;
  return issueAdminToken();
}

function issueAdminToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminTokens.set(token, Date.now() + 1000 * 60 * 60 * 6);
  return token;
}

export function validateAdminToken(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const expiresAt = adminTokens.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    adminTokens.delete(token);
    return false;
  }
  return true;
}
