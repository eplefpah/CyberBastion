import { MAP_DEFINITIONS, OBJECTIVE_COORDS, getCardById } from './catalog.ts';
import type {
  BaseAuditFinding,
  BaseAuditReport,
  BaseBuilding,
  BaseBusinessFlowStatus,
  BaseNodeConfig,
  BaseSectorAudit,
  CliLogEntry,
  MapId,
  PlayerBaseLayout,
  RuleBreakdownEntry,
} from './types.ts';

type SectorId = 'A' | 'B' | 'C' | 'CORE';

export const BASE_CONFIG_CLI_COMMANDS: Array<{
  prefix: string;
  syntax: string;
  description: string;
}> = [
  {
    prefix: 'show config',
    syntax: 'show config [s1..s10]',
    description: 'Affiche les règles actives sur un switch ou toute la base.',
  },
  {
    prefix: 'show audit',
    syntax: 'show audit',
    description: 'Affiche le score Sécurité, Disponibilité DIC et le rendement 5h.',
  },
  {
    prefix: 'show flows',
    syntax: 'show flows',
    description: 'Vérifie la continuité des flux métier (HTTP, SSH, SQL, SMB, Supervision).',
  },
  {
    prefix: 'fw',
    syntax: 'fw <policy strict|balanced|permissive | allow <ports> | deny <ports> | supervision allow|deny> on <slot>',
    description: 'Configure les règles de filtrage d’un Pare-feu Périmètre.',
  },
  {
    prefix: 'vlan',
    syntax: 'vlan <isolate A,B,C,CORE|none | link strict|app-db|flat> on <slot>',
    description: 'Segmente les secteurs réseau et règle le routage inter-VLAN.',
  },
  {
    prefix: 'edr',
    syntax: 'edr <mode monitor|balanced|strict | scripts block|allow> on <slot>',
    description: 'Règle la prévention comportementale et le blocage de scripts sur l’EDR.',
  },
  {
    prefix: 'soc',
    syntax: 'soc <mode standard|deep | watch all|A,B,C,CORE | retention 7d|30d|90d> on <slot>',
    description: 'Configure la collecte de journaux et la portée de visibilité SOC.',
  },
  {
    prefix: 'waf',
    syntax: 'waf mode <detect|balanced|strict> on <slot>',
    description: 'Règle la politique d’inspection applicative HTTP/SQLi du WAF.',
  },
  {
    prefix: 'ids',
    syntax: 'ids threshold <low|medium|high> on <slot>',
    description: 'Ajuste la sensibilité de détection intrusion de la sonde IDS/IPS.',
  },
  {
    prefix: 'mfa',
    syntax: 'mfa enforce <ssh|admin|all> on <slot>',
    description: 'Définit le périmètre d’authentification multifacteur MFA.',
  },
  {
    prefix: 'pam',
    syntax: 'pam mode <standard|jit> on <slot>',
    description: 'Active le contrôle Just-In-Time sur les comptes privilégiés PAM.',
  },
  {
    prefix: 'honeypot',
    syntax: 'honeypot expose <ports> on <slot>',
    description: 'Choisit les faux ports leurres exposés par le Pot de Miel.',
  },
  {
    prefix: 'patch',
    syntax: 'patch auto <off|balanced|aggressive> on <slot>',
    description: 'Règle le rythme de déploiement des correctifs automatisés.',
  },
  {
    prefix: 'training',
    syntax: 'training level <basic|phishing|strict> on <slot>',
    description: 'Règle le niveau de filtrage et sensibilisation anti-hameçonnage.',
  },
  {
    prefix: 'reset config',
    syntax: 'reset config on <slot>',
    description: 'Réinitialise les règles d’un switch à sa configuration standard.',
  },
];

export function getDefaultNodeConfig(
  cardId: string,
  slotZone: 'perimeter' | 'A' | 'B' | 'C' | 'core' = 'perimeter',
): BaseNodeConfig {
  switch (cardId) {
    case 'def_firewall':
      return {
        fwPolicy: 'balanced',
        allowedPorts: [80, 443, 22],
        blockedPorts: [],
        protectSupervision: true,
      };
    case 'def_vlan':
      return {
        isolatedSectors: slotZone === 'core' ? ['CORE'] : [],
        vlanLinkMode: 'flat',
      };
    case 'def_edr':
      return {
        edrMode: 'balanced',
        blockUnsignedScripts: false,
      };
    case 'def_telemetry_hub':
      return {
        socMode: 'standard',
        retentionDays: 7,
        watchSectors: ['A', 'B'],
      };
    case 'def_waf':
      return {
        wafMode: 'balanced',
      };
    case 'def_ids':
      return {
        idsThreshold: 'medium',
      };
    case 'def_mfa':
      return {
        mfaScope: 'ssh',
      };
    case 'def_pam':
      return {
        pamMode: 'standard',
      };
    case 'def_honeypot':
      return {
        decoyPorts: [22, 3306],
      };
    case 'def_patch_factory':
      return {
        patchCadence: 'balanced',
      };
    case 'def_training':
      return {
        trainingLevel: 'phishing',
      };
    default:
      return {};
  }
}

export function resolveNodeConfig(
  building: Pick<BaseBuilding, 'cardId' | 'slotId' | 'config'>,
  mapId: MapId,
): BaseNodeConfig {
  const mapDef = MAP_DEFINITIONS[mapId] ?? MAP_DEFINITIONS.lycee;
  const slot = mapDef.slots.find((s) => s.id === building.slotId);
  const defaults = getDefaultNodeConfig(building.cardId, slot?.zone ?? 'perimeter');
  if (!building.config || typeof building.config !== 'object') {
    return defaults;
  }
  return {
    ...defaults,
    ...building.config,
    allowedPorts: Array.isArray(building.config.allowedPorts)
      ? building.config.allowedPorts
      : defaults.allowedPorts,
    blockedPorts: Array.isArray(building.config.blockedPorts)
      ? building.config.blockedPorts
      : defaults.blockedPorts,
    isolatedSectors: Array.isArray(building.config.isolatedSectors)
      ? building.config.isolatedSectors
      : defaults.isolatedSectors,
    watchSectors: Array.isArray(building.config.watchSectors)
      ? building.config.watchSectors
      : defaults.watchSectors,
    decoyPorts: Array.isArray(building.config.decoyPorts)
      ? building.config.decoyPorts
      : defaults.decoyPorts,
  };
}

export function summarizeNodeConfigShort(cardId: string, config: BaseNodeConfig): string {
  switch (cardId) {
    case 'def_firewall': {
      const pol = config.fwPolicy ?? 'balanced';
      const allow = (config.allowedPorts ?? []).join(',') || 'aucun';
      const deny = (config.blockedPorts ?? []).join(',') || 'aucun';
      return `Politique ${pol} · allow [${allow}] · deny [${deny}]${config.protectSupervision === false ? ' · sup. coupée' : ''}`;
    }
    case 'def_vlan': {
      const iso = (config.isolatedSectors ?? []).join(',') || 'aucun';
      return `Isolés [${iso}] · lien ${config.vlanLinkMode ?? 'flat'}`;
    }
    case 'def_edr':
      return `Mode ${config.edrMode ?? 'balanced'} · scripts ${config.blockUnsignedScripts ? 'bloqués' : 'tolérés'}`;
    case 'def_telemetry_hub': {
      const watch = (config.watchSectors ?? []).join(',') || 'aucun';
      return `Collecte ${config.socMode ?? 'standard'} · ${config.retentionDays ?? 7}j · secteurs [${watch}]`;
    }
    case 'def_waf':
      return `WAF ${config.wafMode ?? 'balanced'}`;
    case 'def_ids':
      return `Seuil IDS ${config.idsThreshold ?? 'medium'}`;
    case 'def_mfa':
      return `MFA sur ${config.mfaScope ?? 'ssh'}`;
    case 'def_pam':
      return `PAM ${config.pamMode ?? 'standard'}`;
    case 'def_honeypot':
      return `Leurres [${(config.decoyPorts ?? [22]).join(',')}]`;
    case 'def_patch_factory':
      return `Cadence ${config.patchCadence ?? 'balanced'}`;
    case 'def_training':
      return `Niveau ${config.trainingLevel ?? 'phishing'}`;
    default:
      return 'Configuration standard';
  }
}

export function describeNodeConfigLines(cardId: string, config: BaseNodeConfig): string[] {
  switch (cardId) {
    case 'def_firewall':
      return [
        `Politique par défaut : ${config.fwPolicy ?? 'balanced'}`,
        `Ports autorisés : ${(config.allowedPorts ?? []).join(', ') || 'aucun'}`,
        `Ports bloqués : ${(config.blockedPorts ?? []).join(', ') || 'aucun'}`,
        `Supervision 10.10.0.5 : ${config.protectSupervision === false ? 'BLOQUÉE' : 'autorisée'}`,
      ];
    case 'def_vlan':
      return [
        `Secteurs isolés : ${(config.isolatedSectors ?? []).join(', ') || 'aucun'}`,
        `Routage inter-VLAN : ${config.vlanLinkMode ?? 'flat'}`,
      ];
    case 'def_edr':
      return [
        `Mode comportemental : ${config.edrMode ?? 'balanced'}`,
        `Scripts non signés : ${config.blockUnsignedScripts ? 'bloqués' : 'journalisés uniquement'}`,
      ];
    case 'def_telemetry_hub':
      return [
        `Collecte SOC : ${config.socMode ?? 'standard'}`,
        `Rétention journaux : ${config.retentionDays ?? 7} jours`,
        `Secteurs surveillés : ${(config.watchSectors ?? []).join(', ') || 'aucun'}`,
      ];
    case 'def_waf':
      return [`Mode inspection HTTP/SQL : ${config.wafMode ?? 'balanced'}`];
    case 'def_ids':
      return [`Sensibilité signatures IDS : ${config.idsThreshold ?? 'medium'}`];
    case 'def_mfa':
      return [`Périmètre MFA : ${config.mfaScope ?? 'ssh'}`];
    case 'def_pam':
      return [`Élévation privilèges PAM : ${config.pamMode ?? 'standard'}`];
    case 'def_honeypot':
      return [`Ports leurres exposés : ${(config.decoyPorts ?? [22, 3306]).join(', ')}`];
    case 'def_patch_factory':
      return [`Déploiement correctifs : ${config.patchCadence ?? 'balanced'}`];
    case 'def_training':
      return [`Politique anti-phishing : ${config.trainingLevel ?? 'phishing'}`];
    default:
      return ['Paramètres par défaut actifs'];
  }
}

function getSlotDistanceToSector(
  mapId: MapId,
  slotId: string,
  sector: SectorId,
): number {
  const mapDef = MAP_DEFINITIONS[mapId] ?? MAP_DEFINITIONS.lycee;
  const slot = mapDef.slots.find((s) => s.id === slotId);
  if (!slot) return 99;
  const coord = OBJECTIVE_COORDS[sector];
  return Math.hypot(slot.gx - coord.gx, slot.gy - coord.gy);
}

export function evaluateBaseAudit(baseLayout: PlayerBaseLayout): BaseAuditReport {
  const mapDef = MAP_DEFINITIONS[baseLayout.mapId] ?? MAP_DEFINITIONS.lycee;
  const findings: BaseAuditFinding[] = [];

  const resolved = baseLayout.buildings.map((b) => ({
    building: b,
    card: getCardById(b.cardId),
    slot: mapDef.slots.find((s) => s.id === b.slotId),
    config: resolveNodeConfig(b, baseLayout.mapId),
  }));

  const firewalls = resolved.filter((r) => r.building.cardId === 'def_firewall');
  const vlans = resolved.filter((r) => r.building.cardId === 'def_vlan');
  const edrs = resolved.filter((r) => r.building.cardId === 'def_edr');
  const socs = resolved.filter((r) => r.building.cardId === 'def_telemetry_hub');
  const wafs = resolved.filter((r) => r.building.cardId === 'def_waf');
  const idss = resolved.filter((r) => r.building.cardId === 'def_ids');
  const mfas = resolved.filter((r) => r.building.cardId === 'def_mfa');
  const pams = resolved.filter((r) => r.building.cardId === 'def_pam');
  const honeypots = resolved.filter((r) => r.building.cardId === 'def_honeypot');
  const patchFactories = resolved.filter((r) => r.building.cardId === 'def_patch_factory');
  const trainings = resolved.filter((r) => r.building.cardId === 'def_training');

  const isPortBlockedOn = (entry: (typeof resolved)[number], port: number): boolean => {
    const blocked = entry.config.blockedPorts ?? [];
    const allowed = entry.config.allowedPorts ?? [];
    if (blocked.includes(port)) return true;
    if (entry.config.fwPolicy === 'strict' && !allowed.includes(port)) return true;
    return false;
  };

  const isPortAllowedExplicit = (entry: (typeof resolved)[number], port: number): boolean => {
    const blocked = entry.config.blockedPorts ?? [];
    if (blocked.includes(port)) return false;
    if (entry.config.fwPolicy === 'permissive') return true;
    return (entry.config.allowedPorts ?? []).includes(port);
  };

  // 1. Evaluate Business Flows & Availability DIC
  let availabilityScore = 100;
  const availabilityReasons: string[] = [];

  // Flow 1: HTTP/HTTPS Public Portal (ports 80, 443 -> A)
  const webBlockingFw = firewalls.find(
    (f) => isPortBlockedOn(f, 80) || isPortBlockedOn(f, 443),
  );
  const vlanBlockingA = vlans.find(
    (v) =>
      (v.config.isolatedSectors ?? []).includes('A') &&
      v.config.vlanLinkMode === 'strict',
  );
  const strictWafWithoutSoc = wafs.find(
    (w) =>
      w.config.wafMode === 'strict' &&
      !socs.some((s) => s.config.socMode === 'deep'),
  );
  let httpHealthy = true;
  let httpReason = 'Flux HTTP/HTTPS (80/443) joignable vers le Secteur A.';
  if (webBlockingFw) {
    httpHealthy = false;
    availabilityScore -= 24;
    httpReason = `Port 80/443 bloqué sur ${webBlockingFw.building.slotId.toUpperCase()} : usagers bloqués hors du Portail Public.`;
    availabilityReasons.push('Portail HTTP/HTTPS coupé (-24 % Dispo)');
    findings.push({
      id: `avail_http_fw_${webBlockingFw.building.slotId}`,
      severity: 'critical',
      category: 'availability',
      slotId: webBlockingFw.building.slotId,
      sector: 'A',
      title: `Rupture de flux Web (80/443) sur ${webBlockingFw.building.slotId.toUpperCase()}`,
      detail:
        'Un pare-feu bloque les ports 80 ou 443. Le portail public devient inaccessible aux utilisateurs légitimes.',
      suggestedCommand: `fw allow 80,443 on ${webBlockingFw.building.slotId}`,
    });
  } else if (vlanBlockingA) {
    httpHealthy = false;
    availabilityScore -= 20;
    httpReason = `Secteur A isolé en VLAN strict sur ${vlanBlockingA.building.slotId.toUpperCase()} : DMZ coupée d’Internet.`;
    availabilityReasons.push('DMZ A isolée en VLAN strict (-20 % Dispo)');
    findings.push({
      id: `avail_http_vlan_${vlanBlockingA.building.slotId}`,
      severity: 'critical',
      category: 'availability',
      slotId: vlanBlockingA.building.slotId,
      sector: 'A',
      title: `Secteur A isolé en mode strict sur ${vlanBlockingA.building.slotId.toUpperCase()}`,
      detail:
        'Le secteur A accueille les visiteurs publics : isolez plutôt C (BDD) et CORE en gardant un lien app-db.',
      suggestedCommand: `vlan isolate C,CORE on ${vlanBlockingA.building.slotId}`,
    });
  } else if (strictWafWithoutSoc) {
    httpHealthy = false;
    availabilityScore -= 10;
    httpReason = `WAF strict sur ${strictWafWithoutSoc.building.slotId.toUpperCase()} sans télémétrie SOC approfondie (faux positifs).`;
    availabilityReasons.push('Faux positifs WAF strict (-10 % Dispo)');
    findings.push({
      id: `avail_waf_strict_${strictWafWithoutSoc.building.slotId}`,
      severity: 'warning',
      category: 'availability',
      slotId: strictWafWithoutSoc.building.slotId,
      sector: 'A',
      title: `WAF strict sans calibration SOC (${strictWafWithoutSoc.building.slotId.toUpperCase()})`,
      detail:
        'Passez un Collecteur SOC en mode deep ou réglez le WAF sur balanced pour éviter de rejeter les requêtes valides.',
      suggestedCommand: socs[0]
        ? `soc mode deep on ${socs[0].building.slotId}`
        : `waf mode balanced on ${strictWafWithoutSoc.building.slotId}`,
    });
  }

  // Flow 2: App -> SQL Database (port 3306 between A and C)
  const internalSqlBlockingFw = firewalls.find(
    (f) =>
      (f.slot?.zone === 'C' || f.slot?.zone === 'core' || f.slot?.zone === 'B') &&
      isPortBlockedOn(f, 3306),
  );
  const vlanStrictBreakingDb = vlans.find(
    (v) =>
      (v.config.isolatedSectors ?? []).includes('C') &&
      v.config.vlanLinkMode === 'strict',
  );
  let sqlHealthy = true;
  let sqlReason = 'Liaison applicative Portail (A) vers Base SQL (C : 3306) opérationnelle.';
  if (internalSqlBlockingFw) {
    sqlHealthy = false;
    availabilityScore -= 20;
    sqlReason = `Port 3306 bloqué en interne sur ${internalSqlBlockingFw.building.slotId.toUpperCase()} : l’application ne joint plus la BDD.`;
    availabilityReasons.push('Liaison App -> SQL coupée (-20 % Dispo)');
    findings.push({
      id: `avail_sql_fw_${internalSqlBlockingFw.building.slotId}`,
      severity: 'critical',
      category: 'availability',
      slotId: internalSqlBlockingFw.building.slotId,
      sector: 'C',
      title: `Port 3306 bloqué sur le segment interne ${internalSqlBlockingFw.building.slotId.toUpperCase()}`,
      detail:
        'Bloquez 3306 sur le périmètre externe (S1/S2), mais autorisez 3306 en interne ou utilisez un lien VLAN app-db.',
      suggestedCommand: `fw allow 3306 on ${internalSqlBlockingFw.building.slotId}`,
    });
  } else if (vlanStrictBreakingDb) {
    sqlHealthy = false;
    availabilityScore -= 16;
    sqlReason = `VLAN ${vlanStrictBreakingDb.building.slotId.toUpperCase()} isole C en mode strict : le Portail A ne peut plus requêter SQL.`;
    availabilityReasons.push('Lien VLAN A->C coupé (-16 % Dispo)');
    findings.push({
      id: `avail_sql_vlan_${vlanStrictBreakingDb.building.slotId}`,
      severity: 'warning',
      category: 'availability',
      slotId: vlanStrictBreakingDb.building.slotId,
      sector: 'C',
      title: `Isolation VLAN trop rigide sur ${vlanStrictBreakingDb.building.slotId.toUpperCase()}`,
      detail:
        'La BDD C isolée en mode strict bloque l’application A. Activez le profil inter-VLAN app-db.',
      suggestedCommand: `vlan link app-db on ${vlanStrictBreakingDb.building.slotId}`,
    });
  }

  // Flow 3: Admin SSH / Postes (port 22 internally on B/VPN/Core)
  const internalSshBlockingFw = firewalls.find(
    (f) =>
      (f.slot?.zone === 'B' || f.slot?.zone === 'core' || f.building.slotId === 's8') &&
      isPortBlockedOn(f, 22),
  );
  let sshHealthy = true;
  let sshReason = 'Administration SSH interne (22) accessible pour les équipes SOC.';
  if (internalSshBlockingFw) {
    sshHealthy = false;
    availabilityScore -= 12;
    sshReason = `SSH 22 bloqué sur ${internalSshBlockingFw.building.slotId.toUpperCase()} : télémaintenance interne coupée.`;
    availabilityReasons.push('Admin SSH interne coupée (-12 % Dispo)');
    findings.push({
      id: `avail_ssh_fw_${internalSshBlockingFw.building.slotId}`,
      severity: 'warning',
      category: 'availability',
      slotId: internalSshBlockingFw.building.slotId,
      sector: 'B',
      title: `SSH bloqué sur un nœud interne (${internalSshBlockingFw.building.slotId.toUpperCase()})`,
      detail:
        'Fermez le port 22 en périphérie (DMZ), mais laissez-le accessible sur le switch interne ou la passerelle VPN.',
      suggestedCommand: `fw allow 22 on ${internalSshBlockingFw.building.slotId}`,
    });
  }

  // Flow 4: Supervision (10.10.0.5) & Endpoint Strain
  const supBlockedFw = firewalls.find((f) => f.config.protectSupervision === false);
  const noisyEdr = edrs.find(
    (e) =>
      e.config.edrMode === 'strict' &&
      socs.length === 0 &&
      patchFactories.length === 0,
  );
  const noisyIds = idss.find(
    (i) => i.config.idsThreshold === 'high' && socs.length === 0,
  );
  let supHealthy = true;
  let supReason = 'Supervision SOC (10.10.0.5) et agents endpoints stables.';
  if (supBlockedFw) {
    supHealthy = false;
    availabilityScore -= 18;
    supReason = `Supervision 10.10.0.5 coupée sur ${supBlockedFw.building.slotId.toUpperCase()} : perte des sondes métier.`;
    availabilityReasons.push('Supervision 10.10.0.5 bloquée (-18 % Dispo)');
    findings.push({
      id: `avail_sup_fw_${supBlockedFw.building.slotId}`,
      severity: 'critical',
      category: 'availability',
      slotId: supBlockedFw.building.slotId,
      title: `Flux de supervision 10.10.0.5 bloqué sur ${supBlockedFw.building.slotId.toUpperCase()}`,
      detail:
        'Couper la supervision rend la base aveugle et déclenche des alertes de disponibilité.',
      suggestedCommand: `fw supervision allow on ${supBlockedFw.building.slotId}`,
    });
  } else if (noisyEdr) {
    supHealthy = false;
    availabilityScore -= 8;
    supReason = `EDR strict sur ${noisyEdr.building.slotId.toUpperCase()} sans Collecteur SOC : faux positifs sur les postes.`;
    availabilityReasons.push('Faux positifs EDR strict (-8 % Dispo)');
    findings.push({
      id: `avail_edr_strain_${noisyEdr.building.slotId}`,
      severity: 'warning',
      category: 'availability',
      slotId: noisyEdr.building.slotId,
      sector: 'B',
      title: `EDR strict sans Collecteur SOC (${noisyEdr.building.slotId.toUpperCase()})`,
      detail:
        'Un EDR en mode strict sans télémétrie SOC bloque des processus légitimes. Installez un Collecteur SOC ou passez en balanced.',
      suggestedCommand: `edr mode balanced on ${noisyEdr.building.slotId}`,
    });
  } else if (noisyIds) {
    availabilityScore -= 6;
    availabilityReasons.push('Alertes bruyantes IDS seuil high (-6 % Dispo)');
  }

  // Bonus / stabilization when patch factory is aggressive or balanced
  if (patchFactories.some((p) => p.config.patchCadence === 'aggressive') && socs.length === 0) {
    availabilityScore -= 5;
    availabilityReasons.push('Redémarrages correctifs agressifs sans SOC (-5 % Dispo)');
  }

  availabilityScore = Math.max(25, Math.min(100, Math.round(availabilityScore)));

  const flows: BaseBusinessFlowStatus[] = [
    {
      id: 'http_public',
      label: 'Portail Public HTTP/HTTPS',
      ports: '80, 443 -> A',
      healthy: httpHealthy,
      reason: httpReason,
    },
    {
      id: 'app_sql',
      label: 'Flux Applicatif -> BDD',
      ports: '3306 (A -> C)',
      healthy: sqlHealthy,
      reason: sqlReason,
    },
    {
      id: 'admin_ssh',
      label: 'Administration SSH interne',
      ports: '22 -> B / VPN',
      healthy: sshHealthy,
      reason: sshReason,
    },
    {
      id: 'supervision_soc',
      label: 'Supervision & Agents Endpoints',
      ports: '10.10.0.5',
      healthy: supHealthy,
      reason: supReason,
    },
  ];

  // 2. Evaluate Security & Exposure per Sector (A, B, C, CORE)
  const perimeterFirewalls = firewalls.filter(
    (f) => f.slot?.zone === 'perimeter' || f.slot?.zone === 'A',
  );
  const perimeterBlocks3306 = perimeterFirewalls.some((f) => isPortBlockedOn(f, 3306));
  const perimeterBlocks445 = perimeterFirewalls.some((f) => isPortBlockedOn(f, 445));
  const perimeterBlocks22 = perimeterFirewalls.some((f) => isPortBlockedOn(f, 22));
  const anyStrictFw = firewalls.some((f) => f.config.fwPolicy === 'strict');
  const anyPermissiveFw = firewalls.some((f) => f.config.fwPolicy === 'permissive');

  const isSectorIsolated = (sec: SectorId): boolean =>
    vlans.some((v) => (v.config.isolatedSectors ?? []).includes(sec));

  const isSectorWatchedBySoc = (sec: SectorId): boolean =>
    socs.some(
      (s) =>
        (s.config.watchSectors ?? []).includes(sec) ||
        s.config.socMode === 'deep',
    );

  // Telemetry Visibility Score (0-100)
  let telemetryScore = 25;
  if (socs.length > 0) {
    const deepSoc = socs.some((s) => s.config.socMode === 'deep');
    const watchedCount = new Set(socs.flatMap((s) => s.config.watchSectors ?? [])).size;
    telemetryScore = Math.min(100, 45 + watchedCount * 10 + (deepSoc ? 20 : 0) + (idss.length > 0 ? 15 : 0));
  } else if (idss.length > 0) {
    telemetryScore = 50;
  }

  if (socs.length === 0) {
    findings.push({
      id: 'vis_no_soc',
      severity: 'warning',
      category: 'visibility',
      title: 'Aucun Collecteur SOC actif',
      detail: 'Sans Collecteur SOC, les commandes d’attaque restent partiellement masquées dans le journal.',
    });
  } else {
    const firstSoc = socs[0];
    if (firstSoc.config.socMode !== 'deep') {
      findings.push({
        id: 'vis_soc_standard',
        severity: 'warning',
        category: 'visibility',
        slotId: firstSoc.building.slotId,
        title: `Collecteur SOC en mode standard (${firstSoc.building.slotId.toUpperCase()})`,
        detail: 'Passez le Collecteur SOC en mode deep et surveillez A,B,C,CORE pour corréler 100 % des attaques.',
        suggestedCommand: `soc mode deep on ${firstSoc.building.slotId}`,
      });
    }
  }

  // Sector A (Web Public)
  const sectorACov: string[] = [];
  let secA = 35;
  if (perimeterFirewalls.length > 0) {
    sectorACov.push('Pare-feu');
    secA += anyPermissiveFw ? 8 : anyStrictFw ? 24 : 18;
  }
  if (wafs.length > 0) {
    sectorACov.push('WAF');
    secA += wafs.some((w) => w.config.wafMode === 'detect') ? 10 : 28;
  }
  if (idss.length > 0) {
    sectorACov.push('IDS');
    secA += 12;
  }
  if (isSectorWatchedBySoc('A')) {
    sectorACov.push('SOC');
    secA += 8;
  }
  if (perimeterBlocks3306 && perimeterBlocks445) secA += 8;
  const exposedA = [
    ...(wafs.length === 0 ? [80] : []),
    ...(!perimeterBlocks22 && perimeterFirewalls.length > 0 ? [22] : []),
  ];
  if (wafs.length === 0 && perimeterFirewalls.length > 0 && !perimeterBlocks3306) {
    const fw = perimeterFirewalls[0];
    findings.push({
      id: 'exp_perimeter_3306',
      severity: 'critical',
      category: 'exposure',
      slotId: fw.building.slotId,
      sector: 'A',
      title: `Ports sensibles 3306/445 non filtrés sur ${fw.building.slotId.toUpperCase()}`,
      detail: 'Le pare-feu périmétrique laisse passer les flux BDD (3306) et SMB (445) depuis Internet.',
      suggestedCommand: `fw deny 3306,445 on ${fw.building.slotId}`,
    });
  }
  if (perimeterFirewalls.length > 0 && !perimeterBlocks22) {
    const fw = perimeterFirewalls[0];
    findings.push({
      id: 'exp_perimeter_22',
      severity: 'warning',
      category: 'exposure',
      slotId: fw.building.slotId,
      sector: 'A',
      title: `Port SSH (22) exposé en périphérie sur ${fw.building.slotId.toUpperCase()}`,
      detail: 'Exposer SSH côté Internet attire les attaques par force brute (T1110).',
      suggestedCommand: `fw deny 22 on ${fw.building.slotId}`,
    });
  }
  if (anyPermissiveFw) {
    const perm = firewalls.find((f) => f.config.fwPolicy === 'permissive')!;
    findings.push({
      id: `exp_fw_perm_${perm.building.slotId}`,
      severity: 'critical',
      category: 'exposure',
      slotId: perm.building.slotId,
      title: `Pare-feu en mode permissif sur ${perm.building.slotId.toUpperCase()}`,
      detail: 'La politique permissive autorise tous les ports non explicitement bloqués.',
      suggestedCommand: `fw policy balanced on ${perm.building.slotId}`,
    });
  }

  // Sector B (Internal Workstations & Admin)
  const sectorBCov: string[] = [];
  let secB = 30;
  const nearBEdr = edrs.find((e) => getSlotDistanceToSector(baseLayout.mapId, e.building.slotId, 'B') <= 4.2);
  if (nearBEdr || edrs.length > 0) {
    const activeEdr = nearBEdr ?? edrs[0];
    sectorBCov.push('EDR');
    secB +=
      activeEdr.config.edrMode === 'strict'
        ? 30
        : activeEdr.config.edrMode === 'balanced'
          ? 20
          : 8;
    if (activeEdr.config.blockUnsignedScripts) secB += 12;
    else {
      findings.push({
        id: `exp_edr_scripts_${activeEdr.building.slotId}`,
        severity: 'warning',
        category: 'exposure',
        slotId: activeEdr.building.slotId,
        sector: 'B',
        title: `Scripts non signés tolérés sur ${activeEdr.building.slotId.toUpperCase()}`,
        detail: 'Les attaques PowerShell / Bash (T1059) peuvent s’exécuter sans blocage préventif.',
        suggestedCommand: `edr scripts block on ${activeEdr.building.slotId}`,
      });
    }
  } else {
    findings.push({
      id: 'exp_no_edr_b',
      severity: 'critical',
      category: 'exposure',
      sector: 'B',
      title: 'Aucun EDR déployé pour les postes (Secteur B)',
      detail: 'Installez un EDR Comportemental sur S5 pour détecter malwares et scripts.',
    });
  }
  if (mfas.length > 0) {
    sectorBCov.push('MFA');
    secB += mfas.some((m) => m.config.mfaScope === 'all') ? 20 : 14;
  }
  if (trainings.length > 0) {
    sectorBCov.push('Vigilance');
    secB += 14;
  }
  if (isSectorIsolated('B')) {
    sectorBCov.push('VLAN');
    secB += 10;
  }
  if (isSectorWatchedBySoc('B')) {
    sectorBCov.push('SOC');
    secB += 6;
  }
  const exposedB = [
    ...(mfas.length === 0 ? [22] : []),
    ...(!isSectorIsolated('B') ? [445] : []),
  ];

  // Sector C (SQL Database)
  const sectorCCov: string[] = [];
  let secC = 25;
  if (isSectorIsolated('C')) {
    sectorCCov.push('VLAN');
    secC += vlans.some((v) => v.config.vlanLinkMode === 'app-db') ? 32 : 24;
  } else if (vlans.length > 0) {
    const firstVlan = vlans[0];
    findings.push({
      id: 'exp_vlan_c',
      severity: 'critical',
      category: 'exposure',
      slotId: firstVlan.building.slotId,
      sector: 'C',
      title: 'Base de données (Secteur C) non isolée par VLAN',
      detail: 'Sans segmentation VLAN sur C, un attaquant compromettant le portail peut pivoter vers MySQL (3306).',
      suggestedCommand: `vlan isolate C,CORE on ${firstVlan.building.slotId}`,
    });
  } else {
    findings.push({
      id: 'exp_no_vlan',
      severity: 'critical',
      category: 'exposure',
      sector: 'C',
      title: 'Aucune segmentation VLAN déployée',
      detail: 'Le réseau reste plat entre DMZ, postes et base de données.',
    });
  }
  if (perimeterBlocks3306) {
    sectorCCov.push('Pare-feu DMZ');
    secC += 20;
  }
  if (wafs.length > 0 && wafs.some((w) => w.config.wafMode !== 'detect')) {
    sectorCCov.push('WAF');
    secC += 16;
  }
  if (honeypots.some((h) => (h.config.decoyPorts ?? []).includes(3306))) {
    sectorCCov.push('Honeypot');
    secC += 10;
  }
  if (isSectorWatchedBySoc('C')) {
    sectorCCov.push('SOC');
    secC += 8;
  }
  const exposedC = [...(!perimeterBlocks3306 || !isSectorIsolated('C') ? [3306] : [])];

  // Sector CORE (Network Heart)
  const sectorCoreCov: string[] = [];
  let secCore = 28 + Math.max(0, baseLayout.coreLevel - 1) * 4;
  if (isSectorIsolated('CORE')) {
    sectorCoreCov.push('VLAN');
    secCore += 26;
  } else if (vlans.length > 0) {
    const firstVlan = vlans[0];
    findings.push({
      id: 'exp_vlan_core',
      severity: 'warning',
      category: 'exposure',
      slotId: firstVlan.building.slotId,
      sector: 'CORE',
      title: 'Noyau non isolé sur le VLAN cœur',
      detail: 'Isolez le secteur CORE pour freiner les mouvements latéraux et ransomwares (T1486).',
      suggestedCommand: `vlan isolate C,CORE on ${firstVlan.building.slotId}`,
    });
  }
  if (perimeterBlocks445) {
    sectorCoreCov.push('Pare-feu');
    secCore += 18;
  }
  if (pams.length > 0) {
    sectorCoreCov.push('PAM');
    secCore += pams.some((p) => p.config.pamMode === 'jit') ? 22 : 14;
  }
  if (isSectorWatchedBySoc('CORE')) {
    sectorCoreCov.push('SOC');
    secCore += 10;
  }
  if (patchFactories.length > 0) {
    sectorCoreCov.push('Correctifs');
    secCore += 8;
  }
  const exposedCore = [...(!perimeterBlocks445 || !isSectorIsolated('CORE') ? [445] : [])];

  const toSectorAudit = (
    sector: SectorId,
    label: string,
    rawScore: number,
    exposedPorts: number[],
    coveredBy: string[],
  ): BaseSectorAudit => {
    const securityPct = Math.max(10, Math.min(100, Math.round(rawScore)));
    return {
      sector,
      label,
      securityPct,
      status: securityPct >= 75 ? 'NOMINAL' : securityPct >= 52 ? 'EXPOSÉ' : 'CRITIQUE',
      exposedPorts,
      coveredBy,
    };
  };

  const sectorScores: Record<SectorId, BaseSectorAudit> = {
    A: toSectorAudit('A', mapDef.sectorLabels.pointA, secA, exposedA, sectorACov),
    B: toSectorAudit('B', mapDef.sectorLabels.pointB, secB, exposedB, sectorBCov),
    C: toSectorAudit('C', mapDef.sectorLabels.pointC, secC, exposedC, sectorCCov),
    CORE: toSectorAudit('CORE', mapDef.sectorLabels.core, secCore, exposedCore, sectorCoreCov),
  };

  const avgSec =
    (sectorScores.A.securityPct +
      sectorScores.B.securityPct +
      sectorScores.C.securityPct +
      sectorScores.CORE.securityPct) /
    4;
  const securityScore = Math.max(10, Math.min(100, Math.round(avgSec * 0.88 + telemetryScore * 0.12)));

  // Harvest Multiplier from Availability DIC:
  // >= 90% availability -> 100% harvest yield; below 90% drops smoothly down to 40%
  const harvestMultiplier =
    availabilityScore >= 90
      ? 1
      : Number(Math.max(0.4, availabilityScore / 100).toFixed(2));
  const harvestPenaltySummary =
    harvestMultiplier < 1
      ? `Rendement récolte à ${Math.round(harvestMultiplier * 100)} % (${availabilityReasons.join(' · ') || 'Disponibilité dégradée'})`
      : null;

  if (findings.length === 0) {
    findings.push({
      id: 'audit_nominal',
      severity: 'ok',
      category: 'exposure',
      title: 'Architecture équilibrée et flux métier intacts',
      detail: 'Les ports sensibles sont filtrés sans perturber les services légitimes.',
    });
  }

  // Also ensure unused allowed/open ports info isn't lost if firewall explicitly allows 22 internally cleanly
  void isPortAllowedExplicit;

  return {
    securityScore,
    availabilityScore,
    telemetryScore,
    harvestMultiplier,
    harvestPenaltySummary,
    sectorScores,
    flows,
    findings,
  };
}

function parseSlotToken(tokens: string[], mapId: MapId): string | null {
  const mapDef = MAP_DEFINITIONS[mapId] ?? MAP_DEFINITIONS.lycee;
  const validIds = new Set(mapDef.slots.map((s) => s.id.toLowerCase()));
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const t = tokens[i].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (validIds.has(t)) return t;
  }
  return null;
}

function parsePortList(raw: string): number[] | null {
  const parts = raw
    .split(',')
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);
  return parts.length > 0 ? Array.from(new Set(parts)) : null;
}

function parseSectorsList(raw: string): SectorId[] | null {
  const clean = raw.trim().toLowerCase();
  if (clean === 'none' || clean === 'aucun') return [];
  if (clean === 'all' || clean === 'tous') return ['A', 'B', 'C', 'CORE'];
  const tokens = clean
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is SectorId => s === 'A' || s === 'B' || s === 'C' || s === 'CORE');
  return tokens.length > 0 ? Array.from(new Set(tokens)) : null;
}

export function executeBaseConfigCli(params: {
  rawCommand: string;
  baseLayout: PlayerBaseLayout;
}): {
  entries: CliLogEntry[];
  updatedBuildings?: BaseBuilding[];
  audit: BaseAuditReport;
  configChanged: boolean;
  feedback: string;
} {
  const cleanCmd = params.rawCommand.trim().replace(/\s+/g, ' ');
  const now = Date.now();
  const baseAuditBefore = evaluateBaseAudit(params.baseLayout);

  const mkEntry = (kind: CliLogEntry['kind'], text: string): CliLogEntry => ({
    id: `bcli_${now}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now,
    kind,
    text,
  });

  if (!cleanCmd) {
    return {
      entries: [],
      audit: baseAuditBefore,
      configChanged: false,
      feedback: '',
    };
  }

  const tokens = cleanCmd.split(' ');
  const cmd = tokens[0].toLowerCase();
  const mapDef = MAP_DEFINITIONS[params.baseLayout.mapId] ?? MAP_DEFINITIONS.lycee;

  const entries: CliLogEntry[] = [mkEntry('command', `soc@base:~$ ${cleanCmd}`)];

  if (cmd === 'help' || cmd === '?' || cmd === 'man') {
    entries.push(
      mkEntry(
        'stdout',
        BASE_CONFIG_CLI_COMMANDS.map((c) => `${c.syntax}\n  -> ${c.description}`).join('\n'),
      ),
    );
    return {
      entries,
      audit: baseAuditBefore,
      configChanged: false,
      feedback: 'Catalogue de commandes affiché.',
    };
  }

  if (cmd === 'show') {
    const sub = (tokens[1] ?? '').toLowerCase();
    if (sub === 'audit') {
      const lines = [
        `Sécurité Réseau : ${baseAuditBefore.securityScore}% · Disponibilité DIC : ${baseAuditBefore.availabilityScore}% · Visibilité SOC : ${baseAuditBefore.telemetryScore}%`,
        `Rendement récolte 5h : ${Math.round(baseAuditBefore.harvestMultiplier * 100)}%${baseAuditBefore.harvestPenaltySummary ? ` (${baseAuditBefore.harvestPenaltySummary})` : ' (optimal)'}`,
        ...(['A', 'B', 'C', 'CORE'] as const).map((k) => {
          const s = baseAuditBefore.sectorScores[k];
          return `  Secteur ${k} (${s.label}) : ${s.securityPct}% [${s.status}] · Ports exposés : ${s.exposedPorts.join(', ') || 'aucun'}`;
        }),
        ...baseAuditBefore.findings.map(
          (f) =>
            `  [${f.severity.toUpperCase()}] ${f.title}${f.suggestedCommand ? ` -> ${f.suggestedCommand}` : ''}`,
        ),
      ];
      entries.push(mkEntry('stdout', lines.join('\n')));
      return {
        entries,
        audit: baseAuditBefore,
        configChanged: false,
        feedback: 'Audit DIC affiché.',
      };
    }

    if (sub === 'flows' || sub === 'flux') {
      const lines = baseAuditBefore.flows.map(
        (fl) =>
          `[${fl.healthy ? 'OK' : 'RUPTURE'}] ${fl.label} (${fl.ports}) — ${fl.reason}`,
      );
      entries.push(mkEntry('stdout', lines.join('\n')));
      return {
        entries,
        audit: baseAuditBefore,
        configChanged: false,
        feedback: 'État des flux métier affiché.',
      };
    }

    if (sub === 'config' || !sub) {
      const slotArg = parseSlotToken(tokens.slice(2), params.baseLayout.mapId);
      const targets = slotArg
        ? params.baseLayout.buildings.filter((b) => b.slotId === slotArg)
        : params.baseLayout.buildings;
      if (targets.length === 0) {
        entries.push(
          mkEntry(
            'stderr',
            slotArg
              ? `Aucun équipement installé sur ${slotArg.toUpperCase()}.`
              : 'Aucun équipement installé sur votre base.',
          ),
        );
        return {
          entries,
          audit: baseAuditBefore,
          configChanged: false,
          feedback: 'Switch vide.',
        };
      }
      const lines = targets.flatMap((b) => {
        const card = getCardById(b.cardId);
        const slot = mapDef.slots.find((s) => s.id === b.slotId);
        const cfg = resolveNodeConfig(b, params.baseLayout.mapId);
        return [
          `[${b.slotId.toUpperCase()} · ${slot?.deviceLabel ?? ''}] ${card?.name ?? b.cardId} (Niv.${b.level})`,
          ...describeNodeConfigLines(b.cardId, cfg).map((l) => `  - ${l}`),
        ];
      });
      entries.push(mkEntry('stdout', lines.join('\n')));
      return {
        entries,
        audit: baseAuditBefore,
        configChanged: false,
        feedback: 'Configuration active affichée.',
      };
    }
  }

  // Mutating commands require a target slot (`on s1` or `s1`)
  const slotId = parseSlotToken(tokens, params.baseLayout.mapId);
  if (!slotId) {
    entries.push(
      mkEntry(
        'stderr',
        `Précisez un switch cible valide (ex. 'on s1' entre s1 et s10). Tapez 'help' pour voir les syntaxes.`,
      ),
    );
    return {
      entries,
      audit: baseAuditBefore,
      configChanged: false,
      feedback: 'Switch cible manquant.',
    };
  }

  const buildingIdx = params.baseLayout.buildings.findIndex((b) => b.slotId === slotId);
  if (buildingIdx === -1) {
    entries.push(
      mkEntry(
        'stderr',
        `Le switch ${slotId.toUpperCase()} est vide. Installez d’abord un module depuis la palette avant de le configurer.`,
      ),
    );
    return {
      entries,
      audit: baseAuditBefore,
      configChanged: false,
      feedback: `${slotId.toUpperCase()} est vide.`,
    };
  }

  const building = params.baseLayout.buildings[buildingIdx];
  const card = getCardById(building.cardId);
  const currentCfg = resolveNodeConfig(building, params.baseLayout.mapId);
  let nextCfg: BaseNodeConfig | null = null;
  let changeSummary = '';

  if (cmd === 'reset' && (tokens[1] ?? '').toLowerCase() === 'config') {
    const slotMeta = mapDef.slots.find((s) => s.id === slotId);
    nextCfg = getDefaultNodeConfig(building.cardId, slotMeta?.zone ?? 'perimeter');
    changeSummary = `Configuration de ${slotId.toUpperCase()} (${card?.shortName ?? building.cardId}) réinitialisée.`;
  } else if (cmd === 'fw') {
    if (building.cardId !== 'def_firewall') {
      entries.push(
        mkEntry(
          'stderr',
          `${slotId.toUpperCase()} héberge ${card?.name ?? building.cardId}, pas un Pare-feu Périmètre.`,
        ),
      );
      return {
        entries,
        audit: baseAuditBefore,
        configChanged: false,
        feedback: 'Type d’équipement incompatible.',
      };
    }
    const action = (tokens[1] ?? '').toLowerCase();
    const val = (tokens[2] ?? '').toLowerCase();
    if (action === 'policy' && (val === 'strict' || val === 'balanced' || val === 'permissive')) {
      nextCfg = { ...currentCfg, fwPolicy: val };
      changeSummary = `Pare-feu ${slotId.toUpperCase()} : politique définie sur '${val}'.`;
    } else if (action === 'allow') {
      const ports = parsePortList(val);
      if (!ports) {
        entries.push(mkEntry('stderr', 'Précisez des ports valides (1-65535), ex: fw allow 80,443 on s1'));
        return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Ports invalides.' };
      }
      const allowed = Array.from(new Set([...(currentCfg.allowedPorts ?? []), ...ports]));
      const blocked = (currentCfg.blockedPorts ?? []).filter((p) => !ports.includes(p));
      nextCfg = { ...currentCfg, allowedPorts: allowed, blockedPorts: blocked };
      changeSummary = `Pare-feu ${slotId.toUpperCase()} : ports autorisés [${ports.join(', ')}].`;
    } else if (action === 'deny' || action === 'block') {
      const ports = parsePortList(val);
      if (!ports) {
        entries.push(mkEntry('stderr', 'Précisez des ports valides (1-65535), ex: fw deny 3306,445 on s1'));
        return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Ports invalides.' };
      }
      const blocked = Array.from(new Set([...(currentCfg.blockedPorts ?? []), ...ports]));
      const allowed = (currentCfg.allowedPorts ?? []).filter((p) => !ports.includes(p));
      nextCfg = { ...currentCfg, allowedPorts: allowed, blockedPorts: blocked };
      changeSummary = `Pare-feu ${slotId.toUpperCase()} : ports bloqués [${ports.join(', ')}].`;
    } else if (action === 'supervision' && (val === 'allow' || val === 'deny')) {
      nextCfg = { ...currentCfg, protectSupervision: val === 'allow' };
      changeSummary = `Pare-feu ${slotId.toUpperCase()} : supervision 10.10.0.5 ${val === 'allow' ? 'autorisée' : 'bloquée'}.`;
    } else {
      entries.push(
        mkEntry(
          'stderr',
          `Syntaxe attendue : fw policy <strict|balanced|permissive> on ${slotId} | fw allow <ports> on ${slotId} | fw deny <ports> on ${slotId} | fw supervision <allow|deny> on ${slotId}`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe fw invalide.' };
    }
  } else if (cmd === 'vlan') {
    if (building.cardId !== 'def_vlan') {
      entries.push(
        mkEntry(
          'stderr',
          `${slotId.toUpperCase()} héberge ${card?.name ?? building.cardId}, pas une Segmentation VLAN.`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Type d’équipement incompatible.' };
    }
    const action = (tokens[1] ?? '').toLowerCase();
    const val = (tokens[2] ?? '').toLowerCase();
    if (action === 'isolate') {
      const sectors = parseSectorsList(val);
      if (!sectors) {
        entries.push(mkEntry('stderr', `Précisez A, B, C, CORE ou none (ex: vlan isolate C,CORE on ${slotId}).`));
        return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Secteur invalide.' };
      }
      nextCfg = { ...currentCfg, isolatedSectors: sectors };
      changeSummary = `VLAN ${slotId.toUpperCase()} : secteurs isolés [${sectors.join(', ') || 'aucun'}].`;
    } else if (action === 'link' && (val === 'strict' || val === 'app-db' || val === 'flat')) {
      nextCfg = { ...currentCfg, vlanLinkMode: val };
      changeSummary = `VLAN ${slotId.toUpperCase()} : routage inter-VLAN réglé sur '${val}'.`;
    } else {
      entries.push(
        mkEntry(
          'stderr',
          `Syntaxe attendue : vlan isolate <A,B,C,CORE|none> on ${slotId} | vlan link <strict|app-db|flat> on ${slotId}`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe vlan invalide.' };
    }
  } else if (cmd === 'edr') {
    if (building.cardId !== 'def_edr') {
      entries.push(
        mkEntry(
          'stderr',
          `${slotId.toUpperCase()} héberge ${card?.name ?? building.cardId}, pas un EDR Comportemental.`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Type d’équipement incompatible.' };
    }
    const action = (tokens[1] ?? '').toLowerCase();
    const val = (tokens[2] ?? '').toLowerCase();
    if (action === 'mode' && (val === 'monitor' || val === 'balanced' || val === 'strict')) {
      nextCfg = { ...currentCfg, edrMode: val };
      changeSummary = `EDR ${slotId.toUpperCase()} : mode '${val}' activé.`;
    } else if (action === 'scripts' && (val === 'block' || val === 'allow')) {
      nextCfg = { ...currentCfg, blockUnsignedScripts: val === 'block' };
      changeSummary = `EDR ${slotId.toUpperCase()} : scripts non signés ${val === 'block' ? 'bloqués' : 'tolérés'}.`;
    } else {
      entries.push(
        mkEntry(
          'stderr',
          `Syntaxe attendue : edr mode <monitor|balanced|strict> on ${slotId} | edr scripts <block|allow> on ${slotId}`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe edr invalide.' };
    }
  } else if (cmd === 'soc') {
    if (building.cardId !== 'def_telemetry_hub') {
      entries.push(
        mkEntry(
          'stderr',
          `${slotId.toUpperCase()} héberge ${card?.name ?? building.cardId}, pas un Collecteur SOC.`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Type d’équipement incompatible.' };
    }
    const action = (tokens[1] ?? '').toLowerCase();
    const val = (tokens[2] ?? '').toLowerCase();
    if (action === 'mode' && (val === 'standard' || val === 'deep')) {
      nextCfg = { ...currentCfg, socMode: val };
      changeSummary = `Collecteur SOC ${slotId.toUpperCase()} : inspection '${val}' activée.`;
    } else if (action === 'watch') {
      const sectors = parseSectorsList(val);
      if (!sectors || sectors.length === 0) {
        entries.push(mkEntry('stderr', `Précisez all ou A,B,C,CORE (ex: soc watch all on ${slotId}).`));
        return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Secteurs invalides.' };
      }
      nextCfg = { ...currentCfg, watchSectors: sectors };
      changeSummary = `Collecteur SOC ${slotId.toUpperCase()} : surveillance sur [${sectors.join(', ')}].`;
    } else if (action === 'retention' && (val === '7d' || val === '30d' || val === '90d')) {
      const days = parseInt(val, 10);
      nextCfg = { ...currentCfg, retentionDays: days };
      changeSummary = `Collecteur SOC ${slotId.toUpperCase()} : rétention fixée à ${days} jours.`;
    } else {
      entries.push(
        mkEntry(
          'stderr',
          `Syntaxe attendue : soc mode <standard|deep> on ${slotId} | soc watch <all|A,B,C,CORE> on ${slotId} | soc retention <7d|30d|90d> on ${slotId}`,
        ),
      );
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe soc invalide.' };
    }
  } else if (cmd === 'waf') {
    if (building.cardId !== 'def_waf') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas de WAF Applicatif.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'mode' && (val === 'detect' || val === 'balanced' || val === 'strict')) {
      nextCfg = { ...currentCfg, wafMode: val };
      changeSummary = `WAF ${slotId.toUpperCase()} : mode '${val}' appliqué.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : waf mode <detect|balanced|strict> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe waf invalide.' };
    }
  } else if (cmd === 'ids') {
    if (building.cardId !== 'def_ids') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas de Sonde IDS/IPS.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'threshold' && (val === 'low' || val === 'medium' || val === 'high')) {
      nextCfg = { ...currentCfg, idsThreshold: val };
      changeSummary = `Sonde IDS ${slotId.toUpperCase()} : seuil réglé sur '${val}'.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : ids threshold <low|medium|high> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe ids invalide.' };
    }
  } else if (cmd === 'mfa') {
    if (building.cardId !== 'def_mfa') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas d’Authentification MFA.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'enforce' && (val === 'ssh' || val === 'admin' || val === 'all')) {
      nextCfg = { ...currentCfg, mfaScope: val };
      changeSummary = `MFA ${slotId.toUpperCase()} : périmètre '${val}' activé.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : mfa enforce <ssh|admin|all> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe mfa invalide.' };
    }
  } else if (cmd === 'pam') {
    if (building.cardId !== 'def_pam') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas de Bastion PAM.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'mode' && (val === 'standard' || val === 'jit')) {
      nextCfg = { ...currentCfg, pamMode: val };
      changeSummary = `PAM ${slotId.toUpperCase()} : mode '${val}' appliqué.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : pam mode <standard|jit> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe pam invalide.' };
    }
  } else if (cmd === 'honeypot') {
    if (building.cardId !== 'def_honeypot') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas de Pot de Miel.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const ports = parsePortList(tokens[2] ?? '');
    if ((tokens[1] ?? '').toLowerCase() === 'expose' && ports) {
      nextCfg = { ...currentCfg, decoyPorts: ports };
      changeSummary = `Honeypot ${slotId.toUpperCase()} : faux ports exposés [${ports.join(', ')}].`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : honeypot expose <ports> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe honeypot invalide.' };
    }
  } else if (cmd === 'patch') {
    if (building.cardId !== 'def_patch_factory') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas d’Usine de Correctifs.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'auto' && (val === 'off' || val === 'balanced' || val === 'aggressive')) {
      nextCfg = { ...currentCfg, patchCadence: val };
      changeSummary = `Usine de Correctifs ${slotId.toUpperCase()} : cadence '${val}'.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : patch auto <off|balanced|aggressive> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe patch invalide.' };
    }
  } else if (cmd === 'training') {
    if (building.cardId !== 'def_training') {
      entries.push(mkEntry('stderr', `${slotId.toUpperCase()} n’héberge pas de Bouclier Sensibilisation.`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Équipement incompatible.' };
    }
    const val = (tokens[2] ?? '').toLowerCase();
    if ((tokens[1] ?? '').toLowerCase() === 'level' && (val === 'basic' || val === 'phishing' || val === 'strict')) {
      nextCfg = { ...currentCfg, trainingLevel: val };
      changeSummary = `Sensibilisation ${slotId.toUpperCase()} : niveau '${val}' appliqué.`;
    } else {
      entries.push(mkEntry('stderr', `Syntaxe attendue : training level <basic|phishing|strict> on ${slotId}`));
      return { entries, audit: baseAuditBefore, configChanged: false, feedback: 'Syntaxe training invalide.' };
    }
  } else {
    entries.push(
      mkEntry(
        'stderr',
        `Commande inconnue '${cmd}'. Tapez 'help' pour la liste des commandes de configuration.`,
      ),
    );
    return {
      entries,
      audit: baseAuditBefore,
      configChanged: false,
      feedback: `Commande inconnue : ${cmd}`,
    };
  }

  const updatedBuildings = params.baseLayout.buildings.map((b, idx) =>
    idx === buildingIdx ? { ...b, config: nextCfg ?? b.config } : b,
  );
  const nextLayout: PlayerBaseLayout = {
    ...params.baseLayout,
    buildings: updatedBuildings,
  };
  const nextAudit = evaluateBaseAudit(nextLayout);

  const secDelta = nextAudit.securityScore - baseAuditBefore.securityScore;
  const availDelta = nextAudit.availabilityScore - baseAuditBefore.availabilityScore;
  const deltaNote = `Sécurité ${nextAudit.securityScore}% (${secDelta >= 0 ? '+' : ''}${secDelta}) · Dispo ${nextAudit.availabilityScore}% (${availDelta >= 0 ? '+' : ''}${availDelta})`;

  entries.push(mkEntry('stdout', changeSummary));
  entries.push(
    mkEntry(
      nextAudit.availabilityScore < 90 ? 'alert' : 'coach',
      `${deltaNote}${nextAudit.harvestPenaltySummary ? ` · ${nextAudit.harvestPenaltySummary}` : ' · Récolte 5h à 100%'}`,
    ),
  );

  return {
    entries,
    updatedBuildings,
    audit: nextAudit,
    configChanged: true,
    feedback: `${changeSummary} (${deltaNote})`,
  };
}

export function buildRaidRuleBreakdown(params: {
  baseLayout: PlayerBaseLayout;
  capturedIds: string[];
  victoryForAttacker: boolean;
}): RuleBreakdownEntry[] {
  const audit = evaluateBaseAudit(params.baseLayout);
  const mapDef = MAP_DEFINITIONS[params.baseLayout.mapId] ?? MAP_DEFINITIONS.lycee;
  const rows: RuleBreakdownEntry[] = [];

  for (const b of params.baseLayout.buildings) {
    const card = getCardById(b.cardId);
    const slot = mapDef.slots.find((s) => s.id === b.slotId);
    const cfg = resolveNodeConfig(b, params.baseLayout.mapId);
    if (!card) continue;

    if (b.cardId === 'def_firewall') {
      const blocked = cfg.blockedPorts ?? [];
      if (blocked.includes(3306) || blocked.includes(445) || blocked.includes(22)) {
        rows.push({
          id: `rb_fw_${b.slotId}`,
          outcome: 'effective',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: `Filtrage ports [${blocked.join(', ')}]`,
          mitreId: card.mitreId,
          explanation: `A ralenti et filtré les sondes et pivots ciblant les ports ${blocked.join(', ')}.`,
        });
      } else {
        rows.push({
          id: `rb_fw_gap_${b.slotId}`,
          outcome: 'breached',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: 'Ports 3306 / 445 / 22 ouverts',
          mitreId: 'T1046 / T1021',
          explanation: `L’attaquant a exploité l’absence de blocage explicite sur les ports sensibles depuis ${slot?.deviceLabel ?? b.slotId}.`,
          recommendedCommand: `fw deny 3306,445,22 on ${b.slotId}`,
        });
      }
    } else if (b.cardId === 'def_vlan') {
      const iso = cfg.isolatedSectors ?? [];
      if (iso.includes('C') || iso.includes('CORE')) {
        rows.push({
          id: `rb_vlan_${b.slotId}`,
          outcome: 'effective',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: `Segments isolés [${iso.join(', ')}]`,
          mitreId: card.mitreId,
          explanation: 'La segmentation VLAN a contenu les déplacements latéraux vers les secteurs critiques.',
        });
      } else {
        rows.push({
          id: `rb_vlan_gap_${b.slotId}`,
          outcome: 'breached',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: 'Pivot latéral sur réseau plat',
          mitreId: 'T1021',
          explanation: 'Ni C (BDD) ni le Noyau ne sont isolés par ce VLAN.',
          recommendedCommand: `vlan isolate C,CORE on ${b.slotId}`,
        });
      }
    } else if (b.cardId === 'def_edr') {
      if (cfg.edrMode === 'strict' || cfg.blockUnsignedScripts) {
        rows.push({
          id: `rb_edr_${b.slotId}`,
          outcome: 'effective',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: 'Exécution scripts / malwares',
          mitreId: card.mitreId,
          explanation: 'L’EDR durci a réduit les dégâts sur les charges PowerShell et malwares.',
        });
      } else {
        rows.push({
          id: `rb_edr_gap_${b.slotId}`,
          outcome: 'breached',
          slotId: b.slotId,
          moduleName: `${card.shortName} (${b.slotId.toUpperCase()})`,
          ruleSummary: summarizeNodeConfigShort(b.cardId, cfg),
          attackOrFlow: 'Scripts non signés tolérés',
          mitreId: 'T1059',
          explanation: 'Sans blocage actif des scripts, les charges d’exécution passent plus facilement.',
          recommendedCommand: `edr scripts block on ${b.slotId}`,
        });
      }
    }
  }

  for (const f of audit.findings.filter((item) => item.category === 'availability')) {
    rows.push({
      id: `rb_avail_${f.id}`,
      outcome: 'availability_issue',
      slotId: f.slotId,
      moduleName: f.slotId ? `Switch ${f.slotId.toUpperCase()}` : 'Flux Métier',
      ruleSummary: 'Règle trop restrictive',
      attackOrFlow: f.title,
      explanation: f.detail,
      recommendedCommand: f.suggestedCommand,
    });
  }

  if (params.capturedIds.length > 0 && params.victoryForAttacker) {
    rows.push({
      id: 'rb_raid_cap',
      outcome: 'breached',
      moduleName: 'Secteurs compromis',
      ruleSummary: params.capturedIds.join(', '),
      attackOrFlow: 'Assaut Raid',
      explanation: `Secteurs tombés durant le raid : ${params.capturedIds.join(', ')}.`,
    });
  }

  return rows;
}
