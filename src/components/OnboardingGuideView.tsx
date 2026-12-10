import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Castle,
  CheckCircle2,
  Coins,
  Layers,
  RotateCcw,
  Send,
  Shield,
  Swords,
  Terminal,
  Trophy,
} from 'lucide-react';
import { evaluateBaseAudit, executeBaseConfigCli } from '../shared/baseAudit.ts';
import { MAP_DEFINITIONS } from '../shared/catalog.ts';
import type { CliLogEntry, PlayerBaseLayout, PlayerProfile } from '../shared/types.ts';

interface OnboardingGuideViewProps {
  profile: PlayerProfile;
  busy?: boolean;
  error?: string | null;
  onComplete: () => Promise<void> | void;
}

type StepIndex = 0 | 1 | 2 | 3;
type DemoSectorId = 'A' | 'B' | 'C' | 'CORE';
type ActivityModeId = 'base' | 'missions' | 'combats' | 'arsenal' | 'ranking';

const STEP_LABELS: Array<{ idx: StepIndex; shortTitle: string; title: string }> = [
  { idx: 0, shortTitle: '01. Concept & Réseau', title: '01. En quoi consiste CyberBastion' },
  { idx: 1, shortTitle: '02. Terminal & DIC', title: '02. Configurer sans bloquer le réseau' },
  { idx: 2, shortTitle: '03. Modes jouables', title: '03. Ce que vous pouvez faire' },
  { idx: 3, shortTitle: '04. Plan de départ', title: '04. Vos 3 premiers pas dans Ma Base' },
];

const SECTOR_CARDS: Record<
  DemoSectorId,
  {
    name: string;
    ipRange: string;
    role: string;
    ports: string;
    risk: string;
    recommendedModule: string;
    recommendedCmd: string;
  }
> = {
  A: {
    name: 'Secteur A · Zone Web (DMZ)',
    ipRange: '10.10.1.0/24',
    role: 'Accueille le portail web public et les connexions entrantes.',
    ports: 'TCP 80, 443 (légitimes) · 3306, 445 (à fermer)',
    risk: 'Exposé en premier aux scans nmap, injections SQL et scans de ports.',
    recommendedModule: 'Pare-feu Périmètre sur s1',
    recommendedCmd: 'fw deny 3306,445 on s1',
  },
  B: {
    name: 'Secteur B · Postes & Identité',
    ipRange: '10.10.2.0/24',
    role: 'Regroupe les postes utilisateurs et les accès d’administration SSH.',
    ports: 'TCP 22 (SSH) · Scripts locaux',
    risk: 'Ciblé par le hameçonnage, les scripts PowerShell et la force brute.',
    recommendedModule: 'EDR Comportemental sur s2',
    recommendedCmd: 'edr mode strict on s2',
  },
  C: {
    name: 'Secteur C · Données & SQL',
    ipRange: '10.10.3.0/24',
    role: 'Stocke les bases de données métier interrogées par le serveur web.',
    ports: 'TCP 3306 (interne depuis A uniquement)',
    risk: 'Cible privilégiée des pivots latéraux et du chiffrement par rançongiciel.',
    recommendedModule: 'Segmentation VLAN sur s9',
    recommendedCmd: 'vlan isolate C,CORE on s9',
  },
  CORE: {
    name: 'CORE · Noyau Critique',
    ipRange: '10.10.99.0/24',
    role: 'Cœur d’infrastructure et serveur de supervision légitime (10.10.0.5).',
    ports: 'Supervision 10.10.0.5 · Contrôle central',
    risk: 'Si le Noyau est capturé pendant un assaut ou un raid, la défense échoue.',
    recommendedModule: 'Collecteur SOC sur s7 + VLAN sur s9',
    recommendedCmd: 'soc watch all on s7',
  },
};

const PLAYABLE_MODES: Array<{
  id: ActivityModeId;
  title: string;
  tagline: string;
  objective: string;
  actions: string[];
  rewards: string;
  tip: string;
}> = [
  {
    id: 'base',
    title: 'Ma Base Persistante',
    tagline: 'Votre architecture réseau à bâtir, configurer et défendre.',
    objective:
      'Installer des modules sur les switchs, régler leurs règles au terminal et tenir un assaut de 75 secondes sans casser la disponibilité.',
    actions: [
      'Placer et améliorer vos équipements de défense sur 10 emplacements réseau.',
      'Taper des commandes réelles (fw, vlan, edr, soc) pour fermer les ports risqués.',
      'Récolter vos crédits et correctifs toutes les 5 heures selon votre score de Disponibilité.',
    ],
    rewards: 'Crédits et Correctifs toutes les 5 h + entraînement Blue Team complet',
    tip: 'Une règle trop stricte (bloquer le port 80 ou la supervision) réduit votre récolte de 5 heures.',
  },
  {
    id: 'missions',
    title: 'Campagne Missions CLI',
    tagline: '6 chapitres d’enquête en ligne de commande, Red Team puis Blue Team.',
    objective:
      'Lire les journaux système (auth.log, ps, ss, nmap), identifier la vraie IP ou le vrai PID malveillant, puis exécuter la commande exacte.',
    actions: [
      'Explorer la surface réseau en Red Team dans un cadre strictement simulé.',
      'Neutraliser une intrusion en Blue Team sans couper les services légitimes.',
      'Répondre au quiz de transfert et consulter le débriefing factuel.',
    ],
    rewards: 'Jusqu’à 3 étoiles par chapitre, Crédits, Correctifs et XP de niveau',
    tip: 'Les indices s’ouvrent progressivement avec le temps ; agir sans erreur rapporte le meilleur score.',
  },
  {
    id: 'combats',
    title: 'Combats : Raids, Survie et 1v1 / 2v2',
    tagline: 'Affrontez des bastions préparés ou d’autres joueurs en temps réel.',
    objective:
      'Tester votre réactivité tactique en défense comme en attaque sur la carte isométrique.',
    actions: [
      'Raids : infiltrer la base d’un autre joueur ou d’une forteresse système avec vos vecteurs d’attaque.',
      'Survie : repousser des vagues progressives avec vos cartes débloquées.',
      'Duels 1v1 et 2v2 : deux manches à rôles inversés entre attaque et défense.',
    ],
    rewards: 'Points ELO, progression de Ligue, trophées et butin de raid',
    tip: 'En Raid comme en Test de défense, le bilan final détaille l’effet de chaque règle réseau.',
  },
  {
    id: 'arsenal',
    title: 'Arsenal et Matrice MITRE',
    tagline: '24 modules offensifs et défensifs reliés au standard du métier.',
    objective:
      'Débloquer progressivement des outils spécialisés (WAF, IDS, MFA, PAM, Honeypot, SQLi, Ransomware) et comprendre leurs contre-mesures.',
    actions: [
      'Consulter chaque carte pour voir sa technique MITRE ATT&CK ou D3FEND associée.',
      'Débloquer de nouveaux équipements dès que vous atteignez le niveau et les crédits requis.',
    ],
    rewards: 'Nouvelles capacités pour Ma Base, les Raids et les Duels',
    tip: 'Vous démarrez avec 4 modules essentiels de niveau 1 : apprenez d’abord à bien les configurer.',
  },
  {
    id: 'ranking',
    title: 'Classement et Quêtes quotidiennes',
    tagline: 'Suivi de progression individuel ou par code classe.',
    objective:
      'Gravir les ligues (Bronze à Élite), valider des quêtes du jour et signaler d’éventuelles anomalies.',
    actions: [
      'Filtrer le classement général ou celui de votre code classe.',
      'Réclamer les récompenses des quêtes accomplies en missions, combats ou CLI.',
    ],
    rewards: 'Crédits bonus, Correctifs et prestige de classe',
    tip: 'Les quêtes se renouvellent chaque jour et récompensent la régularité.',
  },
];

function createSandboxLayout(): PlayerBaseLayout {
  return {
    coreLevel: 1,
    mapId: 'lycee',
    matrixTheme: 'green',
    patches: 20,
    lastHarvestAt: Date.now(),
    buildings: [
      { slotId: 's1', cardId: 'def_firewall', level: 1 },
      { slotId: 's9', cardId: 'def_vlan', level: 1 },
      { slotId: 's2', cardId: 'def_edr', level: 1 },
      { slotId: 's7', cardId: 'def_telemetry_hub', level: 1 },
    ],
  };
}

export const OnboardingGuideView: React.FC<OnboardingGuideViewProps> = ({
  profile,
  busy = false,
  error = null,
  onComplete,
}) => {
  const [step, setStep] = useState<StepIndex>(0);
  const [selectedSector, setSelectedSector] = useState<DemoSectorId>('A');
  const [selectedActivity, setSelectedActivity] = useState<ActivityModeId>('base');

  // Step 2 isolated sandbox state (does not touch real profile)
  const [sandboxLayout, setSandboxLayout] = useState<PlayerBaseLayout>(createSandboxLayout);
  const [sandboxInput, setSandboxInput] = useState('');
  const [triedSafeRule, setTriedSafeRule] = useState(false);
  const [sandboxLogs, setSandboxLogs] = useState<CliLogEntry[]>(() => [
    {
      id: 'onb_init',
      timestamp: Date.now(),
      kind: 'coach',
      text: 'Bac à sable prêt sur 4 switchs (s1 Pare-feu, s2 EDR, s7 Collecteur SOC, s9 VLAN). Cliquez un essai ou tapez une commande.',
    },
  ]);

  const sandboxAudit = useMemo(() => evaluateBaseAudit(sandboxLayout), [sandboxLayout]);
  const lyceeMap = MAP_DEFINITIONS.lycee;

  const runSandboxCli = (rawCommand: string) => {
    const clean = rawCommand.trim();
    if (!clean) return;
    if (clean.toLowerCase() === 'reset') {
      setSandboxLayout(createSandboxLayout());
      setSandboxLogs([
        {
          id: `onb_reset_${Date.now()}`,
          timestamp: Date.now(),
          kind: 'coach',
          text: 'Bac à sable réinitialisé aux valeurs par défaut.',
        },
      ]);
      setSandboxInput('');
      return;
    }

    const result = executeBaseConfigCli({
      baseLayout: sandboxLayout,
      rawCommand: clean,
    });
    if (result.updatedBuildings) {
      setSandboxLayout((prev) => ({
        ...prev,
        buildings: result.updatedBuildings!,
      }));
      if (result.configChanged) {
        setTriedSafeRule(true);
      }
    }
    setSandboxLogs((prev) => [...prev, ...result.entries].slice(-14));
    setSandboxInput('');
  };

  const activeMode =
    PLAYABLE_MODES.find((m) => m.id === selectedActivity) ?? PLAYABLE_MODES[0];
  const activeSectorInfo = SECTOR_CARDS[selectedSector];

  return (
    <div className="min-h-dvh bg-[#070D14] text-slate-100 flex flex-col">
      {/* Clean Header Strip */}
      <header className="border-b border-slate-800 bg-slate-950/90 px-4 sm:px-8 h-16 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap">
            CyberBastion
          </span>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-400 truncate hidden sm:inline">
            Visite guidée de bienvenue pour {profile.pseudo}
          </span>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void onComplete()}
          className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          {busy ? 'Ouverture...' : 'Passer le didacticiel'}
        </button>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 flex flex-col gap-6">
        {/* Progress Navigation Bar */}
        <nav aria-label="Étapes de la visite guidée" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {STEP_LABELS.map((item) => {
            const isCurrent = step === item.idx;
            const isDone = step > item.idx;
            return (
              <button
                key={item.idx}
                type="button"
                onClick={() => setStep(item.idx)}
                className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 ${
                  isCurrent
                    ? 'bg-slate-900 border-emerald-500 text-slate-100'
                    : isDone
                      ? 'bg-slate-900/70 border-slate-700 text-emerald-300 hover:border-slate-500'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <span className="text-xs font-semibold truncate">{item.shortTitle}</span>
                {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
              </button>
            );
          })}
        </nav>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Two-Zone Interactive Educational Stage */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* LEFT DECK: Context, Objectives & Explanations */}
          <section className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-6">
            {step === 0 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-emerald-400">
                    Première connexion · Guide de démarrage
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 leading-tight">
                    Apprendre la cybersécurité en défendant un vrai réseau
                  </h1>
                  <p className="text-sm text-slate-300 leading-relaxed max-w-prose">
                    CyberBastion vous place aux commandes d’un centre opérationnel. Vous construisez l’architecture réseau d’un établissement, configurez vos équipements en ligne de commande et menez des enquêtes face aux attaques.
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-800 space-y-3">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Vos 3 objectifs principaux
                  </h2>
                  <ul className="space-y-2.5 text-sm text-slate-300 leading-relaxed">
                    <li>
                      <span className="font-semibold text-slate-100">1. Protéger les 4 secteurs :</span>{' '}
                      empêcher les attaquants d’atteindre le Noyau tout en maintenant les services légitimes ouverts.
                    </li>
                    <li>
                      <span className="font-semibold text-slate-100">2. Agir avec précision au terminal :</span>{' '}
                      lire les journaux avant de taper une commande plutôt que bloquer à l’aveugle.
                    </li>
                    <li>
                      <span className="font-semibold text-slate-100">3. Débloquer l’Arsenal :</span>{' '}
                      gagner crédits et correctifs en missions et récoltes pour maîtriser les 24 fiches MITRE.
                    </li>
                  </ul>
                </div>

                <p className="text-xs text-slate-400 pt-2">
                  Cliquez sur un secteur dans le schéma ci-contre pour observer son rôle réseau et ses points faibles.
                </p>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-emerald-400">
                    Logique métier et triade DIC
                  </p>
                  <h1 className="text-2xl font-bold text-slate-100 leading-tight">
                    Configurer chaque switch sans couper les utilisateurs
                  </h1>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Poser un pare-feu ou un VLAN ne suffit pas : vous devez le paramétrer. Fermer des ports inutiles (comme SQL 3306 en façade ou SMB 445) augmente votre Sécurité.
                  </p>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    En revanche, bloquer le trafic web (port 80 ou 443) ou couper la supervision fait chuter la <span className="text-amber-300 font-semibold">Disponibilité DIC</span>, ralentit vos défenses et réduit votre récolte de ressources toutes les 5 heures.
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-800 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-200">
                    Expériences rapides à tester à droite :
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => runSandboxCli('fw deny 3306,445 on s1')}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 hover:border-emerald-500/60 text-left transition-colors"
                    >
                      <div className="font-mono text-xs text-emerald-300">
                        fw deny 3306,445 on s1
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Fermer les ports à risque : la Sécurité monte sans perte de Disponibilité.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => runSandboxCli('fw deny 80 on s1')}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 hover:border-amber-500/60 text-left transition-colors"
                    >
                      <div className="font-mono text-xs text-amber-300">fw deny 80 on s1</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Erreur classique : bloque le portail web et fait chuter la récolte 5h.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => runSandboxCli('fw allow 80 on s1')}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 hover:border-sky-500/60 text-left transition-colors"
                    >
                      <div className="font-mono text-xs text-sky-300">fw allow 80 on s1</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Rétablir le trafic web pour remonter immédiatement à 100 % de Disponibilité.
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-emerald-400">
                    Panorama complet du jeu
                  </p>
                  <h1 className="text-2xl font-bold text-slate-100 leading-tight">
                    Cinq espaces complémentaires pour progresser
                  </h1>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Sélectionnez un mode ci-dessous pour voir son fonctionnement et ce que vous y gagnez.
                  </p>
                </div>

                <div className="space-y-2 pt-2">
                  {PLAYABLE_MODES.map((m) => {
                    const active = m.id === selectedActivity;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedActivity(m.id)}
                        className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-3 ${
                          active
                            ? 'bg-slate-950 border-emerald-500 text-slate-100'
                            : 'bg-slate-950/50 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{m.title}</div>
                          <div className="text-xs text-slate-400 truncate">{m.tagline}</div>
                        </div>
                        <ArrowRight
                          className={`w-4 h-4 shrink-0 ${
                            active ? 'text-emerald-400' : 'text-slate-600'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-emerald-400">
                    Prêt pour le déploiement
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 leading-tight">
                    Commencez dès maintenant dans Ma Base
                  </h1>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Votre profil démarre avec les ressources et équipements de base suivants. Votre première étape consiste à bâtir la défense de votre infrastructure sur la carte du lycée.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2.5 pt-2 tabular-nums">
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-xs text-slate-400">Crédits</div>
                    <div className="text-lg font-mono font-bold text-amber-300 mt-0.5">
                      {profile.credits}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-xs text-slate-400">Correctifs</div>
                    <div className="text-lg font-mono font-bold text-sky-300 mt-0.5">
                      {profile.baseLayout.patches}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-xs text-slate-400">Arsenal actif</div>
                    <div className="text-lg font-mono font-bold text-emerald-300 mt-0.5">
                      4 déf.
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Une fois vos défenses installées et configurées, lancez un test de 75 secondes pour vérifier votre couverture, puis partez en Mission CLI pour gagner davantage de crédits.
                </p>
              </div>
            )}

            {/* Step Footer Navigation */}
            <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={step === 0 || busy}
                onClick={() => setStep((s) => Math.max(0, s - 1) as StepIndex)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-35 flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Précédent
              </button>

              {step < 3 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(3, s + 1) as StepIndex)}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  Étape suivante
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onComplete()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
                >
                  <Castle className="w-4 h-4" />
                  {busy ? 'Ouverture...' : 'Ouvrir Ma Base'}
                </button>
              )}
            </div>
          </section>

          {/* RIGHT STAGE: Interactive Visual / Sandbox */}
          <section className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-5">
            {step === 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      Architecture type d’un bastion ({lyceeMap.name})
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Sélectionnez un secteur sur la topologie pour afficher ses enjeux.
                    </p>
                  </div>
                  <div className="text-xs font-mono text-slate-400 tabular-nums">
                    4 secteurs · 3 flux critiques
                  </div>
                </div>

                {/* Interactive SVG + Grid Topology Stage */}
                <div className="rounded-xl bg-[#050A12] border border-slate-800 p-4 sm:p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(['A', 'B', 'C', 'CORE'] as const).map((secId) => {
                      const info = SECTOR_CARDS[secId];
                      const active = selectedSector === secId;
                      return (
                        <button
                          key={secId}
                          type="button"
                          onClick={() => setSelectedSector(secId)}
                          className={`p-4 rounded-xl border text-left transition-colors ${
                            active
                              ? 'bg-slate-900 border-emerald-500'
                              : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-100">
                              {info.name}
                            </span>
                            <span
                              className={`text-xs font-mono tabular-nums ${
                                secId === 'CORE' ? 'text-amber-300' : 'text-sky-300'
                              }`}
                            >
                              {info.ipRange}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                            {info.role}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* Flow Continuity Strip */}
                  <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span>Flux légitimes permanents :</span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      Web 80/443 → Secteur A → SQL 3306 (Secteur C) · Supervision 10.10.0.5 → CORE
                    </span>
                  </div>
                </div>

                {/* Inspected Sector Details */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-emerald-300">
                      {activeSectorInfo.name}
                    </h3>
                    <span className="text-xs font-mono text-slate-400">
                      {activeSectorInfo.ports}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    <span className="text-slate-100 font-medium">Risque principal :</span>{' '}
                    {activeSectorInfo.risk}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <span className="text-slate-300">
                      Défense conseillée :{' '}
                      <span className="font-semibold text-slate-100">
                        {activeSectorInfo.recommendedModule}
                      </span>
                    </span>
                    <code className="px-2.5 py-1 rounded bg-slate-900 border border-slate-800 font-mono text-emerald-300">
                      {activeSectorInfo.recommendedCmd}
                    </code>
                  </div>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                {/* Live DIC Metrics Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Sécurité</span>
                      <Shield className="w-3.5 h-3.5 text-emerald-400" />
                    </div>
                    <div className="text-xl font-mono font-bold text-emerald-300 mt-1">
                      {sandboxAudit.securityScore}%
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Disponibilité DIC</span>
                      <Activity
                        className={`w-3.5 h-3.5 ${
                          sandboxAudit.availabilityScore >= 90
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      />
                    </div>
                    <div
                      className={`text-xl font-mono font-bold mt-1 ${
                        sandboxAudit.availabilityScore >= 90
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {sandboxAudit.availabilityScore}% ·{' '}
                      <span className="text-xs font-normal">
                        {sandboxAudit.availabilityScore >= 90 ? 'NOMINAL' : 'DÉGRADÉ'}
                      </span>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Récolte 5h</span>
                      <Coins className="w-3.5 h-3.5 text-amber-400" />
                    </div>
                    <div className="text-xl font-mono font-bold text-slate-100 mt-1">
                      {Math.round(sandboxAudit.harvestMultiplier * 100)}%
                    </div>
                  </div>
                </div>

                {/* Live Business Flow Status */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  {sandboxAudit.flows.map((fl) => (
                    <div
                      key={fl.id}
                      className={`px-3 py-2 rounded-xl border ${
                        fl.healthy
                          ? 'bg-slate-950 border-slate-800 text-slate-300'
                          : 'bg-amber-950/40 border-amber-500/50 text-amber-200'
                      }`}
                    >
                      <div className="font-semibold flex items-center justify-between gap-1">
                        <span className="truncate">{fl.label}</span>
                        <span className="font-mono shrink-0">
                          {fl.healthy ? 'OK' : 'KO'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                        {fl.ports}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Isolated Terminal Sandbox */}
                <div className="flex-1 min-h-[240px] flex flex-col rounded-xl bg-[#050A12] border border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-300">
                      Simulateur CLI d’essai (sans impact sur votre vraie base)
                    </span>
                    <button
                      type="button"
                      onClick={() => runSandboxCli('reset')}
                      className="min-h-[30px] px-2.5 rounded-md text-xs text-slate-300 hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Réinitialiser
                    </button>
                  </div>

                  <div className="flex-1 max-h-[200px] overflow-y-auto p-3.5 space-y-2 font-mono text-xs leading-relaxed">
                    {sandboxLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className={`whitespace-pre-wrap break-words ${
                          entry.kind === 'command'
                            ? 'text-sky-300 font-semibold'
                            : entry.kind === 'stderr'
                              ? 'text-rose-300'
                              : entry.kind === 'alert'
                                ? 'text-amber-300'
                                : entry.kind === 'coach' || entry.kind === 'success'
                                  ? 'text-emerald-300'
                                  : 'text-slate-300'
                        }`}
                      >
                        {entry.text}
                      </div>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      runSandboxCli(sandboxInput);
                    }}
                    className="p-2.5 border-t border-slate-800 bg-slate-950 flex items-center gap-2"
                  >
                    <span className="font-mono text-xs text-emerald-400 pl-1" aria-hidden="true">
                      $
                    </span>
                    <input
                      type="text"
                      value={sandboxInput}
                      onChange={(e) => setSandboxInput(e.target.value)}
                      placeholder="Ex: fw deny 3306,445 on s1 ou show audit"
                      aria-label="Commande réseau d’essai"
                      className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none py-1.5"
                    />
                    <button
                      type="submit"
                      disabled={!sandboxInput.trim()}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Tester
                    </button>
                  </form>
                </div>

                {triedSafeRule && (
                  <p className="text-xs text-emerald-300">
                    Bien joué : vous avez modifié une règle réseau en direct et observé son effet sur la Sécurité et la Disponibilité.
                  </p>
                )}
              </>
            )}

            {step === 2 && (
              <div className="flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-4">
                  <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
                    <div className="w-10 h-10 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0">
                      {activeMode.id === 'base' ? (
                        <Castle className="w-5 h-5 text-emerald-400" />
                      ) : activeMode.id === 'missions' ? (
                        <Terminal className="w-5 h-5 text-sky-400" />
                      ) : activeMode.id === 'combats' ? (
                        <Swords className="w-5 h-5 text-rose-400" />
                      ) : activeMode.id === 'arsenal' ? (
                        <Layers className="w-5 h-5 text-amber-400" />
                      ) : (
                        <Trophy className="w-5 h-5 text-emerald-400" />
                      )}
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-slate-100">{activeMode.title}</h2>
                      <p className="text-xs text-slate-400">{activeMode.tagline}</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-emerald-400">Objectif</h3>
                    <p className="text-sm text-slate-200 leading-relaxed">
                      {activeMode.objective}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-300">
                      Ce que vous y faites
                    </h3>
                    <ul className="space-y-2">
                      {activeMode.actions.map((act, i) => (
                        <li
                          key={act}
                          className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 leading-relaxed"
                        >
                          <span className="font-mono text-emerald-400 mr-2">0{i + 1}.</span>
                          {act}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs">
                  <div>
                    <span className="text-slate-400">Récompenses : </span>
                    <span className="text-amber-300 font-medium">{activeMode.rewards}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Conseil tactique : </span>
                    <span className="text-slate-200">{activeMode.tip}</span>
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-100">
                      Plan d’action dès l’ouverture de Ma Base
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      Suivez ces 3 actions simples pour sécuriser votre premier bastion en moins de 3 minutes.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                      <div className="text-sm font-semibold text-slate-100">
                        Étape 1 · Installer vos 4 modules de départ
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Cliquez sur un emplacement numéroté de la carte (ex. s1 en périmètre ou s9 vers le Noyau), choisissez Pare-feu, Segmentation VLAN, EDR ou Collecteur SOC puis cliquez sur Installer.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                      <div className="text-sm font-semibold text-slate-100">
                        Étape 2 · Paramétrer vos règles dans l’onglet Terminal CLI
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Exécutez par exemple{' '}
                        <code className="font-mono text-emerald-300">
                          fw deny 3306,445 on s1
                        </code>{' '}
                        et vérifiez dans l’Audit que la Disponibilité reste à 100 % pour préserver toute votre récolte toutes les 5 heures.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                      <div className="text-sm font-semibold text-slate-100">
                        Étape 3 · Tester votre défense (75 s) puis lancer la Mission 1
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Lancez l’assaut simulé pour consulter le bilan règle par règle, puis ouvrez l’onglet Missions pour accumuler crédits et XP afin de débloquer l’Arsenal.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-200 leading-relaxed">
                    Vous avez compris l’essentiel. Ouvrez maintenant votre base pour poser vos premières défenses.
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onComplete()}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {busy ? 'Ouverture...' : 'Accéder à Ma Base'}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
