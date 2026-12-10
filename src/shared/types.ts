export type SideRole = 'DEFENSE' | 'ATTACK';
export type GameMode = 'SOLO_TUTORIAL' | '1V1' | '2V2' | 'RAID' | 'CAMPAIGN';
export type MatrixTheme = 'green' | 'blue';
export type MapId = 'lycee' | 'entreprise' | 'admin' | 'siteweb';
export type MatchPhase = 'LOBBY' | 'PREP' | 'ASSAULT' | 'ROUND_END' | 'MATCH_END';
export type LeagueId = 'bronze' | 'argent' | 'or' | 'platine' | 'diamant' | 'elite';
export type CliEntryKind = 'command' | 'stdout' | 'stderr' | 'alert' | 'success' | 'coach';

export interface CliLogEntry {
  id: string;
  timestamp: number;
  kind: CliEntryKind;
  text: string;
  mitreId?: string;
}

export interface CliExecutionEffects {
  commandValid: boolean;
  clearTerminal?: boolean;
  questCategory: 'scan' | 'block' | 'exploit' | 'other';
  mitreId?: string;
  revealSlots?: boolean;
  spawnAttack?: { cardId: string; sector: 'A' | 'B' | 'C' | 'CORE'; bonusPower: number };
  directSectorDamage?: { sector: 'A' | 'B' | 'C' | 'CORE'; damage: number };
  blockIp?: string;
  killPid?: number;
  patchTarget?: string;
  isolateSector?: 'A' | 'B' | 'C' | 'CORE';
  restoreSector?: 'A' | 'B' | 'C' | 'CORE';
  pivotReached?: boolean;
  exfilCompleted?: boolean;
  energyBonus?: number;
  availabilityDelta?: number;
  mistakeTag?: string;
  args?: string[];
  cmd?: string;
}

export interface NetworkServicePort {
  port: number;
  protocol: 'tcp' | 'udp';
  service: string;
  sector: 'A' | 'B' | 'C' | 'CORE';
  ip: string;
  vulnerable: boolean;
  hardBlocked?: boolean;
  banner: string;
  cveHint?: string;
}

export interface SyslogEvent {
  id: string;
  timestamp: number;
  level: 'INFO' | 'WARN' | 'CRIT';
  sourceIp: string;
  sector: 'A' | 'B' | 'C' | 'CORE';
  pid: number;
  mitreId: string;
  message: string;
  commandLine?: string;
  targetAccess?: string;
  targetPort?: number;
  targetService?: string;
  recommendedCardId?: string;
  recommendedSlotId?: string;
  parryCommand?: string;
}

export type StepTargetRequirement =
  | 'web_ip'
  | 'ssh_ip'
  | 'c2_ip'
  | 'attacker_ip'
  | 'bad_pid'
  | 'compromised_sector'
  | 'target_sector'
  | 'service_target'
  | 'any_target';

export interface MissionStepValidationRule {
  requireFlags?: string[];
  targetType: StepTargetRequirement;
  expectedSector?: 'A' | 'B' | 'C' | 'CORE';
  expectedService?: string;
  forbidBare?: boolean;
}

export interface MissionStep {
  id: string;
  title: string;
  description: string;
  mitreId: string;
  hints: [string, string, string];
  acceptedCommands: string[];
  validation: MissionStepValidationRule;
}

export interface MissionQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface CampaignMission {
  id: string;
  chapter: number;
  title: string;
  subtitle: string;
  storyArc: string;
  role: SideRole;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  difficulty: 'Initiation' | 'Intermédiaire' | 'Avancé' | 'Expert';
  mitreFocus: string[];
  briefing: string;
  legalNote: string;
  targetIp: string;
  parTimeSec: number;
  rewardCredits: number;
  rewardPatches: number;
  rewardXp: number;
  initialPorts: NetworkServicePort[];
  initialLogs: SyslogEvent[];
  steps: MissionStep[];
  quizQuestions: MissionQuizQuestion[];
}

export interface MissionSessionSnapshot {
  sessionId: string;
  missionId: string;
  startedAt: number;
  currentStepStartedAt: number;
  hintStepMinutes: number;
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
}

export interface DailyQuestProgress {
  id: string;
  title: string;
  description: string;
  metric: 'cli_commands' | 'scans_run' | 'blocks_run' | 'missions_won' | 'raids_won' | 'matches_played';
  target: number;
  progress: number;
  rewardCredits: number;
  rewardPatches: number;
  rewardXp: number;
  claimed: boolean;
}

export interface MissionCompletionRecord {
  missionId: string;
  stars: 1 | 2 | 3;
  bestTimeSec: number;
  bestAvailability?: number;
  quizScore?: number;
  completedAt: number;
}

export interface CoachHintResponse {
  hint: string;
  suggestedSyntax: string;
  mitreConcept: string;
  fallback?: boolean;
}

export interface CoachDebriefResponse {
  summary: string;
  strengths: string[];
  improvements: string[];
  nextDrill: string;
  mitreTakeaway: string;
  fallback?: boolean;
}

export interface CliCommandSpec {
  cmd: string;
  role: SideRole | 'BOTH';
  syntax: string;
  description: string;
  mitreId?: string;
  quickArgs: string[];
}

export interface CyberCard {
  id: string;
  role: SideRole;
  name: string;
  shortName: string;
  cost: number;
  unlockCost: number;
  requiredLevel: number;
  mitreId: string;
  mitreFramework?: 'ATT&CK' | 'D3FEND';
  mitreTactic: string;
  summary: string;
  pedagogyNote: string;
  counters: string[];
  category:
    | 'perimeter'
    | 'segmentation'
    | 'detection'
    | 'recovery'
    | 'production'
    | 'recon'
    | 'execution'
    | 'evasion'
    | 'credential'
    | 'intrusion'
    | 'exfiltration'
    | 'impact';
  stats: {
    hp: number;
    power: number;
    range: number;
    speed: number;
    cooldownSec: number;
  };
}

export interface MapDefinition {
  id: MapId;
  name: string;
  subtitle: string;
  sectorLabels: {
    pointA: string;
    pointB: string;
    pointC: string;
    core: string;
  };
  defaultTheme: MatrixTheme;
  slots: Array<{
    id: string;
    gx: number;
    gy: number;
    zone: 'perimeter' | 'A' | 'B' | 'C' | 'core';
    deviceLabel: string;
  }>;
  entries: Array<{
    id: 'N' | 'E' | 'S' | 'W';
    label: string;
    gx: number;
    gy: number;
    targetPreference: 'A' | 'B' | 'C' | 'CORE';
  }>;
  walls: Array<{
    gx: number;
    gy: number;
    compartment: 'A' | 'B' | 'C' | 'CORE';
  }>;
}

export interface TrophyDefinition {
  id: string;
  title: string;
  description: string;
  category: 'defense' | 'attack' | 'progression' | 'team';
}

export interface ObjectiveTarget {
  id: string;
  gx: number;
  gy: number;
  label: string;
  hp: number;
  maxHp: number;
  captured: boolean;
  shieldUntil: number;
}

export interface PlacedDefense {
  instanceId: string;
  cardId: string;
  slotId: string;
  ownerId: string;
  gx: number;
  gy: number;
  hp: number;
  maxHp: number;
  lastFireAt: number;
  stunnedUntil: number;
  levelBoost: number;
  config?: BaseNodeConfig;
}

export interface ActiveAttackUnit {
  instanceId: string;
  cardId: string;
  ownerId: string;
  entryId: 'N' | 'E' | 'S' | 'W';
  gx: number;
  gy: number;
  hp: number;
  maxHp: number;
  speed: number;
  power: number;
  targetObjectiveId: string;
  slowedUntil: number;
  trappedUntil: number;
  lastHitAt: number;
  sourceIp?: string;
  pid?: number;
}

export interface SignalPulse {
  id: string;
  fromGx: number;
  fromGy: number;
  toGx: number;
  toGy: number;
  kind: 'defense_beam' | 'alert_signal' | 'attack_strike' | 'recovery' | 'resource_flow';
  createdAt: number;
  label?: string;
}

export interface MitreEventLog {
  id: string;
  timestamp: number;
  mitreId: string;
  title: string;
  side: SideRole;
  outcome: 'blocked' | 'detected' | 'breached' | 'restored' | 'produced';
  detail: string;
}

export interface AdminConfig {
  seasonName: string;
  announcement: string;
  weeklyChallenge: string;
  creditMultiplier: number;
  prepDurationSec: number;
  assaultDurationSec: number;
  harvestCooldownMinutes: number;
  hintStepMinutes: number;
  progressiveChapters: boolean;
  allowPublicRaids: boolean;
}

export interface BugBountyReport {
  id: string;
  playerId: string;
  pseudo: string;
  category: string;
  detail: string;
  createdAt: number;
  status: 'open' | 'validated';
}

export interface BaseNodeConfig {
  // Firewall (def_firewall)
  fwPolicy?: 'permissive' | 'balanced' | 'strict';
  allowedPorts?: number[];
  blockedPorts?: number[];
  protectSupervision?: boolean;
  // VLAN (def_vlan)
  isolatedSectors?: Array<'A' | 'B' | 'C' | 'CORE'>;
  vlanLinkMode?: 'flat' | 'app-db' | 'strict';
  // EDR (def_edr)
  edrMode?: 'monitor' | 'balanced' | 'strict';
  blockUnsignedScripts?: boolean;
  // SOC Collector (def_telemetry_hub)
  socMode?: 'standard' | 'deep';
  retentionDays?: number;
  watchSectors?: Array<'A' | 'B' | 'C' | 'CORE'>;
  // WAF (def_waf)
  wafMode?: 'detect' | 'balanced' | 'strict';
  // IDS (def_ids)
  idsThreshold?: 'low' | 'medium' | 'high';
  // MFA (def_mfa)
  mfaScope?: 'ssh' | 'admin' | 'all';
  // PAM (def_pam)
  pamMode?: 'standard' | 'jit';
  // Honeypot (def_honeypot)
  decoyPorts?: number[];
  // Patch Factory (def_patch_factory)
  patchCadence?: 'off' | 'balanced' | 'aggressive';
  // Training (def_training)
  trainingLevel?: 'basic' | 'phishing' | 'strict';
}

export interface BaseAuditFinding {
  id: string;
  severity: 'critical' | 'warning' | 'ok';
  category: 'exposure' | 'availability' | 'visibility';
  slotId?: string;
  sector?: 'A' | 'B' | 'C' | 'CORE';
  title: string;
  detail: string;
  suggestedCommand?: string;
}

export interface BaseBusinessFlowStatus {
  id: string;
  label: string;
  ports: string;
  healthy: boolean;
  reason: string;
}

export interface BaseSectorAudit {
  sector: 'A' | 'B' | 'C' | 'CORE';
  label: string;
  securityPct: number;
  status: 'NOMINAL' | 'EXPOSÉ' | 'CRITIQUE';
  exposedPorts: number[];
  coveredBy: string[];
}

export interface BaseAuditReport {
  securityScore: number;
  availabilityScore: number;
  telemetryScore: number;
  harvestMultiplier: number;
  harvestPenaltySummary: string | null;
  sectorScores: Record<'A' | 'B' | 'C' | 'CORE', BaseSectorAudit>;
  flows: BaseBusinessFlowStatus[];
  findings: BaseAuditFinding[];
}

export interface RuleBreakdownEntry {
  id: string;
  outcome: 'effective' | 'breached' | 'availability_issue';
  slotId?: string;
  moduleName: string;
  ruleSummary: string;
  attackOrFlow: string;
  mitreId?: string;
  explanation: string;
  recommendedCommand?: string;
}

export interface BaseBuilding {
  slotId: string;
  cardId: string;
  level: number;
  config?: BaseNodeConfig;
}

export interface PlayerBaseLayout {
  coreLevel: number;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  buildings: BaseBuilding[];
  patches: number;
  lastHarvestAt: number;
}

export interface PlayerProfile {
  id: string;
  pseudo: string;
  classCode?: string;
  hasPin?: boolean;
  onboardingCompleted?: boolean;
  level: number;
  xp: number;
  credits: number;
  elo: number;
  league: LeagueId;
  streakDays: number;
  lastActiveDate: string;
  completedMissions: Record<string, MissionCompletionRecord>;
  commonMistakes?: Record<string, number>;
  dailyQuestDate: string;
  dailyQuests: DailyQuestProgress[];
  cliStats: {
    commandsRun: number;
    commandsSucceeded: number;
    scansRun: number;
    blocksRun: number;
    exploitsRun: number;
  };
  unlockedCardIds: string[];
  trophies: string[];
  baseLayout: PlayerBaseLayout;
  stats: {
    wins: number;
    draws: number;
    losses: number;
    matchesPlayed: number;
    raidsWon: number;
    bestCaptureSec: number | null;
    threatsCountered: number;
  };
  updatedAt: number;
}

export interface RaidTargetSummary {
  targetId: string;
  pseudo: string;
  level: number;
  coreLevel: number;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  buildings: BaseBuilding[];
  estimatedLootCredits: number;
  estimatedLootPatches: number;
  isSystemFortress?: boolean;
  securityScore?: number;
  availabilityScore?: number;
}

export interface RoomParticipant {
  playerId: string;
  pseudo: string;
  level: number;
  side: SideRole;
  connected: boolean;
  ready: boolean;
  energy: number;
  maxEnergy: number;
  deck: string[];
  hand: string[];
  nextCardId: string;
  modulesUsed: number;
  maxModulesAllowed: number;
}

export interface MatchRoomState {
  roomCode: string;
  mode: GameMode;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  round: 1 | 2;
  phase: MatchPhase;
  phaseEndsAt: number;
  serverTime: number;
  participants: RoomParticipant[];
  objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget>;
  defenses: PlacedDefense[];
  attacks: ActiveAttackUnit[];
  signals: SignalPulse[];
  mitreLogs: MitreEventLog[];
  networkPorts: NetworkServicePort[];
  syslogEvents: SyslogEvent[];
  blockedIps: string[];
  revealedSlots: string[];
  pivotToCoreByPlayer?: Record<string, boolean>;
  cliLogsByPlayer: Record<string, CliLogEntry[]>;
  roundScores: {
    round1AttackerPoints: number;
    round1Captured: string[];
    round1TimeSec: number;
    round2AttackerPoints: number;
    round2Captured: string[];
    round2TimeSec: number;
  };
  winnerPlayerIds?: string[];
  winnerSummaryText?: string;
  levelBalanceNote?: string;
  adminConfig: AdminConfig;
  hostId: string;
}

export interface MatchReport {
  id: string;
  roomCode: string;
  mode: GameMode;
  mapId: MapId;
  createdAt: number;
  durationSec: number;
  winnerSummary: string;
  players: Array<{
    playerId: string;
    pseudo: string;
    finalResult: 'WIN' | 'DRAW' | 'LOSS';
    creditsEarned: number;
    xpEarned: number;
    trophiesEarned: string[];
  }>;
  objectivesSummary: {
    round1Captured: string[];
    round2Captured: string[];
  };
  mitreSummary: Array<{
    mitreId: string;
    title: string;
    count: number;
    countered: number;
  }>;
  seasonName: string;
}

export interface TutorialWave {
  waveNumber: number;
  title: string;
  briefing: string;
  mitreFocus: string;
  recommendedCardId: string;
  enemySpawns: Array<{
    delayMs: number;
    cardId: string;
    entryId: 'N' | 'E' | 'S' | 'W';
  }>;
  rewardCredits: number;
}
