import React, { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Filter, Shield, Trophy } from 'lucide-react';
import { CYBER_CARDS, getLeagueMeta } from '../shared/catalog.ts';
import type { AdminConfig, LeagueId } from '../shared/types.ts';
import { AdminView } from './AdminView.tsx';

interface LeaderboardRow {
  rank: number;
  id: string;
  pseudo: string;
  classCode?: string;
  level: number;
  elo: number;
  league: LeagueId;
  coreLevel: number;
  wins: number;
  raidsWon: number;
  threatsCountered: number;
  trophiesCount: number;
  xp: number;
}

interface LeaderboardViewProps {
  defaultClassCode?: string;
  onConfigUpdated: (config: AdminConfig) => void;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  defaultClassCode,
  onConfigUpdated,
}) => {
  const [subTab, setSubTab] = useState<'ranking' | 'mitre' | 'admin'>('ranking');
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [classFilter, setClassFilter] = useState(defaultClassCode ?? '');
  const [onlyMyClass, setOnlyMyClass] = useState(false);

  const loadLeaderboard = (filterCode?: string) => {
    setLoading(true);
    const qs = filterCode ? `?classCode=${encodeURIComponent(filterCode)}` : '';
    fetch(`/api/leaderboard${qs}`)
      .then((r) => r.json())
      .then((data: { leaderboard?: LeaderboardRow[] }) => {
        setRows(data.leaderboard ?? []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadLeaderboard(onlyMyClass ? classFilter : undefined);
  }, [onlyMyClass, classFilter]);

  const attackCards = CYBER_CARDS.filter((c) => c.role === 'ATTACK');
  const defenseCards = CYBER_CARDS.filter((c) => c.role === 'DEFENSE');

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">
            Classement Public & Référentiel MITRE ATT&CK / D3FEND
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Comparez les défenseurs par classe et consultez les correspondances officielles ATT&CK / D3FEND.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setSubTab('ranking')}
            className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'ranking'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            Classement
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mitre')}
            className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'mitre'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 text-sky-400" />
            Matrice MITRE
          </button>
          <button
            type="button"
            onClick={() => setSubTab('admin')}
            className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'admin'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
            Admin / Classe
          </button>
        </div>
      </div>

      {subTab === 'admin' ? (
        <AdminView onConfigUpdated={onConfigUpdated} />
      ) : subTab === 'ranking' ? (
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value.toUpperCase())}
                placeholder="Filtrer par code classe (ex: 3B-INFO)"
                maxLength={20}
                className="min-h-[38px] px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={() => setOnlyMyClass((v) => !v)}
                className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold ${
                  onlyMyClass
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                {onlyMyClass ? 'Filtre actif' : 'Tous les groupes'}
              </button>
            </div>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {rows.length} profils affichés
            </span>
          </div>

          {loading ? (
            <div className="text-sm text-slate-400 py-6">Chargement du classement...</div>
          ) : rows.length === 0 ? (
            <div className="text-sm text-slate-400 py-6">
              Aucun joueur classé pour ce filtre.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 text-xs">
                    <th className="py-3 pr-3 font-medium">Rang</th>
                    <th className="py-3 px-3 font-medium">Joueur</th>
                    <th className="py-3 px-3 font-medium">Classe</th>
                    <th className="py-3 px-3 font-medium">Ligue</th>
                    <th className="py-3 px-3 font-medium">ELO</th>
                    <th className="py-3 px-3 font-medium">Noyau</th>
                    <th className="py-3 px-3 font-medium">Victoires</th>
                    <th className="py-3 px-3 font-medium">Raids</th>
                    <th className="py-3 pl-3 font-medium text-right">Trophées</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {rows.map((r) => {
                    const leagueMeta = getLeagueMeta(r.league ?? 'bronze');
                    return (
                      <tr key={r.id} className="text-slate-200">
                        <td className="py-3 pr-3 font-mono font-bold tabular-nums text-amber-300">
                          #{r.rank}
                        </td>
                        <td className="py-3 px-3 font-semibold">{r.pseudo}</td>
                        <td className="py-3 px-3 font-mono text-xs text-sky-300">
                          {r.classCode ?? '—'}
                        </td>
                        <td className={`py-3 px-3 text-xs font-semibold ${leagueMeta.colorClass}`}>
                          {leagueMeta.name}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-100">
                          {r.elo ?? 1000}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-emerald-400">
                          Noyau {r.coreLevel}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums">{r.wins}</td>
                        <td className="py-3 px-3 font-mono tabular-nums">{r.raidsWon}</td>
                        <td className="py-3 pl-3 font-mono tabular-nums text-right text-sky-400">
                          {r.trophiesCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-4 text-xs text-slate-300">
            <span>
              Corpus aligné sur les techniques/mitigations Enterprise MITRE ATT&CK et la déception MITRE D3FEND (D3-DECOY).
            </span>
            <div className="flex items-center gap-4">
              <a
                href="https://attack.mitre.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-400 hover:text-sky-300 font-medium flex items-center gap-1"
              >
                attack.mitre.org
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href="https://d3fend.mitre.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-1"
              >
                d3fend.mitre.org
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {attackCards.map((atk) => {
              const matchingDefs = defenseCards.filter((d) => d.counters.includes(atk.id));
              return (
                <div
                  key={atk.id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-rose-400">
                      {atk.mitreId} · {atk.name}
                    </span>
                    <span className="text-[11px] text-slate-400">{atk.mitreTactic}</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {atk.pedagogyNote}
                  </p>
                  <div className="pt-2 border-t border-slate-800 text-xs">
                    <span className="text-slate-400">Contre-mesures vérifiées : </span>
                    <span className="text-emerald-400 font-medium">
                      {matchingDefs.length > 0
                        ? matchingDefs
                            .map(
                              (d) =>
                                `${d.mitreId}${d.mitreFramework === 'D3FEND' ? ' [D3FEND]' : ''} (${d.shortName})`,
                            )
                            .join(' · ')
                        : 'Pare-feu & Segmentation VLAN'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
