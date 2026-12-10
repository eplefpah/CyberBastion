import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Play,
  RefreshCw,
  Shield,
  Swords,
  Users,
} from 'lucide-react';
import { MAP_DEFINITIONS } from '../shared/catalog.ts';
import {
  AdminConfig,
  GameMode,
  MapId,
  MatchRoomState,
  MatrixTheme,
  PlayerProfile,
} from '../shared/types.ts';

interface PublicRoomInfo {
  roomCode: string;
  mode: GameMode;
  mapId: MapId;
  matrixTheme: MatrixTheme;
  playerCount: number;
  maxPlayers: number;
}

interface LobbyViewProps {
  profile: PlayerProfile;
  activeRoom: MatchRoomState | null;
  wsError: string | null;
  adminConfig: AdminConfig;
  onCreateRoom: (mode: GameMode, mapId: MapId, matrixTheme: MatrixTheme) => void;
  onJoinRoom: (roomCode: string) => void;
  onSwitchSide: () => void;
  onConfigRoom: (mapId: MapId, matrixTheme: MatrixTheme) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
  onOpenTutorial: () => void;
  onOpenRaids: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  profile,
  activeRoom,
  wsError,
  adminConfig,
  onCreateRoom,
  onJoinRoom,
  onSwitchSide,
  onConfigRoom,
  onStartMatch,
  onLeaveRoom,
  onOpenTutorial,
  onOpenRaids,
}) => {
  const [selectedMode, setSelectedMode] = useState<'1V1' | '2V2'>('1V1');
  const [selectedMap, setSelectedMap] = useState<MapId>('lycee');
  const [selectedTheme, setSelectedTheme] = useState<MatrixTheme>('green');
  const [joinCode, setJoinCode] = useState('');
  const [publicRooms, setPublicRooms] = useState<PublicRoomInfo[]>([]);
  const [copied, setCopied] = useState(false);

  const fetchRooms = async () => {
    try {
      const res = await fetch('/api/rooms');
      if (res.ok) {
        const data = (await res.json()) as { rooms: PublicRoomInfo[] };
        setPublicRooms(data.rooms ?? []);
      }
    } catch {
      // ignore transient network errors
    }
  };

  useEffect(() => {
    if (!activeRoom) {
      fetchRooms();
      const t = setInterval(fetchRooms, 5000);
      return () => clearInterval(t);
    }
  }, [activeRoom]);

  if (activeRoom && activeRoom.phase === 'LOBBY') {
    const isHost = activeRoom.hostId === profile.id;
    const defenders = activeRoom.participants.filter((p) => p.side === 'DEFENSE');
    const attackers = activeRoom.participants.filter((p) => p.side === 'ATTACK');
    const canStart = defenders.length >= 1 && attackers.length >= 1;

    const handleCopy = () => {
      navigator.clipboard?.writeText(activeRoom.roomCode).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    };

    return (
      <div className="max-w-4xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div>
            <div className="text-xs text-slate-400">
              Salon {activeRoom.mode === '2V2' ? '2 contre 2' : '1 contre 1'} · {MAP_DEFINITIONS[activeRoom.mapId].name}
            </div>
            <div className="flex items-center gap-3 mt-1">
              <span className="font-mono text-2xl font-bold tracking-wider text-slate-100 tabular-nums">
                {activeRoom.roomCode}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700 flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Copié' : 'Copier le code'}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSwitchSide}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 flex items-center gap-2 whitespace-nowrap"
            >
              <ArrowLeftRight className="w-4 h-4" />
              Changer d’équipe
            </button>
            <button
              type="button"
              onClick={onLeaveRoom}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-700 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
            >
              Quitter
            </button>
          </div>
        </div>

        {wsError && (
          <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200">
            {wsError}
          </div>
        )}

        {activeRoom.participants.length >= 2 && (() => {
          const levels = activeRoom.participants.map((p) => p.level);
          const gap = Math.max(...levels) - Math.min(...levels);
          return gap >= 3 ? (
            <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200">
              Écart de niveau détecté ({gap} niveaux) : le joueur de plus bas niveau recevra automatiquement +1.5 Énergie au coup d’envoi pour équilibrer la partie.
            </div>
          ) : null;
        })()}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-emerald-400 flex items-center gap-2">
                <Shield className="w-4 h-4" />
                Équipe Défense (Manche 1)
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {defenders.length} / {activeRoom.mode === '2V2' ? 2 : 1}
              </span>
            </div>
            {defenders.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                En attente d’un défenseur...
              </p>
            ) : (
              <div className="space-y-2">
                {defenders.map((p) => (
                  <div
                    key={p.playerId}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800"
                  >
                    <span className="text-sm font-medium text-slate-100">
                      {p.pseudo} {p.playerId === profile.id ? '(Vous)' : ''}
                    </span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      Niv. {p.level}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-slate-900 border border-rose-500/30 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-rose-400 flex items-center gap-2">
                <Swords className="w-4 h-4" />
                Équipe Attaque (Manche 1)
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {attackers.length} / {activeRoom.mode === '2V2' ? 2 : 1}
              </span>
            </div>
            {attackers.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                Partagez le code {activeRoom.roomCode} à un autre joueur...
              </p>
            ) : (
              <div className="space-y-2">
                {attackers.map((p) => (
                  <div
                    key={p.playerId}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800"
                  >
                    <span className="text-sm font-medium text-slate-100">
                      {p.pseudo} {p.playerId === profile.id ? '(Vous)' : ''}
                    </span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      Niv. {p.level}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {isHost && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-200">
              Paramètres de la carte et du thème matriciel
            </h3>
            <div className="flex flex-wrap gap-2">
              {Object.values(MAP_DEFINITIONS).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onConfigRoom(m.id, activeRoom.matrixTheme)}
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                    activeRoom.mapId === m.id
                      ? 'bg-slate-800 border-sky-400 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">Couleur du code de fond :</span>
              <button
                type="button"
                onClick={() => onConfigRoom(activeRoom.mapId, 'green')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border ${
                  activeRoom.matrixTheme === 'green'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Vert Matrice
              </button>
              <button
                type="button"
                onClick={() => onConfigRoom(activeRoom.mapId, 'blue')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border ${
                  activeRoom.matrixTheme === 'blue'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Bleu Cyber
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="text-xs text-slate-400">
            Saison active : <span className="text-slate-200 font-medium">{activeRoom.adminConfig.seasonName}</span>
          </div>
          {isHost ? (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStartMatch}
              className={`min-h-[48px] px-6 py-3 rounded-xl text-sm font-semibold flex items-center gap-2 whitespace-nowrap ${
                canStart
                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
              }`}
            >
              <Play className="w-4 h-4" />
              Lancer le match
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-400">
              En attente du lancement par l’hôte...
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-6">
      {/* Season Hero & Quick Solo / Raid Modes */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-mono text-sky-400">
            {adminConfig.seasonName} · Crédits x{adminConfig.creditMultiplier}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-100">
            Arène Tactique & Raids Cyber
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            {adminConfig.announcement}
          </p>
          {adminConfig.weeklyChallenge && (
            <div className="text-xs font-mono text-amber-300 pt-1">
              {adminConfig.weeklyChallenge}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {adminConfig.allowPublicRaids && (
            <button
              type="button"
              onClick={onOpenRaids}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-500 text-white font-semibold text-sm hover:bg-rose-400 transition-colors flex items-center gap-2 whitespace-nowrap"
            >
              <Swords className="w-4 h-4" />
              Raid sur un Bastion
            </button>
          )}
          <button
            type="button"
            onClick={onOpenTutorial}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 transition-colors whitespace-nowrap"
          >
            Survie par Vagues (6)
          </button>
        </div>
      </div>

      {wsError && (
        <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200">
          {wsError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Create 1v1 / 2v2 Room */}
        <section className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-100">
              Créer un duel en direct (1v1 ou 2v2)
            </h2>

            <div className="space-y-2">
              <span className="text-xs text-slate-400">Format d’affrontement</span>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedMode('1V1')}
                  className={`min-h-[48px] p-3 rounded-xl border text-left transition-colors ${
                    selectedMode === '1V1'
                      ? 'bg-slate-800 border-emerald-400 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-sm font-semibold">Duel 1 contre 1</div>
                  <div className="text-xs text-slate-400">2 manches · Rôles inversés</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMode('2V2')}
                  className={`min-h-[48px] p-3 rounded-xl border text-left transition-colors ${
                    selectedMode === '2V2'
                      ? 'bg-slate-800 border-emerald-400 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-sm font-semibold">Équipes 2 contre 2</div>
                  <div className="text-xs text-slate-400">Coopération Attaque / Défense</div>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs text-slate-400">Infrastructure de l’arène</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {Object.values(MAP_DEFINITIONS).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMap(m.id);
                      setSelectedTheme(m.defaultTheme);
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      selectedMap === m.id
                        ? 'bg-slate-800 border-sky-400 text-slate-100'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-sm font-semibold">{m.name}</div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {m.subtitle}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-slate-400">Police de code sur la carte :</span>
              <button
                type="button"
                onClick={() => setSelectedTheme('green')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border ${
                  selectedTheme === 'green'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Vert Hacker
              </button>
              <button
                type="button"
                onClick={() => setSelectedTheme('blue')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border ${
                  selectedTheme === 'blue'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Bleu Cyber
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onCreateRoom(selectedMode, selectedMap, selectedTheme)}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors"
          >
            Créer la salle et obtenir le code
          </button>
        </section>

        {/* Join by Code or Open Public Rooms */}
        <section className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-100">
              Rejoindre une partie
            </h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (joinCode.trim().length >= 4) {
                  onJoinRoom(joinCode.trim().toUpperCase());
                }
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Code salle (ex: A7K9P2)"
                maxLength={8}
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-950 border border-slate-800 font-mono text-sm uppercase tracking-wider text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 text-slate-950 text-xs font-semibold hover:bg-white whitespace-nowrap"
              >
                Rejoindre
              </button>
            </form>

            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Salles publiques ouvertes
                </span>
                <button
                  type="button"
                  onClick={fetchRooms}
                  className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Actualiser
                </button>
              </div>

              {publicRooms.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Aucune salle en attente. Créez un salon ou lancez un Raid !
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {publicRooms.map((r) => (
                    <button
                      key={r.roomCode}
                      type="button"
                      onClick={() => onJoinRoom(r.roomCode)}
                      className="w-full min-h-[52px] flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 hover:border-sky-400/60 text-left transition-colors"
                    >
                      <div>
                        <div className="font-mono text-sm font-bold text-slate-100">
                          {r.roomCode} · {r.mode === '2V2' ? '2v2' : '1v1'}
                        </div>
                        <div className="text-xs text-slate-400">
                          {MAP_DEFINITIONS[r.mapId].name}
                        </div>
                      </div>
                      <span className="font-mono text-xs text-emerald-400 tabular-nums">
                        {r.playerCount}/{r.maxPlayers} joueurs
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 grid grid-cols-3 gap-2 text-center">
            <div className="p-2 rounded-xl bg-slate-950/60">
              <div className="font-mono text-base font-bold tabular-nums text-emerald-400">
                {profile.stats.wins}
              </div>
              <div className="text-[11px] text-slate-400">Victoires</div>
            </div>
            <div className="p-2 rounded-xl bg-slate-950/60">
              <div className="font-mono text-base font-bold tabular-nums text-rose-400">
                {profile.stats.raidsWon}
              </div>
              <div className="text-[11px] text-slate-400">Raids gagnés</div>
            </div>
            <div className="p-2 rounded-xl bg-slate-950/60">
              <div className="font-mono text-base font-bold tabular-nums text-sky-400">
                {profile.unlockedCardIds.length}/24
              </div>
              <div className="text-[11px] text-slate-400">Cartes MITRE</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
