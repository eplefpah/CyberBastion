import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LogOut,
  Shield,
  Swords,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { MAP_DEFINITIONS, getCardById } from '../shared/catalog.ts';
import { MatchRoomState, RoomParticipant } from '../shared/types.ts';
import { soundFx } from '../utils/soundFx.ts';
import { CoachDebriefPanel } from './CoachDebriefPanel.tsx';
import { CyberCardTile } from './CyberCardTile.tsx';
import { IsometricArena } from './IsometricArena.tsx';
import { TacticalTerminal } from './TacticalTerminal.tsx';

interface BattleHudProps {
  room: MatchRoomState;
  playerId: string;
  onReadyAssault: () => void;
  onPlayDefense: (cardId: string, slotId: string) => void;
  onPlayAttack: (cardId: string, entryId: 'N' | 'E' | 'S' | 'W') => void;
  onSendCliCommand: (command: string) => void;
  onLeaveMatch: () => void;
}

export const BattleHud: React.FC<BattleHudProps> = ({
  room,
  playerId,
  onReadyAssault,
  onPlayDefense,
  onPlayAttack,
  onSendCliCommand,
  onLeaveMatch,
}) => {
  const me: RoomParticipant | undefined = room.participants.find(
    (p) => p.playerId === playerId,
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<'N' | 'E' | 'S' | 'W'>('N');
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [quickFillCommand, setQuickFillCommand] = useState<string | null>(null);
  const [sideMode, setSideMode] = useState<'cli' | 'logs'>('cli');
  const [mobileTerminalOpen, setMobileTerminalOpen] = useState(false);
  const [muted, setMuted] = useState<boolean>(soundFx.muted);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (me && selectedCardId && !me.hand.includes(selectedCardId)) {
      setSelectedCardId(me.hand[0] ?? null);
    } else if (me && !selectedCardId) {
      setSelectedCardId(me.hand[0] ?? null);
    }
  }, [me, selectedCardId, room.round, room.phase]);

  if (!me) return null;

  const mapDef = MAP_DEFINITIONS[room.mapId];
  const remainingSec = Math.max(0, Math.ceil((room.phaseEndsAt - nowMs) / 1000));
  const selectedCard = selectedCardId ? getCardById(selectedCardId) : undefined;
  const nextCard = getCardById(me.nextCardId);
  const myCliLogs = room.cliLogsByPlayer?.[playerId] ?? [];
  const myCommandsHistory = myCliLogs.filter((l) => l.kind === 'command').map((l) => l.text);
  const recentSyslogs = (room.syslogEvents ?? []).slice(0, 4).map((s) => s.message);

  const toggleMute = () => {
    soundFx.muted = !muted;
    setMuted(soundFx.muted);
  };

  const handleSelectSlot = (slotId: string) => {
    setSelectedSlotId(slotId);
    if (me.side !== 'DEFENSE' || !selectedCardId) return;
    soundFx.playDeploy('DEFENSE');
    onPlayDefense(selectedCardId, slotId);
  };

  const handleExecCli = (cmd: string) => {
    setQuickFillCommand(null);
    onSendCliCommand(cmd);
  };

  const handlePrefillDefenseParry = (parryCmd: string) => {
    setQuickFillCommand(parryCmd);
    setSideMode('cli');
    setMobileTerminalOpen(true);
  };

  const handleSelectRecommendedCard = (cardId?: string, slotId?: string) => {
    if (slotId) setSelectedSlotId(slotId);
    if (cardId && me.hand.includes(cardId)) {
      setSelectedCardId(cardId);
    }
  };

  const handleSelectEntry = (entryId: 'N' | 'E' | 'S' | 'W') => {
    setSelectedEntryId(entryId);
    if (me.side === 'ATTACK' && room.phase === 'ASSAULT' && selectedCardId) {
      soundFx.playDeploy('ATTACK');
      onPlayAttack(selectedCardId, entryId);
    }
  };

  const phaseLabel =
    room.phase === 'PREP'
      ? 'Préparation'
      : room.phase === 'ASSAULT'
        ? 'Assaut en direct'
        : room.phase === 'ROUND_END'
          ? 'Fin de manche'
          : 'Fin de partie';

  return (
    <div className="flex flex-col h-[calc(100dvh-56px)] lg:h-[calc(100dvh-64px)] max-w-7xl mx-auto px-2 sm:px-4 py-2 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 shrink-0">
        <div className="flex items-center gap-3 text-xs sm:text-sm">
          <span
            className={`font-semibold flex items-center gap-1.5 ${
              me.side === 'DEFENSE' ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {me.side === 'DEFENSE' ? (
              <Shield className="w-4 h-4" />
            ) : (
              <Swords className="w-4 h-4" />
            )}
            {me.side === 'DEFENSE' ? 'Défense' : 'Attaque'}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-200 font-medium">
            Manche {room.round}/2
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-300">{phaseLabel}</span>
          {room.levelBalanceNote && (
            <span className="hidden xl:inline text-[11px] font-mono text-amber-300">
              · {room.levelBalanceNote}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums">
          {(['A', 'B', 'C', 'CORE'] as const).map((key) => {
            const obj = room.objectives[key];
            return (
              <span
                key={key}
                className={
                  obj.captured
                    ? 'text-rose-400 font-semibold'
                    : 'text-emerald-400'
                }
              >
                {key === 'CORE' ? 'Noyau' : key}{' '}
                {obj.captured ? 'Pris' : `${Math.round((obj.hp / obj.maxHp) * 100)}%`}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 font-mono text-sm font-bold tabular-nums text-amber-300 px-2">
            <Clock className="w-4 h-4" />
            {remainingSec}s
          </div>
          <button
            type="button"
            onClick={() => setMobileTerminalOpen((v) => !v)}
            className={`lg:hidden min-h-[40px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              mobileTerminalOpen
                ? 'bg-sky-500 text-slate-950'
                : 'bg-slate-800 text-slate-200'
            }`}
          >
            <Terminal className="w-4 h-4" />
            CLI
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Activer le son' : 'Couper le son'}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onLeaveMatch}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Quitter
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-0 relative">
          <IsometricArena
            mapId={room.mapId}
            matrixTheme={room.matrixTheme}
            playerSide={me.side}
            phase={room.phase}
            selectedCardId={selectedCardId}
            selectedEntryId={selectedEntryId}
            selectedSlotId={selectedSlotId}
            objectives={room.objectives}
            defenses={room.defenses}
            attacks={room.attacks}
            signals={room.signals}
            onSelectSlot={handleSelectSlot}
            onSelectEntry={handleSelectEntry}
          />

          {(room.phase === 'ROUND_END' || room.phase === 'MATCH_END') && (
            <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 rounded-2xl overflow-y-auto">
              <div className="max-w-lg w-full bg-slate-900 border border-slate-700 rounded-2xl p-6 space-y-4">
                <h2 className="text-xl font-bold text-slate-100">
                  {room.phase === 'ROUND_END'
                    ? `Fin de la manche ${room.round}`
                    : room.winnerSummaryText ?? 'Bilan final du match'}
                </h2>
                <p className="text-sm text-slate-300">
                  {room.phase === 'ROUND_END'
                    ? room.round === 1
                      ? 'Les rôles Attaque et Défense vont être inversés pour la manche 2.'
                      : 'Calcul des crédits, ELO, trophées et mise à jour du classement...'
                    : `Manche 1 : ${room.roundScores.round1AttackerPoints} pts (${
                        (room.roundScores.round1Captured?.length ?? 0) > 0
                          ? room.roundScores.round1Captured!.join('+')
                          : 'aucun secteur'
                      }) · Manche 2 : ${room.roundScores.round2AttackerPoints} pts (${
                        (room.roundScores.round2Captured?.length ?? 0) > 0
                          ? room.roundScores.round2Captured!.join('+')
                          : 'aucun secteur'
                      }).`}
                </p>
                {room.phase === 'MATCH_END' && (
                  <div className="space-y-3 text-xs text-slate-300 border-t border-slate-800 pt-3">
                    <div>
                      Vos crédits, votre XP, votre ELO de ligue et vos trophées ont été crédités sur votre profil.
                    </div>
                    <CoachDebriefPanel
                      modeLabel={`Match ${room.mode} · ${mapDef.name}`}
                      role={me.side}
                      won={Boolean(room.winnerPlayerIds?.includes(playerId))}
                      durationSec={Math.max(30, room.roundScores.round1TimeSec + room.roundScores.round2TimeSec)}
                      commandsExecuted={myCommandsHistory}
                      mitreTags={room.mitreLogs.slice(0, 6).map((m) => m.mitreId)}
                    />
                    <button
                      type="button"
                      onClick={onLeaveMatch}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400"
                    >
                      Retour aux combats
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {mobileTerminalOpen && (
          <div className="lg:hidden h-72 shrink-0 flex flex-col gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setSideMode('cli')}
                className={`flex-1 py-1 rounded-lg text-xs font-semibold ${
                  sideMode === 'cli' ? 'bg-slate-800 text-sky-300' : 'text-slate-400'
                }`}
              >
                Terminal
              </button>
              <button
                type="button"
                onClick={() => setSideMode('logs')}
                className={`flex-1 py-1 rounded-lg text-xs font-semibold ${
                  sideMode === 'logs' ? 'bg-slate-800 text-rose-300' : 'text-slate-400'
                }`}
              >
                Accès & Commandes ({room.syslogEvents.length})
              </button>
            </div>
            {sideMode === 'cli' ? (
              <div className="flex-1 min-h-0">
                <TacticalTerminal
                  role={me.side}
                  logs={myCliLogs}
                  onExecute={handleExecCli}
                  contextTitle={`Match ${room.mode} · ${mapDef.name}`}
                  currentObjective={
                    me.side === 'ATTACK'
                      ? 'Cartographiez la cible (nmap, curl) puis lancez des exploits CLI (2 énergie) ou des cartes.'
                      : 'Inspectez les logs (tail, grep, ps) et bloquez les IP / PIDs attaquants avec iptables ou kill.'
                  }
                  recentLogsForCoach={recentSyslogs}
                  quickFillCommand={quickFillCommand}
                  onQuickFillApplied={() => setQuickFillCommand(null)}
                  compact
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
                {room.syslogEvents.length === 0 ? (
                  <p className="text-xs text-slate-500 p-2">Aucune commande d’attaque détectée pour le moment.</p>
                ) : (
                  room.syslogEvents.slice(0, 6).map((ev) => (
                    <div key={ev.id} className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1">
                      <div className="flex justify-between font-mono text-[10px] text-slate-300">
                        <span>{ev.mitreId} · Sec {ev.sector}</span>
                        <span>{ev.sourceIp} · PID {ev.pid}</span>
                      </div>
                      {ev.commandLine && (
                        <div className="px-2 py-1 rounded bg-[#050A12] font-mono text-[11px] text-rose-300 break-all">
                          $ {ev.commandLine}
                        </div>
                      )}
                      {ev.targetAccess && (
                        <div className="font-mono text-[10px] text-sky-300">Accès : {ev.targetAccess}</div>
                      )}
                      {me.side === 'DEFENSE' && ev.parryCommand && (
                        <button
                          type="button"
                          onClick={() => handlePrefillDefenseParry(ev.parryCommand!)}
                          className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[10px] font-semibold"
                        >
                          Parer : {ev.parryCommand}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        <aside className="hidden lg:flex lg:w-[400px] flex-col gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div>
              <div className="text-sm font-semibold text-slate-100">{mapDef.name}</div>
              <div className="text-[11px] text-slate-400">{room.adminConfig.seasonName}</div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => setSideMode('cli')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                  sideMode === 'cli' ? 'bg-slate-800 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Terminal
              </button>
              <button
                type="button"
                onClick={() => setSideMode('logs')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                  sideMode === 'logs' ? 'bg-slate-800 text-rose-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Accès & MITRE ({Math.max(room.syslogEvents.length, room.mitreLogs.length)})
              </button>
            </div>
          </div>

          {sideMode === 'cli' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <TacticalTerminal
                role={me.side}
                logs={myCliLogs}
                onExecute={handleExecCli}
                contextTitle={`Match ${room.mode} · ${mapDef.name}`}
                currentObjective={
                  me.side === 'ATTACK'
                    ? 'Cartographiez les ports ouverts (nmap, curl) et frappez avec sqlmap, hydra, exploit ou pivot (2 énergie).'
                    : 'Consultez tail/ps/ss pour repérer IP ou PID attaquant, puis bloquez via iptables, kill, patch ou vlan-isolate.'
                }
                recentLogsForCoach={recentSyslogs}
                quickFillCommand={quickFillCommand}
                onQuickFillApplied={() => setQuickFillCommand(null)}
              />
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto pr-1">
              {selectedCard && (
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5 shrink-0">
                  <div className="text-xs font-mono text-sky-400">
                    {selectedCard.mitreId} · {selectedCard.mitreTactic}
                  </div>
                  <div className="text-sm font-semibold text-slate-100">
                    {selectedCard.name}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {selectedCard.pedagogyNote}
                  </p>
                </div>
              )}

              {room.syslogEvents.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-mono text-rose-300 uppercase tracking-wide">
                    Commandes d’attaque & Accès touchés
                  </div>
                  {room.syslogEvents.slice(0, 8).map((ev) => {
                    const recCard = ev.recommendedCardId ? getCardById(ev.recommendedCardId) : undefined;
                    const inHand = ev.recommendedCardId ? me.hand.includes(ev.recommendedCardId) : false;
                    return (
                      <div
                        key={ev.id}
                        className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-200">
                            {ev.mitreId} · Secteur {ev.sector}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {ev.sourceIp} · PID {ev.pid}
                          </span>
                        </div>
                        {ev.commandLine && (
                          <div className="px-2 py-1 rounded bg-[#050A12] border border-slate-800 font-mono text-[11px] text-rose-300 break-all">
                            $ {ev.commandLine}
                          </div>
                        )}
                        {ev.targetAccess && (
                          <div className="font-mono text-[11px] text-sky-300">
                            Accès : {ev.targetAccess}
                          </div>
                        )}
                        {me.side === 'DEFENSE' && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {ev.parryCommand && (
                              <button
                                type="button"
                                onClick={() => handlePrefillDefenseParry(ev.parryCommand!)}
                                className="px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[10px] font-semibold hover:bg-emerald-500/25"
                              >
                                Parer : {ev.parryCommand}
                              </button>
                            )}
                            {recCard && ev.recommendedSlotId && (
                              <button
                                type="button"
                                onClick={() => handleSelectRecommendedCard(recCard.id, ev.recommendedSlotId)}
                                className="px-2 py-1 rounded-md bg-sky-500/15 border border-sky-500/40 text-sky-200 text-[10px] font-semibold hover:bg-sky-500/25"
                              >
                                {inHand
                                  ? `Déployer ${recCard.shortName} sur ${ev.recommendedSlotId.toUpperCase()}`
                                  : `Cible ${ev.recommendedSlotId.toUpperCase()} (${recCard.shortName})`}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-2">
                {room.mitreLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    En attente des premières actions sur le réseau...
                  </p>
                ) : (
                  room.mitreLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800/80 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-slate-300 font-semibold">
                          {log.mitreId} · {log.title}
                        </span>
                        <span
                          className={
                            log.outcome === 'breached'
                              ? 'text-rose-400'
                              : log.outcome === 'blocked' || log.outcome === 'restored'
                                ? 'text-emerald-400'
                                : 'text-amber-300'
                          }
                        >
                          {log.outcome === 'breached'
                            ? 'Brèche'
                            : log.outcome === 'blocked'
                              ? 'Bloqué'
                              : log.outcome === 'restored'
                                ? 'Restauré'
                                : 'Signal'}
                        </span>
                      </div>
                      <div className="text-slate-400 mt-1">{log.detail}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-2.5 sm:p-3 shrink-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-[200px]">
            <span className="font-mono text-xs font-bold tabular-nums text-amber-300 whitespace-nowrap">
              Énergie {Math.floor(me.energy)} / {me.maxEnergy}
            </span>
            <div className="flex-1 h-2.5 bg-slate-800 rounded-full overflow-hidden max-w-xs">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${(me.energy / me.maxEnergy) * 100}%` }}
              />
            </div>
            {me.side === 'DEFENSE' && (
              <span className="font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
                Modules {me.modulesUsed}/{me.maxModulesAllowed}
              </span>
            )}
          </div>

          {room.phase === 'PREP' ? (
            <button
              type="button"
              disabled={me.ready}
              onClick={onReadyAssault}
              className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                me.ready
                  ? 'bg-slate-800 text-emerald-400'
                  : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              {me.ready ? 'Prêt (attente adversaire)' : 'Prêt pour l’assaut'}
            </button>
          ) : me.side === 'ATTACK' ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-400 hidden sm:inline">
                Point d’entrée :
              </span>
              {mapDef.entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => handleSelectEntry(entry.id)}
                  className={`min-h-[36px] min-w-[36px] px-2.5 rounded-lg font-mono text-xs font-bold transition-colors ${
                    selectedEntryId === entry.id
                      ? 'bg-rose-500 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {entry.id}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs text-slate-400">
              Touchez un nœud libre sur la carte pour déployer
            </span>
          )}
        </div>

        <div className="flex items-stretch gap-2 overflow-x-auto pb-0.5">
          <div className="grid grid-cols-4 gap-2 flex-1 min-w-[290px]">
            {me.hand.map((cardId) => {
              const card = getCardById(cardId);
              if (!card) return null;
              return (
                <CyberCardTile
                  key={cardId}
                  card={card}
                  compact
                  selected={selectedCardId === cardId}
                  affordable={me.energy >= card.cost}
                  onClick={() => setSelectedCardId(cardId)}
                />
              );
            })}
          </div>

          {nextCard && (
            <div className="hidden sm:flex flex-col justify-center items-center px-3 rounded-xl bg-slate-950 border border-slate-800 w-24 shrink-0 text-center">
              <span className="text-[10px] text-slate-500">Suivante</span>
              <span className="text-xs font-semibold text-slate-300 mt-1 truncate w-full">
                {nextCard.shortName}
              </span>
              <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                {nextCard.cost}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
