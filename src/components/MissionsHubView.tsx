import React, { useState } from 'react';
import {
  Award,
  Bug,
  CheckCircle2,
  Flame,
  Lock,
  Play,
  Send,
  Shield,
  Star,
  Swords,
  Terminal,
} from 'lucide-react';
import {
  CAMPAIGN_MISSIONS,
  LEAGUE_TIERS,
  MAP_DEFINITIONS,
  getLeagueMeta,
} from '../shared/catalog.ts';
import type { AdminConfig, CampaignMission, PlayerProfile } from '../shared/types.ts';

interface MissionsHubViewProps {
  profile: PlayerProfile;
  sessionToken: string | null;
  adminConfig: AdminConfig;
  onProfileUpdated: (profile: PlayerProfile) => void;
  onLaunchMission: (mission: CampaignMission) => void;
}

export const MissionsHubView: React.FC<MissionsHubViewProps> = ({
  profile,
  sessionToken,
  adminConfig,
  onProfileUpdated,
  onLaunchMission,
}) => {
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [questError, setQuestError] = useState<string | null>(null);

  const [bountyOpen, setBountyOpen] = useState(false);
  const [bountyCategory, setBountyCategory] = useState('Faille validation / triche');
  const [bountyDetail, setBountyDetail] = useState('');
  const [bountyStatus, setBountyStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [bountyBusy, setBountyBusy] = useState(false);

  const leagueMeta = getLeagueMeta(profile.league);
  const nextTier = LEAGUE_TIERS.find((t) => t.minElo > leagueMeta.minElo) ?? null;
  const leagueProgressPct = nextTier
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(
            ((profile.elo - leagueMeta.minElo) / (nextTier.minElo - leagueMeta.minElo)) * 100,
          ),
        ),
      )
    : 100;

  const totalStars = CAMPAIGN_MISSIONS.reduce(
    (sum, m) => sum + (profile.completedMissions?.[m.id]?.stars ?? 0),
    0,
  );
  const maxStars = CAMPAIGN_MISSIONS.length * 3;
  const completedCount = Object.keys(profile.completedMissions ?? {}).length;

  const handleClaimQuest = async (questId: string) => {
    setClaimingId(questId);
    setQuestError(null);
    try {
      const res = await fetch('/api/quests/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ playerId: profile.id, questId }),
      });
      const data = (await res.json()) as { profile?: PlayerProfile; error?: string };
      if (!res.ok || !data.profile) {
        setQuestError(data.error ?? 'Réclamation impossible.');
        return;
      }
      onProfileUpdated(data.profile);
    } catch {
      setQuestError('Erreur réseau lors de la réclamation.');
    } finally {
      setClaimingId(null);
    }
  };

  const handleSubmitBounty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bountyBusy) return;
    setBountyBusy(true);
    setBountyStatus(null);
    try {
      const res = await fetch('/api/bounty', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          playerId: profile.id,
          category: bountyCategory,
          detail: bountyDetail,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBountyStatus({ ok: false, text: data.error ?? 'Signalement refusé.' });
        return;
      }
      setBountyDetail('');
      setBountyStatus({
        ok: true,
        text: 'Rapport enregistré pour l’enseignant ! (+30 crédits et trophée Chasseur de Bugs après validation).',
      });
    } catch {
      setBountyStatus({ ok: false, text: 'Erreur réseau lors de l’envoi.' });
    } finally {
      setBountyBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-6">
      {/* Guided First-Time Incident Hook + Weekly Challenge */}
      {(completedCount === 0 || adminConfig.weeklyChallenge) && (
        <section className="rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950/50 border border-sky-500/40 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-mono text-sky-300">
              {completedCount === 0
                ? 'Alerte NovaCorp · Première intervention guidée (3 min)'
                : `Saison : ${adminConfig.seasonName}`}
            </div>
            <p className="text-sm font-semibold text-slate-100">
              {completedCount === 0
                ? 'Le RSSI Claire Moreau vous appelle : vérifiez le portail exposé de NovaCorp avant de déployer votre base.'
                : adminConfig.weeklyChallenge}
            </p>
            {completedCount === 0 && adminConfig.weeklyChallenge && (
              <p className="text-xs text-slate-400">
                Défi classe : {adminConfig.weeklyChallenge}
              </p>
            )}
          </div>
          {completedCount === 0 && CAMPAIGN_MISSIONS[0] && (
            <button
              type="button"
              onClick={() => onLaunchMission(CAMPAIGN_MISSIONS[0])}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs sm:text-sm hover:bg-emerald-400 flex items-center gap-2 shrink-0"
            >
              <Play className="w-4 h-4 fill-current" />
              Lancer le Chapitre 1
            </button>
          )}
        </section>
      )}

      {/* Header & Progression Metrics */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-1">
            <div className="text-xs font-mono text-sky-400">
              Arc NovaCorp · RSSI Claire Moreau vs Phantom-42
            </div>
            <h1 className="text-2xl font-bold text-slate-100">
              Opérations Terrain
            </h1>
            <p className="text-sm text-slate-300">
              Enquêtez dans les journaux système, identifiez les adresses RFC 5737 et agissez sans couper la disponibilité des services légitimes.
            </p>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className={`font-semibold ${leagueMeta.colorClass}`}>
                Ligue {leagueMeta.name}
              </span>
              <span className="font-mono tabular-nums text-slate-200">
                {profile.elo} ELO {nextTier ? `/ ${nextTier.minElo}` : '(Max)'}
              </span>
            </div>
            <div className="h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
              <div
                className="h-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${leagueProgressPct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Jours de pratique</span>
              <Flame className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-3">
              <div className="font-mono text-3xl font-bold tabular-nums text-amber-300">
                {profile.streakDays}j
              </div>
              <div className="text-xs text-slate-400 mt-1">
                Compteur bienveillant (jamais remis à zéro)
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Maîtrise Terminal</span>
              <Terminal className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-3">
              <div className="font-mono text-3xl font-bold tabular-nums text-emerald-400">
                {profile.cliStats?.commandsSucceeded ?? 0}
              </div>
              <div className="text-xs text-slate-400 mt-1">
                Commandes justes validées
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Étoiles Campagne</span>
              <Award className="w-4 h-4 text-sky-400" />
            </div>
            <div className="mt-3">
              <div className="font-mono text-3xl font-bold tabular-nums text-sky-300">
                {totalStars} / {maxStars}
              </div>
              <div className="text-xs text-slate-400 mt-1">
                3★ = 0 erreur · 0 indice · Quiz 100% · DIC ≥ 95%
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Daily Quests */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Quêtes Quotidiennes
            </h2>
            <p className="text-xs text-slate-400">
              Renouvelées chaque jour · Cumulez crédits, correctifs et XP
            </p>
          </div>
          {questError && <span className="text-xs text-rose-400">{questError}</span>}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(profile.dailyQuests ?? []).map((q) => {
            const pct = Math.min(100, Math.round((q.progress / q.target) * 100));
            const ready = q.progress >= q.target && !q.claimed;
            return (
              <div
                key={q.id}
                className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col justify-between space-y-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{q.title}</span>
                    <span className="font-mono text-xs tabular-nums text-sky-400">
                      {q.progress}/{q.target}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{q.description}</p>
                  <div className="h-2 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        q.claimed ? 'bg-slate-600' : ready ? 'bg-emerald-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    +{q.rewardCredits} cr · +{q.rewardPatches} corr · +{q.rewardXp} XP
                  </span>
                  {q.claimed ? (
                    <span className="text-xs text-emerald-400 flex items-center gap-1 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Réclamé
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!ready || claimingId === q.id}
                      onClick={() => handleClaimQuest(q.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                        ready
                          ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      {claimingId === q.id ? '...' : 'Réclamer'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6 Campaign Chapters */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Campagne Pratique · 6 Chapitres Progressifs
            </h2>
            <p className="text-xs text-slate-400">
              Chaque partie tire de nouvelles IP, PID et journaux réalistes avec faux positifs à préserver.
            </p>
          </div>
          {adminConfig.progressiveChapters && (
            <span className="text-xs font-mono text-sky-300">
              Déblocage progressif actif
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CAMPAIGN_MISSIONS.map((mission, idx) => {
            const record = profile.completedMissions?.[mission.id];
            const prevMission = idx > 0 ? CAMPAIGN_MISSIONS[idx - 1] : null;
            const locked =
              Boolean(adminConfig.progressiveChapters) &&
              Boolean(prevMission) &&
              !profile.completedMissions?.[prevMission!.id];
            const isAtk = mission.role === 'ATTACK';

            return (
              <div
                key={mission.id}
                className={`border rounded-2xl p-5 flex flex-col justify-between space-y-4 ${
                  locked
                    ? 'bg-slate-900/50 border-slate-800/80 opacity-75'
                    : 'bg-slate-900 border-slate-800'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-semibold flex items-center gap-1.5 ${
                        isAtk ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {isAtk ? <Swords className="w-3.5 h-3.5" /> : <Shield className="w-3.5 h-3.5" />}
                      Ch.{mission.chapter} · {isAtk ? 'Red Team' : 'Blue Team SOC'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {mission.difficulty} · {mission.mitreFocus.join(' ')}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-slate-100">
                    {mission.title}
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {mission.subtitle}
                  </p>
                  <p className="text-[11px] text-slate-400 italic leading-snug">
                    {mission.storyArc}
                  </p>

                  <div className="pt-1 flex items-center justify-between text-xs text-slate-300">
                    <span>{MAP_DEFINITIONS[mission.mapId].name}</span>
                    <div className="flex items-center gap-1.5">
                      {record && typeof record.bestAvailability === 'number' && (
                        <span className="font-mono text-[10px] text-emerald-300">
                          DIC {record.bestAvailability}%
                        </span>
                      )}
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3].map((s) => (
                          <Star
                            key={s}
                            className={`w-3.5 h-3.5 ${
                              record && record.stars >= s
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
                  <div className="font-mono text-[11px] tabular-nums text-amber-300">
                    {record
                      ? 'Rejouer pour 3★'
                      : `+${mission.rewardCredits} cr · +${mission.rewardPatches} corr`}
                  </div>
                  {locked ? (
                    <span className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 text-slate-400 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap">
                      <Lock className="w-3.5 h-3.5" />
                      Ch.{prevMission?.chapter} requis
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onLaunchMission(mission)}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                        isAtk
                          ? 'bg-rose-500 text-white hover:bg-rose-400'
                          : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {record ? 'Rejouer' : 'Démarrer'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Responsible Bug Bounty Program */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bug className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Programme Bug Bounty Pédagogique
              </h2>
              <p className="text-xs text-slate-400">
                Vous avez trouvé une faille de validation, une incohérence technique ou une erreur MITRE dans le jeu ? Signalez-la ici de manière responsable pour gagner +30 crédits après revue de l’enseignant.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBountyOpen((prev) => !prev)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-semibold text-amber-300 hover:bg-slate-700 whitespace-nowrap"
          >
            {bountyOpen ? 'Fermer le formulaire' : 'Signaler une anomalie'}
          </button>
        </div>

        {bountyOpen && (
          <form onSubmit={handleSubmitBounty} className="space-y-3 pt-3 border-t border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Catégorie</span>
                <select
                  value={bountyCategory}
                  onChange={(e) => setBountyCategory(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="Faille validation / triche">Faille validation / triche</option>
                  <option value="Exactitude technique / MITRE">Exactitude technique / MITRE</option>
                  <option value="Pédagogie / Ergonomie">Pédagogie / Ergonomie</option>
                </select>
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">
                  Description reproductible (commande tapée, chapitre, résultat observé)
                </span>
                <textarea
                  rows={2}
                  minLength={10}
                  maxLength={500}
                  required
                  value={bountyDetail}
                  onChange={(e) => setBountyDetail(e.target.value)}
                  placeholder="Ex: Dans le chapitre 4, la commande..."
                  className="w-full p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
                />
              </label>
            </div>

            {bountyStatus && (
              <div
                className={`p-2.5 rounded-xl border text-xs ${
                  bountyStatus.ok
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                }`}
              >
                {bountyStatus.text}
              </div>
            )}

            <button
              type="submit"
              disabled={bountyBusy}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-semibold hover:bg-amber-300 flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              {bountyBusy ? 'Envoi...' : 'Envoyer le rapport Bug Bounty'}
            </button>
          </form>
        )}
      </section>
    </div>
  );
};
