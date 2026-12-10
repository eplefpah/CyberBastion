import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import {
  attachWebSocketClient,
  listPublicRooms,
  startSimulationLoop,
} from './src/server/gameEngine.ts';
import {
  buildInitialNetworkPorts,
  executeSandboxedCliCommand,
} from './src/server/cliEngine.ts';
import { generateCoachDebrief, generateCoachHint } from './src/server/coachService.ts';
import {
  authenticateOrRegisterProfile,
  awardTutorialReward,
  claimDailyQuest,
  completeCampaignMission,
  completePlayerOnboarding,
  completeRaidMission,
  configureBaseBuildingCli,
  deleteMatchReport,
  deletePlayerProfile,
  getAdminAuthStatus,
  getAdminConfig,
  getMatchReports,
  getProfileById,
  getPublicLeaderboard,
  harvestBaseResources,
  initStore,
  listAllProfiles,
  listBugBounties,
  listRaidTargets,
  mutateBaseBuilding,
  recordCliProgress,
  revealMissionHint,
  rewardBugBounty,
  runMissionCommand,
  setupInitialAdminPasscode,
  startMissionSession,
  submitBugBounty,
  unlockCardForProfile,
  updateAdminConfig,
  updateBaseConfig,
  upgradeCoreLevel,
  validateAdminToken,
  validatePlayerToken,
  verifyAdminLogin,
} from './src/server/store.ts';
import { MAP_DEFINITIONS, getCardById } from './src/shared/catalog.ts';
import type { MapId, MatrixTheme, PlacedDefense, SideRole } from './src/shared/types.ts';

async function bootstrap(): Promise<void> {
  await initStore();

  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/profile/login', async (req, res) => {
    try {
      const pseudo = typeof req.body?.pseudo === 'string' ? req.body.pseudo : '';
      const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
      const classCode = typeof req.body?.classCode === 'string' ? req.body.classCode : undefined;
      const knownLastHarvestAt =
        typeof req.body?.knownLastHarvestAt === 'number' ? req.body.knownLastHarvestAt : undefined;
      const result = await authenticateOrRegisterProfile({
        rawPseudo: pseudo,
        pin,
        classCode,
        knownLastHarvestAt,
      });
      res.json({
        profile: result.profile,
        sessionToken: result.sessionToken,
        isNewProfile: result.isNewProfile,
        adminConfig: getAdminConfig(),
        serverTime: Date.now(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur d’authentification.' });
    }
  });

  app.get('/api/profile/:id', (req, res) => {
    const profile = getProfileById(req.params.id);
    if (!profile) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    res.json({ profile, adminConfig: getAdminConfig(), serverTime: Date.now() });
  });

  app.post('/api/profile/:id/onboarding-complete', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session expirée ou non autorisée. Reconnectez-vous avec votre code PIN.' });
      return;
    }
    try {
      const profile = await completePlayerOnboarding(req.params.id);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Validation impossible.' });
    }
  });

  app.post('/api/profile/:id/unlock', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session expirée ou non autorisée. Reconnectez-vous avec votre code PIN.' });
      return;
    }
    try {
      const cardId = typeof req.body?.cardId === 'string' ? req.body.cardId : '';
      const profile = await unlockCardForProfile(req.params.id, cardId);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Déblocage impossible.' });
    }
  });

  // === Persistent Base Builder & Resource Harvesting ===
  app.post('/api/base/:id/harvest', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session non autorisée. Reconnectez-vous.' });
      return;
    }
    try {
      const result = await harvestBaseResources(req.params.id);
      res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Récolte impossible.' });
    }
  });

  app.post('/api/base/:id/build', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session non autorisée. Reconnectez-vous.' });
      return;
    }
    try {
      const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : '';
      const action = req.body?.action as 'place' | 'remove' | 'upgrade';
      const cardId = typeof req.body?.cardId === 'string' ? req.body.cardId : undefined;
      const profile = await mutateBaseBuilding({
        playerId: req.params.id,
        slotId,
        action,
        cardId,
      });
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Modification impossible.' });
    }
  });

  app.put('/api/base/:id/config', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session non autorisée. Reconnectez-vous.' });
      return;
    }
    try {
      const mapId = String(req.body?.mapId ?? 'lycee') as MapId;
      const matrixTheme = (req.body?.matrixTheme === 'blue' ? 'blue' : 'green') as MatrixTheme;
      const profile = await updateBaseConfig(req.params.id, mapId, matrixTheme);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Configuration impossible.' });
    }
  });

  app.post('/api/base/:id/configure-cli', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session non autorisée. Reconnectez-vous.' });
      return;
    }
    try {
      const command = typeof req.body?.command === 'string' ? req.body.command : '';
      const result = await configureBaseBuildingCli({
        playerId: req.params.id,
        command,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Commande invalide.' });
    }
  });

  app.post('/api/base/:id/upgrade-core', async (req, res) => {
    if (!validatePlayerToken(req.headers.authorization, req.params.id)) {
      res.status(401).json({ error: 'Session non autorisée. Reconnectez-vous.' });
      return;
    }
    try {
      const profile = await upgradeCoreLevel(req.params.id);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Amélioration impossible.' });
    }
  });

  // === Asynchronous Raids ===
  app.get('/api/raids/targets/:id', (req, res) => {
    const config = getAdminConfig();
    if (!config.allowPublicRaids) {
      res.json({ targets: [] });
      return;
    }
    res.json({ targets: listRaidTargets(req.params.id) });
  });

  app.post('/api/raids/complete', async (req, res) => {
    const attackerId = String(req.body?.attackerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, attackerId)) {
      res.status(401).json({ error: 'Session non autorisée.' });
      return;
    }
    try {
      const targetId = String(req.body?.targetId ?? '');
      const capturedIds = Array.isArray(req.body?.capturedIds)
        ? req.body.capturedIds.map(String)
        : [];
      const elapsedSec = Number(req.body?.elapsedSec ?? 60);
      const outcome = await completeRaidMission({
        attackerId,
        targetId,
        capturedIds,
        elapsedSec,
      });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Validation raid impossible.' });
    }
  });

  app.post('/api/raids/command', async (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non autorisée.' });
      return;
    }
    try {
      const targetId = String(req.body?.targetId ?? '');
      const command = String(req.body?.command ?? '').trim().slice(0, 240);
      const pivotToCoreReached = Boolean(req.body?.pivotToCoreReached);
      const profile = getProfileById(playerId);
      if (!profile) {
        res.status(404).json({ error: 'Profil joueur introuvable.' });
        return;
      }
      const target = listRaidTargets(playerId).find((t) => t.targetId === targetId);
      if (!target) {
        res.status(404).json({ error: 'Cible de raid introuvable.' });
        return;
      }
      const mapDef = MAP_DEFINITIONS[target.mapId];
      const placedDefs: PlacedDefense[] = target.buildings
        .map((b) => {
          const slot = mapDef.slots.find((s) => s.id === b.slotId);
          const card = getCardById(b.cardId);
          if (!slot || !card) return null;
          return {
            instanceId: `rdef_${b.slotId}`,
            cardId: b.cardId,
            slotId: b.slotId,
            ownerId: target.targetId,
            gx: slot.gx,
            gy: slot.gy,
            hp: card.stats.hp + (b.level - 1) * 75,
            maxHp: card.stats.hp + (b.level - 1) * 75,
            lastFireAt: 0,
            stunnedUntil: 0,
            levelBoost: b.level - 1,
          };
        })
        .filter((d): d is PlacedDefense => d !== null);

      const ports = buildInitialNetworkPorts(target.mapId, placedDefs);
      const cliRes = executeSandboxedCliCommand(command, {
        role: 'ATTACK',
        mapId: target.mapId,
        ports,
        syslogEvents: [],
        defenses: placedDefs,
        attacks: [],
        blockedIps: [],
        pivotToCoreReached,
      });

      const updatedProfile = await recordCliProgress(
        playerId,
        cliRes.effects.questCategory,
        cliRes.effects.commandValid,
      );
      res.json({
        entries: cliRes.entries,
        effects: cliRes.effects,
        profile: updatedProfile ?? profile,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur commande raid.' });
    }
  });

  // === Authoritative Campaign CLI Missions ===
  app.post('/api/missions/start', (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session expirée ou non authentifiée. Reconnectez-vous.' });
      return;
    }
    try {
      const missionId = String(req.body?.missionId ?? '');
      const started = startMissionSession(playerId, missionId);
      res.json({ ...started, serverTime: Date.now() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Démarrage mission impossible.' });
    }
  });

  app.post('/api/missions/hint', (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const sessionId = String(req.body?.sessionId ?? '');
      const tier = Number(req.body?.tier ?? 1) as 1 | 2 | 3;
      const result = revealMissionHint({ playerId, sessionId, tier });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Indice indisponible.' });
    }
  });

  app.post('/api/missions/command', async (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const sessionId = String(req.body?.sessionId ?? '');
      const command = String(req.body?.command ?? '').trim().slice(0, 240);
      const outcome = await runMissionCommand({ playerId, sessionId, command });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur commande mission.' });
    }
  });

  app.post('/api/missions/complete', async (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const sessionId = String(req.body?.sessionId ?? '');
      const quizAnswers = Array.isArray(req.body?.quizAnswers) ? req.body.quizAnswers.map(Number) : [];
      const outcome = await completeCampaignMission({
        playerId,
        sessionId,
        quizAnswers,
      });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Validation mission impossible.' });
    }
  });

  app.post('/api/quests/claim', async (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const questId = String(req.body?.questId ?? '');
      const profile = await claimDailyQuest(playerId, questId);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Réclamation impossible.' });
    }
  });

  app.post('/api/bounty', async (req, res) => {
    const playerId = String(req.body?.playerId ?? '');
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const category = String(req.body?.category ?? 'Pédagogie');
      const detail = String(req.body?.detail ?? '');
      const result = await submitBugBounty({ playerId, category, detail });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Signalement impossible.' });
    }
  });

  // === Adaptive Pedagogical Cyber Coach (Gemini + Clean Local Fallback) ===
  app.post('/api/coach/hint', async (req, res) => {
    const role: SideRole = req.body?.role === 'DEFENSE' ? 'DEFENSE' : 'ATTACK';
    const contextTitle = String(req.body?.contextTitle ?? 'Opération CyberBastion').slice(0, 140);
    const objective = String(req.body?.objective ?? '').slice(0, 300);
    const recentCommands = Array.isArray(req.body?.recentCommands)
      ? req.body.recentCommands.map(String).slice(-8)
      : [];
    const recentLogs = Array.isArray(req.body?.recentLogs)
      ? req.body.recentLogs.map(String).slice(-6)
      : [];
    const expectedRuleSummary =
      typeof req.body?.expectedRuleSummary === 'string' ? req.body.expectedRuleSummary.slice(0, 300) : undefined;
    const legitimateAssets =
      typeof req.body?.legitimateAssets === 'string' ? req.body.legitimateAssets.slice(0, 200) : undefined;
    const mistakesLog = Array.isArray(req.body?.mistakesLog)
      ? req.body.mistakesLog.map(String).slice(-6)
      : undefined;

    const hint = await generateCoachHint({
      role,
      contextTitle,
      objective,
      recentCommands,
      recentLogs,
      expectedRuleSummary,
      legitimateAssets,
      mistakesLog,
    });
    res.json(hint);
  });

  app.post('/api/coach/debrief', async (req, res) => {
    const modeLabel = String(req.body?.modeLabel ?? 'Opération').slice(0, 80);
    const role: SideRole = req.body?.role === 'DEFENSE' ? 'DEFENSE' : 'ATTACK';
    const won = Boolean(req.body?.won);
    const durationSec = Math.max(1, Number(req.body?.durationSec ?? 60));
    const commandsExecuted = Array.isArray(req.body?.commandsExecuted)
      ? req.body.commandsExecuted.map(String).slice(-20)
      : [];
    const mitreTags = Array.isArray(req.body?.mitreTags)
      ? req.body.mitreTags.map(String).slice(-12)
      : [];
    const expectedScenarioSummary =
      typeof req.body?.expectedScenarioSummary === 'string'
        ? req.body.expectedScenarioSummary.slice(0, 350)
        : undefined;
    const mistakesLog = Array.isArray(req.body?.mistakesLog)
      ? req.body.mistakesLog.map(String).slice(-10)
      : undefined;
    const hintsUsed = typeof req.body?.hintsUsed === 'number' ? req.body.hintsUsed : undefined;
    const availabilityScore =
      typeof req.body?.availabilityScore === 'number' ? req.body.availabilityScore : undefined;

    const debrief = await generateCoachDebrief({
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
    });
    res.json(debrief);
  });

  // === Survival Waves & Public Info ===
  app.post('/api/tutorial/complete', async (req, res) => {
    const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId : '';
    if (!validatePlayerToken(req.headers.authorization, playerId)) {
      res.status(401).json({ error: 'Session non authentifiée.' });
      return;
    }
    try {
      const waveNumber = Number(req.body?.waveNumber ?? 1);
      const credits = Number(req.body?.credits ?? 20);
      const profile = await awardTutorialReward(playerId, waveNumber, credits);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur validation vague.' });
    }
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({
      rooms: listPublicRooms(),
      adminConfig: getAdminConfig(),
    });
  });

  app.get('/api/leaderboard', (req, res) => {
    const classCode = typeof req.query.classCode === 'string' ? req.query.classCode : undefined;
    res.json({
      leaderboard: getPublicLeaderboard(classCode),
      adminConfig: getAdminConfig(),
    });
  });

  // === Administrator Account Routes ===
  app.get('/api/admin/status', (_req, res) => {
    res.json({
      ...getAdminAuthStatus(),
      adminConfig: getAdminConfig(),
    });
  });

  app.post('/api/admin/setup', async (req, res) => {
    try {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const token = await setupInitialAdminPasscode(passcode);
      res.json({ token });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Configuration impossible.' });
    }
  });

  app.post('/api/admin/auth', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const token = verifyAdminLogin(passcode);
    if (!token) {
      res.status(401).json({ error: 'Code administrateur incorrect.' });
      return;
    }
    res.json({ token });
  });

  app.get('/api/admin/dashboard', (req, res) => {
    if (!validateAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    res.json({
      adminConfig: getAdminConfig(),
      reports: getMatchReports(),
      bugBounties: listBugBounties(),
      profiles: listAllProfiles().map((p) => ({
        id: p.id,
        pseudo: p.pseudo,
        classCode: p.classCode ?? null,
        level: p.level,
        elo: p.elo,
        coreLevel: p.baseLayout.coreLevel,
        credits: p.credits,
        patches: p.baseLayout.patches,
        unlockedCount: p.unlockedCardIds.length,
        trophiesCount: p.trophies.length,
        completedMissions: p.completedMissions,
        commonMistakes: p.commonMistakes ?? {},
        cliStats: p.cliStats,
        stats: p.stats,
      })),
    });
  });

  app.put('/api/admin/config', async (req, res) => {
    if (!validateAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    try {
      const updated = await updateAdminConfig(req.body);
      res.json({ adminConfig: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Mise à jour impossible.' });
    }
  });

  app.delete('/api/admin/reports/:id', async (req, res) => {
    if (!validateAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    await deleteMatchReport(req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/profiles/:id', async (req, res) => {
    if (!validateAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    const removed = await deletePlayerProfile(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/bounty/:id/validate', async (req, res) => {
    if (!validateAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    const item = await rewardBugBounty(req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Signalement introuvable.' });
      return;
    }
    res.json({ item });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    attachWebSocketClient(ws);
  });

  startSimulationLoop();

  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`CyberBastion server listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
