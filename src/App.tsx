/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Castle, Layers, Megaphone, Swords, Terminal, Trophy } from 'lucide-react';
import { ArsenalView } from './components/ArsenalView.tsx';
import { BaseBuilderView } from './components/BaseBuilderView.tsx';
import { BattleHud } from './components/BattleHud.tsx';
import { CampaignMissionArena } from './components/CampaignMissionArena.tsx';
import { LeaderboardView } from './components/LeaderboardView.tsx';
import { LobbyView } from './components/LobbyView.tsx';
import { MissionsHubView } from './components/MissionsHubView.tsx';
import { OnboardingGuideView } from './components/OnboardingGuideView.tsx';
import { RaidArenaView } from './components/RaidArenaView.tsx';
import { SoloTutorialView } from './components/SoloTutorialView.tsx';
import { DEFAULT_ADMIN_CONFIG } from './shared/catalog.ts';
import type {
  AdminConfig,
  CampaignMission,
  GameMode,
  MapId,
  MatchRoomState,
  MatrixTheme,
  PlayerProfile,
} from './shared/types.ts';

type AppTab = 'base' | 'missions' | 'combat' | 'arsenal' | 'ranking';
type CombatSubMode = 'lobby' | 'raids' | 'waves';

export default function App() {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  // Session token stays strictly in React memory (never persisted to localStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);

  const [pseudoInput, setPseudoInput] = useState(() => {
    try {
      return window.localStorage.getItem('cb_last_pseudo') ?? '';
    } catch {
      return '';
    }
  });
  const [pinInput, setPinInput] = useState('');
  const [classCodeInput, setClassCodeInput] = useState(() => {
    try {
      return window.localStorage.getItem('cb_last_class') ?? '';
    } catch {
      return '';
    }
  });
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [completingOnboarding, setCompletingOnboarding] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  const [tab, setTab] = useState<AppTab>('missions');
  const [activeMission, setActiveMission] = useState<CampaignMission | null>(null);
  const [combatSubMode, setCombatSubMode] = useState<CombatSubMode>('lobby');
  const [activeRoom, setActiveRoom] = useState<MatchRoomState | null>(null);
  const [wsError, setWsError] = useState<string | null>(null);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  const [adminConfig, setAdminConfig] = useState<AdminConfig>(DEFAULT_ADMIN_CONFIG);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const activeRoomCodeRef = useRef<string | null>(null);

  const readStoredHarvestTs = (pseudo: string): number => {
    try {
      const raw = window.localStorage.getItem('cb_harvest_ts');
      if (!raw) return 0;
      const map = JSON.parse(raw) as Record<string, number>;
      const val = map[pseudo.trim().toLowerCase()];
      return typeof val === 'number' && Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  };

  const saveStoredHarvestTs = useCallback((p: PlayerProfile) => {
    try {
      const raw = window.localStorage.getItem('cb_harvest_ts');
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      const key = p.pseudo.trim().toLowerCase();
      if (p.baseLayout.lastHarvestAt > (map[key] ?? 0)) {
        map[key] = p.baseLayout.lastHarvestAt;
        window.localStorage.setItem('cb_harvest_ts', JSON.stringify(map));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const syncServerClock = useCallback((serverTime?: number) => {
    if (typeof serverTime === 'number' && Number.isFinite(serverTime)) {
      setClockOffsetMs(serverTime - Date.now());
    }
  }, []);

  const refreshProfile = useCallback(
    async (playerId: string) => {
      try {
        const res = await fetch(`/api/profile/${encodeURIComponent(playerId)}`);
        if (res.ok) {
          const data = (await res.json()) as {
            profile: PlayerProfile;
            adminConfig?: AdminConfig;
            serverTime?: number;
          };
          syncServerClock(data.serverTime);
          if (data.adminConfig) setAdminConfig(data.adminConfig);
          saveStoredHarvestTs(data.profile);
          setProfile(data.profile);
        }
      } catch {
        // ignore transient error
      }
    },
    [saveStoredHarvestTs, syncServerClock],
  );

  useEffect(() => {
    fetch('/api/rooms')
      .then((r) => r.json())
      .then((data: { adminConfig?: AdminConfig }) => {
        if (data.adminConfig) setAdminConfig(data.adminConfig);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!navNotice) return;
    const t = window.setTimeout(() => setNavNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [navNotice]);

  useEffect(() => {
    if (profile?.id && tab === 'base') {
      void refreshProfile(profile.id);
    }
  }, [profile?.id, tab, refreshProfile]);

  useEffect(() => {
    if (!profile) return;

    let closedIntentionally = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        setWsError(null);
        if (activeRoomCodeRef.current) {
          socket.send(
            JSON.stringify({
              type: 'room:join',
              playerId: profile.id,
              roomCode: activeRoomCodeRef.current,
            }),
          );
        }
      };

      socket.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            type: string;
            state?: MatchRoomState;
            message?: string;
          };
          if (msg.type === 'room:state' && msg.state) {
            activeRoomCodeRef.current = msg.state.roomCode;
            setActiveRoom(msg.state);
            setWsError(null);
            if (msg.state.phase === 'MATCH_END') {
              void refreshProfile(profile.id);
            }
          } else if (msg.type === 'room:error' && msg.message) {
            setWsError(msg.message);
          }
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = () => {
        if (!closedIntentionally) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      closedIntentionally = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [profile?.id, refreshProfile]);

  const sendWs = (payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setWsError('Connexion temps réel en cours de rétablissement...');
      return;
    }
    ws.send(JSON.stringify(payload));
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPseudo = pseudoInput.trim();
    const cleanPin = pinInput.trim();

    if (cleanPseudo.length < 2) {
      setLoginError('Entrez un pseudo d’au moins 2 caractères.');
      return;
    }
    if (cleanPin.length < 4) {
      setLoginError('Entrez un code PIN d’au moins 4 caractères (pour protéger votre profil).');
      return;
    }

    setLoginError(null);
    setLoggingIn(true);
    try {
      const knownLastHarvestAt = readStoredHarvestTs(cleanPseudo);
      const res = await fetch('/api/profile/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pseudo: cleanPseudo,
          pin: cleanPin,
          classCode: classCodeInput.trim() || undefined,
          knownLastHarvestAt,
        }),
      });
      const data = (await res.json()) as {
        profile?: PlayerProfile;
        sessionToken?: string;
        isNewProfile?: boolean;
        adminConfig?: AdminConfig;
        serverTime?: number;
        error?: string;
      };
      if (!res.ok || !data.profile || !data.sessionToken) {
        setLoginError(data.error ?? 'Connexion impossible.');
        return;
      }
      syncServerClock(data.serverTime);
      if (data.adminConfig) setAdminConfig(data.adminConfig);
      saveStoredHarvestTs(data.profile);
      try {
        window.localStorage.setItem('cb_last_pseudo', data.profile.pseudo);
        if (data.profile.classCode) {
          window.localStorage.setItem('cb_last_class', data.profile.classCode);
        }
      } catch {
        // ignore storage restrictions
      }
      setOnboardingError(null);
      setSessionToken(data.sessionToken);
      setProfile(
        data.isNewProfile
          ? { ...data.profile, onboardingCompleted: false }
          : data.profile,
      );
      setPinInput('');
    } catch {
      setLoginError('Serveur inaccessible.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleCompleteOnboarding = async () => {
    if (!profile) return;
    setOnboardingError(null);
    setCompletingOnboarding(true);
    try {
      const res = await fetch(
        `/api/profile/${encodeURIComponent(profile.id)}/onboarding-complete`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
          },
        },
      );
      const data = (await res.json()) as { profile?: PlayerProfile; error?: string };
      if (!res.ok || !data.profile) {
        setOnboardingError(data.error ?? 'Impossible de finaliser le didacticiel.');
        return;
      }
      setProfile(data.profile);
      setActiveMission(null);
      setCombatSubMode('lobby');
      setTab('base');
    } catch {
      setOnboardingError('Serveur inaccessible. Réessayez dans un instant.');
    } finally {
      setCompletingOnboarding(false);
    }
  };

  const handleUnlockCard = async (cardId: string) => {
    if (!profile) return;
    const res = await fetch(`/api/profile/${encodeURIComponent(profile.id)}/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: JSON.stringify({ cardId }),
    });
    const data = (await res.json()) as { profile?: PlayerProfile; error?: string };
    if (!res.ok || !data.profile) {
      throw new Error(data.error ?? 'Déblocage refusé.');
    }
    setProfile(data.profile);
  };

  const handleTutorialWaveComplete = async (waveNumber: number, credits: number) => {
    if (!profile) return;
    const res = await fetch('/api/tutorial/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: JSON.stringify({
        playerId: profile.id,
        waveNumber,
        credits,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { profile: PlayerProfile };
      setProfile(data.profile);
    }
  };

  const handleLeaveRoom = () => {
    activeRoomCodeRef.current = null;
    setActiveRoom(null);
    wsRef.current?.close();
    if (profile) {
      void refreshProfile(profile.id);
    }
  };

  if (!profile) {
    return (
      <div className="min-h-dvh bg-[#070D14] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-slate-100">
              CyberBastion
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Laboratoire cyber pédagogique : enquête CLI Red/Blue, défense de bastion, raids, survie et référentiel MITRE ATT&CK / D3FEND.
            </p>
          </div>

          {loginError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200"
            >
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} noValidate className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">
                Pseudo joueur *
              </span>
              <input
                type="text"
                value={pseudoInput}
                onChange={(e) => setPseudoInput(e.target.value)}
                placeholder="Ex: Nova_Sec"
                maxLength={22}
                autoComplete="username"
                className="w-full min-h-[48px] px-4 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  Code PIN personnel * (4+ car.)
                </span>
                <input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="••••"
                  maxLength={32}
                  autoComplete="current-password"
                  className="w-full min-h-[48px] px-4 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  Code classe (optionnel)
                </span>
                <input
                  type="text"
                  value={classCodeInput}
                  onChange={(e) => setClassCodeInput(e.target.value.toUpperCase())}
                  placeholder="Ex: 3B-INFO"
                  maxLength={20}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </label>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Première connexion : votre code PIN protège le profil et une visite guidée interactive vous présente le jeu avant d’ouvrir Ma Base. Connexions suivantes : saisissez simplement le même code PIN.
            </p>

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors disabled:opacity-60"
            >
              {loggingIn ? 'Vérification...' : 'Entrer dans le bastion'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>Campagne · Base · Raids · 1v1 & 2v2 · Survie</span>
            <span>24 fiches MITRE ATT&CK & D3FEND</span>
          </div>
        </div>
      </div>
    );
  }

  if (profile.onboardingCompleted === false) {
    return (
      <OnboardingGuideView
        profile={profile}
        busy={completingOnboarding}
        error={onboardingError}
        onComplete={handleCompleteOnboarding}
      />
    );
  }

  const inActiveBattle =
    (activeRoom && activeRoom.phase !== 'LOBBY') ||
    (tab === 'combat' && combatSubMode === 'waves') ||
    (tab === 'missions' && Boolean(activeMission));

  const trySwitchTab = (nextTab: AppTab) => {
    if (inActiveBattle) {
      setNavNotice(
        'Opération en cours — cliquez d’abord sur « Abandonner » ou « Quitter » pour changer d’onglet.',
      );
      return;
    }
    setNavNotice(null);
    setTab(nextTab);
    if (nextTab === 'missions') setActiveMission(null);
    setCombatSubMode('lobby');
  };

  return (
    <div className="min-h-dvh bg-[#070D14] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 bg-slate-950/90 backdrop-blur-md border-b border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-6 shrink-0">
        <button
          type="button"
          onClick={() => trySwitchTab('missions')}
          className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          CyberBastion
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: 'missions', label: 'Missions' },
              { id: 'base', label: 'Ma Base' },
              { id: 'combat', label: 'Combats' },
              { id: 'arsenal', label: 'Arsenal' },
              { id: 'ranking', label: 'Classement' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => trySwitchTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                inActiveBattle && tab !== item.id
                  ? 'text-slate-500 cursor-not-allowed'
                  : tab === item.id
                    ? 'text-emerald-400'
                    : 'text-slate-300 hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <button
          type="button"
          title="Déconnexion"
          onClick={() => {
            if (inActiveBattle) {
              setNavNotice(
                'Terminez ou quittez l’opération en cours avant de vous déconnecter.',
              );
              return;
            }
            setSessionToken(null);
            setActiveRoom(null);
            setActiveMission(null);
            setProfile(null);
          }}
          className="px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0 tabular-nums"
        >
          {profile.pseudo}
          {profile.classCode ? ` [${profile.classCode}]` : ''} · {profile.credits} cr
        </button>
      </header>

      {/* Active Battle Navigation Notice (replaces silent dead buttons) */}
      {navNotice && (
        <div
          role="status"
          className="bg-amber-950/80 border-b border-amber-500/40 px-4 py-2 text-center text-xs text-amber-200"
        >
          {navNotice}
        </div>
      )}

      {/* Teacher Global Announcement */}
      {!inActiveBattle && adminConfig.announcement && (
        <div className="bg-slate-900/90 border-b border-slate-800 px-4 py-1.5 text-center text-xs text-sky-300 flex items-center justify-center gap-2">
          <Megaphone className="w-3.5 h-3.5 shrink-0" />
          <span>{adminConfig.announcement}</span>
        </div>
      )}

      <main className="flex-1 min-h-0">
        {activeRoom && activeRoom.phase !== 'LOBBY' ? (
          <BattleHud
            room={activeRoom}
            playerId={profile.id}
            onReadyAssault={() => sendWs({ type: 'room:ready_assault' })}
            onPlayDefense={(cardId, slotId) =>
              sendWs({ type: 'game:play_defense', cardId, slotId })
            }
            onPlayAttack={(cardId, entryId) =>
              sendWs({ type: 'game:play_attack', cardId, entryId })
            }
            onSendCliCommand={(command) =>
              sendWs({ type: 'game:cli_command', command })
            }
            onLeaveMatch={handleLeaveRoom}
          />
        ) : tab === 'missions' ? (
          activeMission ? (
            <CampaignMissionArena
              profile={profile}
              sessionToken={sessionToken}
              mission={activeMission}
              onProfileUpdated={(updated) => {
                saveStoredHarvestTs(updated);
                setProfile(updated);
              }}
              onExit={() => setActiveMission(null)}
            />
          ) : (
            <MissionsHubView
              profile={profile}
              sessionToken={sessionToken}
              adminConfig={adminConfig}
              onProfileUpdated={(updated) => {
                saveStoredHarvestTs(updated);
                setProfile(updated);
              }}
              onLaunchMission={(m) => setActiveMission(m)}
            />
          )
        ) : tab === 'base' ? (
          <BaseBuilderView
            profile={profile}
            sessionToken={sessionToken}
            harvestCooldownMinutes={adminConfig.harvestCooldownMinutes}
            clockOffsetMs={clockOffsetMs}
            onServerTimeSync={syncServerClock}
            onProfileUpdated={(updated) => {
              saveStoredHarvestTs(updated);
              setProfile(updated);
            }}
          />
        ) : tab === 'arsenal' ? (
          <ArsenalView profile={profile} onUnlockCard={handleUnlockCard} />
        ) : tab === 'ranking' ? (
          <LeaderboardView
            defaultClassCode={profile.classCode}
            onConfigUpdated={setAdminConfig}
          />
        ) : combatSubMode === 'waves' ? (
          <SoloTutorialView
            profile={profile}
            onWaveCompleted={handleTutorialWaveComplete}
            onExit={() => setCombatSubMode('lobby')}
          />
        ) : combatSubMode === 'raids' ? (
          <RaidArenaView
            profile={profile}
            sessionToken={sessionToken}
            onProfileUpdated={setProfile}
            onBack={() => setCombatSubMode('lobby')}
          />
        ) : (
          <LobbyView
            profile={profile}
            activeRoom={activeRoom}
            wsError={wsError}
            adminConfig={adminConfig}
            onCreateRoom={(mode: GameMode, mapId: MapId, matrixTheme: MatrixTheme) =>
              sendWs({
                type: 'room:create',
                playerId: profile.id,
                mode,
                mapId,
                matrixTheme,
              })
            }
            onJoinRoom={(roomCode: string) =>
              sendWs({
                type: 'room:join',
                playerId: profile.id,
                roomCode,
              })
            }
            onSwitchSide={() => sendWs({ type: 'room:switch_side' })}
            onConfigRoom={(mapId: MapId, matrixTheme: MatrixTheme) =>
              sendWs({ type: 'room:config', mapId, matrixTheme })
            }
            onStartMatch={() => sendWs({ type: 'room:start' })}
            onLeaveRoom={handleLeaveRoom}
            onOpenTutorial={() => setCombatSubMode('waves')}
            onOpenRaids={() => setCombatSubMode('raids')}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Navigation */}
      {!inActiveBattle && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 grid grid-cols-5 items-center h-14 pb-safe">
          <button
            type="button"
            onClick={() => trySwitchTab('missions')}
            className={`flex flex-col items-center justify-center h-full text-[10px] font-medium ${
              tab === 'missions' ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span className="mt-0.5">Missions</span>
          </button>
          <button
            type="button"
            onClick={() => trySwitchTab('base')}
            className={`flex flex-col items-center justify-center h-full text-[10px] font-medium ${
              tab === 'base' ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            <Castle className="w-4 h-4" />
            <span className="mt-0.5">Base</span>
          </button>
          <button
            type="button"
            onClick={() => trySwitchTab('combat')}
            className={`flex flex-col items-center justify-center h-full text-[10px] font-medium ${
              tab === 'combat' ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            <Swords className="w-4 h-4" />
            <span className="mt-0.5">Combats</span>
          </button>
          <button
            type="button"
            onClick={() => trySwitchTab('arsenal')}
            className={`flex flex-col items-center justify-center h-full text-[10px] font-medium ${
              tab === 'arsenal' ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span className="mt-0.5">Arsenal</span>
          </button>
          <button
            type="button"
            onClick={() => trySwitchTab('ranking')}
            className={`flex flex-col items-center justify-center h-full text-[10px] font-medium ${
              tab === 'ranking' ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span className="mt-0.5">Rang</span>
          </button>
        </nav>
      )}
    </div>
  );
}
