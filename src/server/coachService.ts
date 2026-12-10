import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { CoachDebriefResponse, CoachHintResponse, SideRole } from '../shared/types.ts';

const GEMINI_TIMEOUT_MS = 8000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withTimeout<T>(promise: Promise<T>, ms = GEMINI_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Coach timeout')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export interface CoachHintInput {
  role: SideRole;
  contextTitle: string;
  objective: string;
  recentCommands: string[];
  recentLogs: string[];
  expectedRuleSummary?: string;
  legitimateAssets?: string;
  mistakesLog?: string[];
}

export interface CoachDebriefInput {
  modeLabel: string;
  role: SideRole;
  won: boolean;
  durationSec: number;
  commandsExecuted: string[];
  mitreTags: string[];
  expectedScenarioSummary?: string;
  mistakesLog?: string[];
  hintsUsed?: number;
  availabilityScore?: number;
  completedSteps?: number;
  totalSteps?: number;
}

function buildLocalHintFallback(params: CoachHintInput): CoachHintResponse {
  const lastCmd = params.recentCommands[params.recentCommands.length - 1] ?? '';
  const hasMistake = (params.mistakesLog?.length ?? 0) > 0;
  const lastMistake = params.mistakesLog?.[params.mistakesLog.length - 1] ?? '';

  if (hasMistake) {
    return {
      hint: `Attention à votre dernière erreur (${lastMistake}). Vérifiez d'abord les journaux/ports exacts avant d'agir pour préserver la disponibilité.`,
      suggestedSyntax:
        params.role === 'DEFENSE'
          ? 'tail -n 10 /var/log/auth.log | ps aux | ss -tulnp'
          : 'nmap -sV 10.10.0.0/16',
      mitreConcept:
        params.role === 'DEFENSE'
          ? 'Triade DIC · Vérifier la source avant de filtrer ou tuer un processus'
          : 'T1046 · Cartographier la cible exacte avant de lancer un outil offensif',
      fallback: true,
    };
  }

  return {
    hint: lastCmd
      ? `Votre commande "${lastCmd}" ne suffit pas encore pour "${params.objective}". Vérifiez les options et la cible exacte demandée.`
      : `Pour "${params.objective}", commencez par inspecter le réseau ou les journaux afin d'identifier la cible précise.`,
    suggestedSyntax:
      params.role === 'DEFENSE'
        ? 'grep "Failed" /var/log/auth.log'
        : 'nmap -sV 10.10.0.0/16',
    mitreConcept:
      params.role === 'DEFENSE'
        ? 'M1047 Audit & M1037 Filtrage ciblé'
        : 'T1046 Découverte de services puis T1190 / T1110 ciblé',
    fallback: true,
  };
}

function buildLocalDebriefFallback(params: CoachDebriefInput): CoachDebriefResponse {
  const mistakes = params.mistakesLog ?? [];
  const hintsUsed = params.hintsUsed ?? 0;
  const avail = params.availabilityScore ?? 100;
  const validCount = params.commandsExecuted.length;

  const strengths: string[] = [];
  if (validCount > 0) {
    strengths.push(`${validCount} commande(s) terminal enregistrée(s) durant la session (${params.durationSec}s).`);
  }
  if (mistakes.length === 0 && avail >= 90) {
    strengths.push(`Zéro faute opérationnelle et excellente préservation de la Disponibilité (${avail}%).`);
  } else if (params.won) {
    strengths.push(`Objectif final validé sur ${params.modeLabel}.`);
  }
  if (strengths.length === 0) {
    strengths.push('Prise en main de l’environnement terminal et lecture des retours.');
  }

  const improvements: string[] = [];
  if (mistakes.length > 0) {
    improvements.push(`Points à corriger : ${mistakes.slice(0, 2).join(' ; ')}.`);
  }
  if (avail < 100) {
    improvements.push(`Disponibilité impactée (${avail}%) : évitez de bloquer la supervision (10.10.0.5 / 8.8.8.8) ou de stopper un service sain.`);
  }
  if (hintsUsed > 0) {
    improvements.push(`${hintsUsed} indice(s) utilisé(s) : tentez de retrouver la cible depuis nmap, tail ou ps aux sans aide.`);
  }
  if (improvements.length === 0) {
    improvements.push('Visez un temps sous le chrono de référence tout en gardant 0 erreur.');
  }

  return {
    summary: `Bilan factuel (${params.modeLabel}) : ${params.won ? 'mission validée' : 'opération incomplète'} en ${params.durationSec}s · Disponibilité ${avail}% · ${mistakes.length} erreur(s).`,
    strengths: strengths.slice(0, 2),
    improvements: improvements.slice(0, 2),
    nextDrill:
      params.role === 'DEFENSE'
        ? 'Enchaîner tail -> ps aux -> ss -tulnp avant toute commande iptables ou kill.'
        : 'Vérifier systématiquement nmap -sV puis curl -I pour identifier le bon port avant d’agir.',
    mitreTakeaway:
      params.mitreTags.length > 0
        ? `Techniques travaillées : ${params.mitreTags.join(', ')} (équilibre Sécurité / Disponibilité DIC).`
        : 'Toujours relier la preuve observée dans les logs à la contre-mesure MITRE précise.',
    fallback: true,
  };
}

export async function generateCoachHint(params: CoachHintInput): Promise<CoachHintResponse> {
  const ai = getGeminiClient();
  if (!ai) {
    return buildLocalHintFallback(params);
  }

  const prompt = [
    `Rôle joueur: ${params.role === 'ATTACK' ? 'Attaquant Red Team (lab isolé autorisé)' : 'Défenseur SOC Blue Team'}`,
    `Contexte: ${params.contextTitle}`,
    `Objectif en cours: ${params.objective}`,
    params.expectedRuleSummary ? `Vérité attendue du scénario (NE PAS RÉVÉLER MOT POUR MOT, guider dessus): ${params.expectedRuleSummary}` : '',
    params.legitimateAssets ? `Actifs légitimes à ne surtout pas toucher: ${params.legitimateAssets}` : '',
    `Erreurs déjà commises par l'élève: ${params.mistakesLog && params.mistakesLog.length > 0 ? params.mistakesLog.join(' | ') : 'Aucune'}`,
    `Dernières commandes saisies: ${params.recentCommands.length > 0 ? params.recentCommands.slice(-6).join(' | ') : 'Aucune encore'}`,
    `Derniers événements réseau: ${params.recentLogs.length > 0 ? params.recentLogs.slice(-5).join(' | ') : 'Aucun'}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Tu es le Coach Cyber de CyberBastion. Réponds en français pédagogique et concis (2 phrases max). NE FÉLICITE JAMAIS une erreur ni le blocage d’une IP/processus légitime (10.10.0.5, 8.8.8.8, systemd PID 1, nginx PID 1021, mysqld PID 1402). Signale les erreurs commises s’il y en a et oriente vers la preuve à lire dans les logs ou nmap sans donner directement l’IP/PID si l’élève doit encore enquêter.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hint: {
                type: Type.STRING,
                description: 'Conseil pédagogique court en français adapté aux erreurs et à l’étape en cours.',
              },
              suggestedSyntax: {
                type: Type.STRING,
                description: 'Modèle de commande générique valide (sans révéler la solution exacte si non trouvée).',
              },
              mitreConcept: {
                type: Type.STRING,
                description: 'Référence MITRE ATT&CK / D3FEND ou principe DIC expliquant pourquoi cette action compte.',
              },
            },
            required: ['hint', 'suggestedSyntax', 'mitreConcept'],
          },
        },
      }),
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      return buildLocalHintFallback(params);
    }
    const parsed = JSON.parse(rawText) as CoachHintResponse;
    if (!parsed.hint || !parsed.suggestedSyntax) {
      return buildLocalHintFallback(params);
    }
    return parsed;
  } catch {
    return buildLocalHintFallback(params);
  }
}

export async function generateCoachDebrief(params: CoachDebriefInput): Promise<CoachDebriefResponse> {
  const ai = getGeminiClient();
  if (!ai) {
    return buildLocalDebriefFallback(params);
  }

  const prompt = [
    `Mode: ${params.modeLabel}`,
    `Rôle principal: ${params.role === 'ATTACK' ? 'Attaquant Red Team' : 'Défenseur SOC Blue Team'}`,
    `Résultat factuel vérifié serveur: ${params.won ? 'Validé' : 'Incomplet'} · Durée ${params.durationSec}s · Disponibilité ${params.availabilityScore ?? 100}% · Indices utilisés: ${params.hintsUsed ?? 0}`,
    params.expectedScenarioSummary ? `Vérité technique du scénario: ${params.expectedScenarioSummary}` : '',
    `Erreurs factuelles commises: ${params.mistakesLog && params.mistakesLog.length > 0 ? params.mistakesLog.join(' | ') : 'Aucune erreur'}`,
    `Commandes exécutées: ${params.commandsExecuted.length > 0 ? params.commandsExecuted.slice(-15).join(' | ') : 'Aucune commande terminal'}`,
    `Techniques MITRE rencontrées: ${params.mitreTags.length > 0 ? params.mitreTags.join(', ') : 'Général'}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Tu es le Coach Cyber de CyberBastion. Rédige un débriefing post-opération en français strictement basé sur la vérité technique fournie. NE QUALIFIE JAMAIS mysqld, nginx, 10.10.0.5 ou 8.8.8.8 de malveillant. Si l’élève a commis des erreurs ou fait chuter la Disponibilité, explique factuellement la conséquence métier dans improvements.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
              nextDrill: { type: Type.STRING },
              mitreTakeaway: { type: Type.STRING },
            },
            required: ['summary', 'strengths', 'improvements', 'nextDrill', 'mitreTakeaway'],
          },
        },
      }),
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      return buildLocalDebriefFallback(params);
    }
    const parsed = JSON.parse(rawText) as CoachDebriefResponse;
    if (!parsed.summary || !Array.isArray(parsed.strengths)) {
      return buildLocalDebriefFallback(params);
    }
    return parsed;
  } catch {
    return buildLocalDebriefFallback(params);
  }
}
