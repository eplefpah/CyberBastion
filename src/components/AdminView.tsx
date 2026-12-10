import React, { useState, useEffect } from 'react';
import {
  Bug,
  CheckCircle2,
  Download,
  GraduationCap,
  Lock,
  Save,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import { CAMPAIGN_MISSIONS, MAP_DEFINITIONS } from '../shared/catalog.ts';
import type {
  AdminConfig,
  BugBountyReport,
  MatchReport,
  MissionCompletionRecord,
} from '../shared/types.ts';

interface PlayerAdminRow {
  id: string;
  pseudo: string;
  classCode?: string | null;
  level: number;
  elo: number;
  coreLevel: number;
  credits: number;
  patches: number;
  unlockedCount: number;
  trophiesCount: number;
  completedMissions: Record<string, MissionCompletionRecord>;
  commonMistakes: Record<string, number>;
  cliStats: {
    commandsRun: number;
    commandsSucceeded: number;
  };
  stats: {
    wins: number;
    draws: number;
    losses: number;
    raidsWon: number;
    matchesPlayed: number;
    threatsCountered: number;
  };
}

interface AdminViewProps {
  onConfigUpdated: (next: AdminConfig) => void;
}

export const AdminView: React.FC<AdminViewProps> = ({ onConfigUpdated }) => {
  const [token, setToken] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean>(true);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [reports, setReports] = useState<MatchReport[]>([]);
  const [bugBounties, setBugBounties] = useState<BugBountyReport[]>([]);
  const [players, setPlayers] = useState<PlayerAdminRow[]>([]);
  const [classFilter, setClassFilter] = useState('');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data: { configured: boolean; adminConfig: AdminConfig }) => {
        setConfigured(data.configured);
        setConfig(data.adminConfig);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const loadDashboard = async (authToken: string) => {
    const res = await fetch('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      setToken(null);
      return;
    }
    const data = (await res.json()) as {
      adminConfig: AdminConfig;
      reports: MatchReport[];
      bugBounties?: BugBountyReport[];
      profiles: PlayerAdminRow[];
    };
    setConfig(data.adminConfig);
    setReports(data.reports);
    setBugBounties(data.bugBounties ?? []);
    setPlayers(data.profiles);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = configured ? '/api/admin/auth' : '/api/admin/setup';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: passcodeInput }),
    });
    const data = (await res.json()) as { token?: string; error?: string };
    if (!res.ok || !data.token) {
      setAuthError(data.error ?? 'Échec de validation.');
      return;
    }
    setConfigured(true);
    setToken(data.token);
    setPasscodeInput('');
    await loadDashboard(data.token);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !config) return;
    setSaveMessage(null);
    const res = await fetch('/api/admin/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(config),
    });
    const data = (await res.json()) as { adminConfig?: AdminConfig; error?: string };
    if (!res.ok || !data.adminConfig) {
      setSaveMessage(data.error ?? 'Erreur lors de la sauvegarde.');
      return;
    }
    setConfig(data.adminConfig);
    onConfigUpdated(data.adminConfig);
    setSaveMessage('Paramètres globaux et Mode Classe mis à jour.');
  };

  const handleDeleteProfile = async (playerId: string, pseudo: string) => {
    if (!token) return;
    const res = await fetch(`/api/admin/profiles/${encodeURIComponent(playerId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setPlayers((prev) => prev.filter((p) => p.id !== playerId));
      setSaveMessage(`Profil « ${pseudo} » supprimé.`);
    }
  };

  const handleValidateBounty = async (bountyId: string) => {
    if (!token) return;
    const res = await fetch(`/api/admin/bounty/${encodeURIComponent(bountyId)}/validate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      await loadDashboard(token);
      setSaveMessage('Bug Bounty validé (+30 crédits et trophée attribués).');
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    if (!token) return;
    const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setReports((prev) => prev.filter((r) => r.id !== reportId));
    }
  };

  const filteredPlayers = players.filter((pl) =>
    classFilter.trim()
      ? (pl.classCode ?? '').toUpperCase().includes(classFilter.trim().toUpperCase())
      : true,
  );

  const exportCsv = () => {
    const headers = [
      'Pseudo',
      'Classe',
      'Niveau',
      'ELO',
      'ChapitresValides',
      'EtoilesCampagne',
      'DisponibiliteMoy',
      'CommandesReussies',
      'ErreursFrequentes',
    ];
    const rows = filteredPlayers.map((pl) => {
      const records = Object.values(pl.completedMissions ?? {});
      const totalStars = records.reduce((s, r) => s + r.stars, 0);
      const avgDic =
        records.length > 0
          ? Math.round(records.reduce((s, r) => s + (r.bestAvailability ?? 100), 0) / records.length)
          : 100;
      const topMistake = Object.entries(pl.commonMistakes ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([k, v]) => `${k}:${v}`)
        .join('; ');
      return [
        pl.pseudo,
        pl.classCode ?? '',
        String(pl.level),
        String(pl.elo),
        `${records.length}/${CAMPAIGN_MISSIONS.length}`,
        `${totalStars}/${CAMPAIGN_MISSIONS.length * 3}`,
        `${avgDic}%`,
        String(pl.cliStats?.commandsSucceeded ?? 0),
        topMistake,
      ];
    });
    const csv = [headers, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cyberbastion-suivi-${classFilter || 'classe'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-sm text-slate-400">
        Chargement de l’espace administrateur...
      </div>
    );
  }

  if (!token) {
    return (
      <div className="max-w-md mx-auto px-4 py-10 pb-24">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-slate-100">
            <Lock className="w-5 h-5 text-sky-400" />
            <h1 className="text-lg font-bold">
              {configured
                ? 'Compte Enseignant / Administrateur'
                : 'Initialiser le compte Administrateur'}
            </h1>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {configured
              ? 'Connectez-vous avec le code administrateur pour gérer le Mode Classe, la fréquence de récolte, l’export CSV et la modération des profils.'
              : 'Aucun code administrateur n’est encore défini. Choisissez un code (4 caractères minimum) pour sécuriser l’administration du jeu.'}
          </p>

          {authError && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={configured ? 'Code administrateur' : 'Nouveau code administrateur'}
              minLength={4}
              required
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400"
            >
              {configured ? 'Accéder au tableau de bord' : 'Enregistrer et ouvrir'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2">
            <Shield className="w-6 h-6 text-sky-400" />
            Tableau de bord Enseignant & Modération
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Mode Classe (récolte 15 min), suivi des compétences/erreurs, export CSV, Bug Bounty et suppression des profils de test.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadDashboard(token)}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 self-start"
        >
          Actualiser
        </button>
      </div>

      {/* Global Admin & Mode Classe Config */}
      {config && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-emerald-400" />
              Paramètres de saison & Mode Classe
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfig({ ...config, harvestCooldownMinutes: 15 })}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                Préréglage Classe (15 min)
              </button>
              <button
                type="button"
                onClick={() => setConfig({ ...config, harvestCooldownMinutes: 300 })}
                className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Standard (5h / 300 min)
              </button>
            </div>
          </div>

          {saveMessage && (
            <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200">
              {saveMessage}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="block space-y-1.5 lg:col-span-2">
              <span className="text-xs text-slate-400">Nom de la saison / veille</span>
              <input
                type="text"
                value={config.seasonName}
                onChange={(e) => setConfig({ ...config, seasonName: e.target.value })}
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Récolte base (minutes : 5 – 360)</span>
              <input
                type="number"
                min={5}
                max={360}
                value={config.harvestCooldownMinutes}
                onChange={(e) =>
                  setConfig({ ...config, harvestCooldownMinutes: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm text-slate-100"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Attente indices 1/2/3 (min/niv)</span>
              <input
                type="number"
                min={1}
                max={30}
                value={config.hintStepMinutes ?? 10}
                onChange={(e) =>
                  setConfig({ ...config, hintStepMinutes: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm text-slate-100"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Multiplicateur Crédits (0.5 – 3)</span>
              <input
                type="number"
                step="0.25"
                min={0.5}
                max={3}
                value={config.creditMultiplier}
                onChange={(e) =>
                  setConfig({ ...config, creditMultiplier: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm text-slate-100"
              />
            </label>

            <label className="block space-y-1.5 lg:col-span-2">
              <span className="text-xs text-slate-400">Défi de la semaine</span>
              <input
                type="text"
                value={config.weeklyChallenge}
                onChange={(e) => setConfig({ ...config, weeklyChallenge: e.target.value })}
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </label>

            <label className="flex items-center gap-2.5 pt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={config.progressiveChapters}
                onChange={(e) => setConfig({ ...config, progressiveChapters: e.target.checked })}
                className="w-4 h-4 accent-emerald-500"
              />
              <span className="text-xs font-medium text-slate-200">
                Déblocage progressif (Ch.1 → Ch.6)
              </span>
            </label>

            <label className="flex items-center gap-2.5 pt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={config.allowPublicRaids}
                onChange={(e) => setConfig({ ...config, allowPublicRaids: e.target.checked })}
                className="w-4 h-4 accent-emerald-500"
              />
              <span className="text-xs font-medium text-slate-200">
                Autoriser les raids publics
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Préparation 1v1/2v2 (sec)</span>
              <input
                type="number"
                min={15}
                max={90}
                value={config.prepDurationSec}
                onChange={(e) =>
                  setConfig({ ...config, prepDurationSec: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm text-slate-100"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Assaut 1v1/2v2 (sec)</span>
              <input
                type="number"
                min={45}
                max={180}
                value={config.assaultDurationSec}
                onChange={(e) =>
                  setConfig({ ...config, assaultDurationSec: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm text-slate-100"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-slate-400">Annonce affichée à tous les joueurs</span>
            <textarea
              rows={2}
              value={config.announcement}
              onChange={(e) => setConfig({ ...config, announcement: e.target.value })}
              className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </label>

          <button
            type="submit"
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            Appliquer la configuration
          </button>
        </form>
      )}

      {/* Student Progression Table + Mistakes + CSV Export + Profile Deletion */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            Suivi des élèves & Comptes ({filteredPlayers.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value.toUpperCase())}
              placeholder="Filtrer classe..."
              className="min-h-[38px] px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
            />
            <button
              type="button"
              onClick={exportCsv}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter CSV
            </button>
          </div>
        </div>

        {filteredPlayers.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun élève ou joueur enregistré pour ce filtre.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 pr-3 font-medium">Pseudo</th>
                  <th className="py-2.5 px-2 font-medium">Classe</th>
                  <th className="py-2.5 px-2 font-medium">Chapitres & Étoiles</th>
                  <th className="py-2.5 px-2 font-medium">Erreurs fréquentes</th>
                  <th className="py-2.5 px-2 font-medium">Niv. / ELO</th>
                  <th className="py-2.5 px-2 font-medium">Crédits</th>
                  <th className="py-2.5 pl-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredPlayers.map((pl) => {
                  const records = Object.values(pl.completedMissions ?? {});
                  const totalStars = records.reduce((s, r) => s + r.stars, 0);
                  const topMistakes = Object.entries(pl.commonMistakes ?? {})
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 2);

                  return (
                    <tr key={pl.id} className="text-slate-200">
                      <td className="py-2.5 pr-3 font-medium">{pl.pseudo}</td>
                      <td className="py-2.5 px-2 font-mono text-sky-300">{pl.classCode ?? '—'}</td>
                      <td className="py-2.5 px-2 font-mono tabular-nums">
                        {records.length}/{CAMPAIGN_MISSIONS.length} ch · {totalStars}★
                      </td>
                      <td className="py-2.5 px-2 text-[11px] text-amber-300">
                        {topMistakes.length > 0
                          ? topMistakes.map(([k, v]) => `${k} (${v})`).join(', ')
                          : 'Aucune'}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums">
                        Niv.{pl.level} · {pl.elo}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-amber-300">
                        {pl.credits} cr
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(pl.id, pl.pseudo)}
                          title={`Supprimer ${pl.pseudo}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bug Bounty Submissions */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
          <Bug className="w-4 h-4 text-amber-400" />
          Signalements Bug Bounty des élèves ({bugBounties.length})
        </h2>

        {bugBounties.length === 0 ? (
          <p className="text-xs text-slate-400">Aucun signalement soumis pour le moment.</p>
        ) : (
          <div className="space-y-2.5">
            {bugBounties.map((b) => (
              <div
                key={b.id}
                className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="text-xs font-mono text-sky-300">
                    {b.pseudo} · {b.category}
                  </div>
                  <p className="text-xs text-slate-200">{b.detail}</p>
                </div>
                {b.status === 'validated' ? (
                  <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Récompensé (+30 cr)
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleValidateBounty(b.id)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-semibold hover:bg-amber-300 shrink-0"
                  >
                    Valider (+30 crédits)
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Match & Raid Reports */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-100">
          Historique global & Modération des matchs ({reports.length})
        </h2>

        {reports.length === 0 ? (
          <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-sm text-slate-400">
            Aucun rapport de combat enregistré pour l’instant.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono text-slate-200 font-semibold">
                    {rep.mode} · {rep.roomCode} · {MAP_DEFINITIONS[rep.mapId].name}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteReport(rep.id)}
                    aria-label="Supprimer le rapport"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-sm font-semibold text-slate-100">
                  {rep.winnerSummary}
                </div>
                <div className="space-y-1 pt-2 border-t border-slate-800">
                  {rep.players.map((p) => (
                    <div key={p.playerId} className="flex justify-between text-xs">
                      <span className="text-slate-200">{p.pseudo}</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        +{p.creditsEarned} cr
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
