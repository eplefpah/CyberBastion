import crypto from 'node:crypto';
import { CLI_COMMAND_CATALOG, MAP_DEFINITIONS } from '../shared/catalog.ts';
import type {
  ActiveAttackUnit,
  CampaignMission,
  CliExecutionEffects,
  CliLogEntry,
  MapId,
  NetworkServicePort,
  PlacedDefense,
  SideRole,
  SyslogEvent,
} from '../shared/types.ts';

export type { CliExecutionEffects };

export interface CliExecutionContext {
  role: SideRole;
  mapId: MapId;
  ports: NetworkServicePort[];
  syslogEvents: SyslogEvent[];
  defenses: PlacedDefense[];
  attacks: ActiveAttackUnit[];
  blockedIps: string[];
  pivotToCoreReached?: boolean;
}

export interface CliExecutionResult {
  entries: CliLogEntry[];
  effects: CliExecutionEffects;
}

export interface ProceduralMissionTruth {
  attackerIp: string;
  c2Ip: string;
  maliciousPid: number;
  compromisedSector: 'A' | 'B' | 'C';
  targetSector: 'A' | 'B' | 'C' | 'CORE';
  webIp: string;
  sshIp: string;
}

export interface StepValidationResult {
  stepCompleted: boolean;
  feedback?: string;
  mistakeTag?: string;
  availabilityDelta?: number;
}

const VALID_PATCH_TARGETS = new Set([
  'http',
  'https',
  'nginx',
  'web',
  'ssh',
  'openssh',
  'mysql',
  'sql',
  'smb',
  'samba',
  'mail',
  'smtp',
  'reverse-shell',
  '80',
  '22',
  '443',
  '3306',
  '445',
  '4444',
  'a',
  'b',
  'c',
  'core',
]);

const LEGITIMATE_INFRA_IPS = new Set(['10.10.0.5', '8.8.8.8', '10.10.1.10', '10.10.2.20', '10.10.3.30', '10.10.99.1']);
const LEGITIMATE_PIDS = new Set([1, 1021, 1402]);

function makeEntry(kind: CliLogEntry['kind'], text: string, mitreId?: string): CliLogEntry {
  return {
    id: `cli_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: Date.now(),
    kind,
    text,
    mitreId,
  };
}

function tokenizeCommand(raw: string): string[] {
  const clean = raw.trim().slice(0, 240);
  if (!clean) return [];
  const matches = clean.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  return matches.map((t) => t.replace(/^['"]|['"]$/g, ''));
}

function parseSectorArg(args: string[]): 'A' | 'B' | 'C' | 'CORE' | null {
  for (const a of args) {
    const up = a.toUpperCase();
    if (up === 'A' || up === 'B' || up === 'C' || up === 'CORE') {
      return up;
    }
  }
  return null;
}

function extractIp(args: string[]): string | null {
  const ipRegex = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
  for (const a of args) {
    const m = a.match(ipRegex);
    if (m) return m[0];
  }
  return null;
}

export function buildInitialNetworkPorts(mapId: MapId, defenses: PlacedDefense[] = []): NetworkServicePort[] {
  const mapDef = MAP_DEFINITIONS[mapId];
  const hasWaf = defenses.some((d) => d.cardId === 'def_waf');
  const hasFirewall = defenses.some((d) => d.cardId === 'def_firewall');
  const hasMfa = defenses.some((d) => d.cardId === 'def_mfa');
  const hasVlan = defenses.some((d) => d.cardId === 'def_vlan');

  return [
    {
      port: 80,
      protocol: 'tcp',
      service: 'http',
      sector: 'A',
      ip: '10.10.1.10',
      vulnerable: !hasWaf,
      banner: hasWaf ? `nginx/1.24.0 + ModSecurity (${mapDef.sectorLabels.pointA})` : `nginx/1.18.0 (${mapDef.sectorLabels.pointA})`,
    },
    {
      port: 22,
      protocol: 'tcp',
      service: 'ssh',
      sector: 'B',
      ip: '10.10.2.20',
      vulnerable: !hasMfa && !hasFirewall,
      banner: hasMfa ? `OpenSSH 8.9p1 (${mapDef.sectorLabels.pointB})` : `OpenSSH 7.9p1 Ubuntu (${mapDef.sectorLabels.pointB})`,
    },
    {
      port: 3306,
      protocol: 'tcp',
      service: 'mysql',
      sector: 'C',
      ip: '10.10.3.30',
      vulnerable: !hasVlan,
      banner: hasVlan ? `MySQL 8.0.35 (${mapDef.sectorLabels.pointC})` : `MySQL 5.7.32 (${mapDef.sectorLabels.pointC})`,
    },
    {
      port: 445,
      protocol: 'tcp',
      service: 'microsoft-ds',
      sector: 'CORE',
      ip: '10.10.99.1',
      vulnerable: !hasFirewall && !hasVlan,
      banner: `Samba 4.11 (${mapDef.sectorLabels.core})`,
    },
  ];
}

const COMMAND_ALIASES: Record<string, string> = {
  scan: 'nmap',
  msf: 'exploit',
  msfconsole: 'exploit',
  impacket: 'pivot',
  logs: 'tail',
  netstat: 'ss',
  apt: 'patch',
  'apt-upgrade': 'patch',
  vconfig: 'vlan-isolate',
};

export function resolveCliCommandAlias(token: string): string {
  const lower = token.trim().toLowerCase();
  return COMMAND_ALIASES[lower] ?? lower;
}

export function executeSandboxedCliCommand(
  rawCommand: string,
  ctx: CliExecutionContext,
): CliExecutionResult {
  const cleanRaw = rawCommand.trim().slice(0, 240);
  const tokens = tokenizeCommand(cleanRaw);
  const cmdEntry = makeEntry('command', cleanRaw);

  if (tokens.length === 0) {
    return {
      entries: [],
      effects: { commandValid: false, questCategory: 'other' },
    };
  }

  const cmd = resolveCliCommandAlias(tokens[0]);
  const args = tokens.slice(1);

  if (cmd === 'clear') {
    return {
      entries: [],
      effects: { commandValid: true, clearTerminal: true, questCategory: 'other', cmd, args },
    };
  }

  if (cmd === 'help') {
    const allowed = CLI_COMMAND_CATALOG.filter(
      (c) => c.role === 'BOTH' || c.role === ctx.role,
    );
    const lines = allowed.map((c) => `  ${c.syntax.padEnd(34, ' ')} -> ${c.description}`);
    return {
      entries: [
        cmdEntry,
        makeEntry(
          'stdout',
          `Commandes disponibles (${ctx.role === 'ATTACK' ? 'Red Team' : 'Blue Team SOC'}) :\n${lines.join('\n')}`,
        ),
      ],
      effects: { commandValid: true, questCategory: 'other', cmd, args },
    };
  }

  const spec = CLI_COMMAND_CATALOG.find((c) => c.cmd === cmd);
  if (!spec) {
    return {
      entries: [
        cmdEntry,
        makeEntry('stderr', `bash: ${cmd}: commande introuvable. Tapez "help" pour la liste.`),
      ],
      effects: { commandValid: false, questCategory: 'other', cmd, args },
    };
  }

  if (spec.role !== 'BOTH' && spec.role !== ctx.role) {
    return {
      entries: [
        cmdEntry,
        makeEntry(
          'stderr',
          `Permission refusée : "${cmd}" appartient au rôle ${spec.role === 'ATTACK' ? 'Attaquant' : 'Défenseur'}. Tapez "help".`,
        ),
      ],
      effects: { commandValid: false, questCategory: 'other', cmd, args },
    };
  }

  // ===================== ATTACK COMMANDS =====================
  if (ctx.role === 'ATTACK') {
    if (cmd === 'nmap') {
      const requestedSector = parseSectorArg(args);
      const requestedIp = extractIp(args);
      const cidrArg = args.find((a) => /\b(?:\d{1,3}\.){3}\d{1,3}\/(?:16|24)\b/.test(a));

      if (!requestedSector && !requestedIp && !cidrArg) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', 'Usage : nmap [-sV] <IP | CIDR | Secteur>. Exemple : nmap -sV 10.10.0.0/16'),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      let matchedPorts: NetworkServicePort[] = [];
      if (cidrArg) {
        const [netIp, mask] = cidrArg.split('/');
        const octets = netIp.split('.');
        const prefix = mask === '16' ? `${octets[0]}.${octets[1]}.` : `${octets[0]}.${octets[1]}.${octets[2]}.`;
        matchedPorts = ctx.ports.filter((p) => p.ip.startsWith(prefix));
      } else if (requestedIp) {
        if (requestedIp.endsWith('.0')) {
          const octets = requestedIp.split('.');
          const prefix = octets[2] === '0' ? `${octets[0]}.${octets[1]}.` : `${octets[0]}.${octets[1]}.${octets[2]}.`;
          matchedPorts = ctx.ports.filter((p) => p.ip.startsWith(prefix));
        } else {
          matchedPorts = ctx.ports.filter((p) => p.ip === requestedIp);
        }
      } else if (requestedSector) {
        matchedPorts = ctx.ports.filter((p) => p.sector === requestedSector);
      }

      if (matchedPorts.length === 0) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stdout', `Nmap scan report: 0 hosts up sur la plage demandée (${requestedIp ?? cidrArg ?? requestedSector}).`),
          ],
          effects: { commandValid: true, questCategory: 'scan', mitreId: 'T1046', cmd, args },
        };
      }

      const blocks = matchedPorts.map((p) => {
        const state = p.hardBlocked ? 'filtered' : 'open';
        return [
          `Nmap scan report for ${p.ip} (${p.sector})`,
          `PORT      STATE     SERVICE       VERSION`,
          `${String(`${p.port}/${p.protocol}`).padEnd(9, ' ')} ${state.padEnd(9, ' ')} ${p.service.padEnd(13, ' ')} ${p.banner}`,
        ].join('\n');
      });

      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `Starting Nmap 7.94 (lab NovaCorp)\n${blocks.join('\n\n')}`,
            'T1046',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'scan',
          mitreId: 'T1046',
          revealSlots: true,
          cmd,
          args,
        },
      };
    }

    if (cmd === 'curl') {
      const targetIp = extractIp(args);
      const hasUrlOrIp = Boolean(targetIp || args.some((a) => /^https?:\/\//i.test(a) || /^[A-C]$/i.test(a)));
      if (!hasUrlOrIp) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', 'Usage : curl -I http://<IP_CIBLE>/ [route]. Exemple : curl -I http://10.10.1.10/'),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      const webPort = ctx.ports.find((p) => p.port === 80 || p.port === 443) ?? ctx.ports[0];
      if (targetIp && targetIp !== webPort.ip) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', `curl: (7) Failed to connect to ${targetIp} port 80: Connection refused (aucun serveur HTTP sur cet hôte).`),
          ],
          effects: { commandValid: true, questCategory: 'scan', mitreId: 'T1190', cmd, args },
        };
      }

      if (webPort?.hardBlocked) {
        return {
          entries: [cmdEntry, makeEntry('stderr', `curl: (7) Failed to connect to ${webPort.ip}: Connection refused.`)],
          effects: { commandValid: true, questCategory: 'scan', mitreId: 'T1190', cmd, args },
        };
      }

      const hasWaf = ctx.defenses.some((d) => d.cardId === 'def_waf') || !webPort.vulnerable;
      return {
        entries: [
          cmdEntry,
          makeEntry(
            hasWaf ? 'alert' : 'success',
            [
              `HTTP/1.1 200 OK`,
              `Server: ${webPort.banner}`,
              `Content-Type: text/html; charset=UTF-8`,
              `Link: </item?id=1>; rel="item-query"`,
              hasWaf ? `X-Security-Filter: ModSecurity-Enforce` : `X-Powered-By: PHP/7.4-legacy`,
            ].join('\n'),
            'T1190',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'scan',
          mitreId: 'T1190',
          cmd,
          args,
        },
      };
    }

    if (cmd === 'hydra') {
      const targetIp = extractIp(args);
      const targetSector = parseSectorArg(args);
      if (!targetIp && !targetSector) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', 'Usage : hydra -l <user> -P <wordlist> <IP_SSH> ssh'),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      const sshPort = ctx.ports.find((p) => p.port === 22 || p.service === 'ssh');
      if (targetIp && sshPort && targetIp !== sshPort.ip) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', `[ERROR] Service SSH non joignable sur ${targetIp}:22. Vérifiez vos résultats nmap.`),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      const hasMfa = ctx.defenses.some((d) => d.cardId === 'def_mfa');
      if (sshPort?.hardBlocked) {
        return {
          entries: [cmdEntry, makeEntry('stderr', `[ERROR] Connexion rejetée par pare-feu sur ${sshPort.ip}:22.`)],
          effects: { commandValid: true, questCategory: 'exploit', mitreId: 'T1110', cmd, args },
        };
      }
      if (hasMfa || (sshPort && !sshPort.vulnerable)) {
        return {
          entries: [
            cmdEntry,
            makeEntry('alert', `[T1110] MFA/Clé SSH active sur ${sshPort?.ip ?? 'cible'} : tentatives par dictionnaire limitées.`, 'T1110'),
          ],
          effects: {
            commandValid: true,
            questCategory: 'exploit',
            mitreId: 'T1110',
            spawnAttack: { cardId: 'atk_bruteforce', sector: 'B', bonusPower: 8 },
            cmd,
            args,
          },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[22][ssh] host: ${sshPort?.ip ?? '10.10.2.20'}  login: admin  password: NovaOps!2026\n1 valid password found -> Accès SSH obtenu sur le secteur B.`,
            'T1110',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1110',
          spawnAttack: { cardId: 'atk_bruteforce', sector: 'B', bonusPower: 22 },
          directSectorDamage: { sector: 'B', damage: 65 },
          cmd,
          args,
        },
      };
    }

    if (cmd === 'sqlmap') {
      const urlArg = args.find((a) => /^https?:\/\//i.test(a) || a.includes('?'));
      const targetIp = extractIp(args);
      if (!urlArg && !targetIp) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', 'Usage : sqlmap -u "http://<IP_WEB>/route?param=1" [--dbs]'),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      const webPort = ctx.ports.find((p) => p.port === 80 || p.port === 443);
      if (targetIp && webPort && targetIp !== webPort.ip) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', `[CRITICAL] impossible de contacter un service HTTP sur ${targetIp}. Vérifiez quel hôte expose le port 80.`),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }

      const hasWaf = ctx.defenses.some((d) => d.cardId === 'def_waf') || (webPort && !webPort.vulnerable);
      if (webPort?.hardBlocked) {
        return {
          entries: [cmdEntry, makeEntry('stderr', `[CRITICAL] all tested parameters blocked by firewall / WAF.`)],
          effects: { commandValid: true, questCategory: 'exploit', mitreId: 'T1190', cmd, args },
        };
      }
      if (hasWaf) {
        return {
          entries: [
            cmdEntry,
            makeEntry('alert', `[WAF] Requête SQLi filtrée (403 Forbidden), impact mineur sur le secteur A.`, 'T1190'),
          ],
          effects: {
            commandValid: true,
            questCategory: 'exploit',
            mitreId: 'T1190',
            spawnAttack: { cardId: 'atk_sqli', sector: 'A', bonusPower: 6 },
            cmd,
            args,
          },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[INFO] GET parameter 'id' appears to be 'AND boolean-based blind' injectable\navailable databases [3]: information_schema, novacorp_web, bastion_users\nTest de validation réussi sur le secteur A.`,
            'T1190',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1190',
          spawnAttack: { cardId: 'atk_sqli', sector: 'A', bonusPower: 24 },
          directSectorDamage: { sector: 'A', damage: 75 },
          cmd,
          args,
        },
      };
    }

    if (cmd === 'ssh') {
      const targetIp = extractIp(args);
      if (!targetIp) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : ssh <user>@<IP_CIBLE>. Exemple : ssh admin@10.10.2.20')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      const sshPort = ctx.ports.find((p) => p.port === 22);
      if (sshPort && targetIp !== sshPort.ip) {
        return {
          entries: [cmdEntry, makeEntry('stderr', `ssh: connect to host ${targetIp} port 22: Connection refused`)],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      if (sshPort?.hardBlocked) {
        return {
          entries: [cmdEntry, makeEntry('stderr', `ssh: connect to host ${targetIp} port 22: Connection timed out`)],
          effects: { commandValid: true, questCategory: 'exploit', mitreId: 'T1021', cmd, args },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry('success', `Session shell authentifiée sur ${targetIp} (secteur B). Prêt pour pivot latéral.`, 'T1021'),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1021',
          directSectorDamage: { sector: 'B', damage: 45 },
          cmd,
          args,
        },
      };
    }

    if (cmd === 'exploit') {
      const sector = parseSectorArg(args);
      if (!sector) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : exploit <Secteur: A|B|C|CORE> <module>')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry('success', `Validation technique exécutée sur le secteur ${sector} · charge de test déployée.`, 'T1059'),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1059',
          spawnAttack: { cardId: 'atk_powershell', sector, bonusPower: 18 },
          directSectorDamage: { sector, damage: 60 },
          cmd,
          args,
        },
      };
    }

    if (cmd === 'pivot') {
      const sectors = args
        .map((a) => a.toUpperCase())
        .filter((u): u is 'A' | 'B' | 'C' | 'CORE' => ['A', 'B', 'C', 'CORE'].includes(u));
      if (sectors.length === 0) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : pivot <SOURCE> <DESTINATION>. Exemple : pivot B CORE')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      const targetSector = sectors[sectors.length - 1];
      const hasVlan = ctx.defenses.some((d) => d.cardId === 'def_vlan');
      if (hasVlan) {
        return {
          entries: [
            cmdEntry,
            makeEntry('alert', `[VLAN M1030] Pivot vers ${targetSector} bloqué par la segmentation réseau.`, 'T1021'),
          ],
          effects: {
            commandValid: true,
            questCategory: 'exploit',
            mitreId: 'T1021',
            pivotReached: false,
            spawnAttack: { cardId: 'atk_pivot', sector: targetSector, bonusPower: 4 },
            cmd,
            args,
          },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry('success', `Tunnel latéral établi vers ${targetSector} (10.10.99.1) !`, 'T1021'),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1021',
          pivotReached: true,
          spawnAttack: { cardId: 'atk_pivot', sector: targetSector, bonusPower: 22 },
          directSectorDamage: { sector: targetSector, damage: 70 },
          cmd,
          args,
        },
      };
    }

    if (cmd === 'exfil') {
      const sector = parseSectorArg(args);
      if (!sector) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : exfil <Secteur: C|CORE> [--dns]')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      if (sector === 'CORE' && ctx.pivotToCoreReached === false) {
        return {
          entries: [
            cmdEntry,
            makeEntry(
              'stderr',
              `exfil: impossible d'atteindre ${sector} (10.10.99.1) sans tunnel de pivot actif. Lancez d'abord "pivot B CORE".`,
            ),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry('success', `Canal de sortie validé depuis ${sector} : drapeau de test exfiltré (port 53 UDP).`, 'T1041'),
        ],
        effects: {
          commandValid: true,
          questCategory: 'exploit',
          mitreId: 'T1041',
          exfilCompleted: true,
          spawnAttack: { cardId: 'atk_c2', sector, bonusPower: 20 },
          directSectorDamage: { sector, damage: 75 },
          cmd,
          args,
        },
      };
    }
  }

  // ===================== DEFENSE COMMANDS =====================
  if (ctx.role === 'DEFENSE') {
    if (cmd === 'tail') {
      const recent = ctx.syslogEvents.slice(0, 8);
      if (recent.length === 0) {
        return {
          entries: [cmdEntry, makeEntry('stdout', 'Dec 08 14:20:01 nova-soc systemd[1]: Journal auth.log sain.')],
          effects: { commandValid: true, questCategory: 'scan', mitreId: 'M1047', cmd, args },
        };
      }
      const lines = recent.map((ev, idx) => {
        const ts = `Dec 08 14:2${idx}:0${(idx * 3) % 9}`;
        const host = ev.sector === 'CORE' ? 'nova-core' : `nova-sec-${ev.sector.toLowerCase()}`;
        return `${ts} ${host} ${ev.level} pid=${ev.pid} src=${ev.sourceIp}: ${ev.message}`;
      });
      return {
        entries: [cmdEntry, makeEntry('stdout', lines.join('\n'), 'M1047')],
        effects: { commandValid: true, questCategory: 'scan', mitreId: 'M1047', cmd, args },
      };
    }

    if (cmd === 'grep') {
      if (args.length === 0) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : grep <motif> [/var/log/auth.log]')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      const needle = args[0].toLowerCase();
      const matched = ctx.syslogEvents.filter(
        (ev) =>
          needle.startsWith('/') ||
          ev.message.toLowerCase().includes(needle) ||
          ev.mitreId.toLowerCase().includes(needle) ||
          ev.sourceIp.includes(needle) ||
          ev.level.toLowerCase().includes(needle),
      );
      const out =
        matched.length > 0
          ? matched
              .slice(0, 8)
              .map((ev) => `Dec 08 14:23:11 nova-${ev.sector.toLowerCase()} ${ev.level} pid=${ev.pid} src=${ev.sourceIp}: ${ev.message}`)
              .join('\n')
          : '0 correspondance trouvée dans /var/log/auth.log.';
      return {
        entries: [cmdEntry, makeEntry(matched.length > 0 ? 'alert' : 'stdout', out, 'M1047')],
        effects: { commandValid: true, questCategory: 'scan', mitreId: 'M1047', cmd, args },
      };
    }

    if (cmd === 'ss') {
      const header = 'Netid State   Local Address:Port   Peer Address:Port     Process';
      const portLines = ctx.ports.map(
        (p) =>
          `${p.protocol.padEnd(5, ' ')} ${(p.hardBlocked ? 'DROP' : 'LISTEN').padEnd(7, ' ')} ${p.ip}:${String(p.port).padEnd(11 - p.ip.length, ' ')} 0.0.0.0:*           users:(("${p.service}",pid=${1000 + p.port}))`,
      );
      const atkLines = ctx.attacks.map(
        (a) =>
          `udp   ESTAB   10.10.99.1:53        ${a.sourceIp ?? '198.51.100.77'}:4444  users:((".kworker_sync",pid=${a.pid ?? 4412}))`,
      );
      return {
        entries: [
          cmdEntry,
          makeEntry('stdout', [header, ...portLines, ...atkLines].join('\n'), 'M1031'),
        ],
        effects: { commandValid: true, questCategory: 'scan', mitreId: 'M1031', cmd, args },
      };
    }

    if (cmd === 'ps') {
      const header = 'USER       PID %CPU %MEM COMMAND';
      const baseProcs = [
        'root         1  0.0  0.1 /sbin/init',
        'www-data  1021  0.2  0.8 nginx: worker process',
        'mysql     1402  0.5  2.4 /usr/sbin/mysqld --daemonize',
      ];
      const attackProcs = ctx.attacks.map(
        (a) =>
          `svc-net   ${String(a.pid ?? 4412).padStart(4, ' ')} 19.4  3.1 /tmp/.kworker_sync --beacon ${a.sourceIp ?? '198.51.100.44'}`,
      );
      const logProcs = ctx.syslogEvents
        .filter((l) => l.level !== 'INFO' && l.pid > 100 && !LEGITIMATE_PIDS.has(l.pid))
        .slice(0, 3)
        .map((l) => `svc-net   ${String(l.pid).padStart(4, ' ')} 21.8  3.6 /tmp/.kworker_sync --remote ${l.sourceIp}`);
      const merged = Array.from(new Set([...baseProcs, ...attackProcs, ...logProcs]));
      return {
        entries: [
          cmdEntry,
          makeEntry('stdout', `${header}\n${merged.join('\n')}`, 'M1040'),
        ],
        effects: { commandValid: true, questCategory: 'scan', mitreId: 'M1040', cmd, args },
      };
    }

    if (cmd === 'iptables' || cmd === 'ufw') {
      const ip = extractIp(args);
      const portMatch = args.find((a) => /^\d{2,5}$/.test(a));
      if (!ip && !portMatch) {
        return {
          entries: [
            cmdEntry,
            makeEntry('stderr', `Syntaxe attendue : ${spec.syntax} (précisez une IP ou un port).`),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      if (ip && LEGITIMATE_INFRA_IPS.has(ip)) {
        return {
          entries: [
            cmdEntry,
            makeEntry(
              'alert',
              `[ALERTE DISPONIBILITÉ -30%] Vous venez de bloquer l'IP légitime ${ip} ! Les services internes et le monitoring sont perturbés.`,
            ),
          ],
          effects: {
            commandValid: true,
            questCategory: 'other',
            blockIp: ip,
            availabilityDelta: -30,
            mistakeTag: 'false_positive_block',
            cmd,
            args,
          },
        };
      }
      const targetDesc = ip ? `IP ${ip}` : `port ${portMatch}`;
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[M1037] Règle pare-feu appliquée : trafic depuis ${targetDesc} bloqué (DROP).`,
            'M1037',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'block',
          mitreId: 'M1037',
          blockIp: ip ?? undefined,
          patchTarget: portMatch ?? undefined,
          energyBonus: 1,
          cmd,
          args,
        },
      };
    }

    if (cmd === 'kill') {
      const pidToken = args.find((a) => /^\d{1,6}$/.test(a));
      if (!pidToken) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : kill -9 <PID_NUMERIQUE>. Inspectez d\'abord "ps aux".')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      const pid = Number(pidToken);
      if (LEGITIMATE_PIDS.has(pid)) {
        const procName = pid === 1 ? '/sbin/init (système)' : pid === 1021 ? 'nginx (portail web)' : 'mysqld (base de données)';
        return {
          entries: [
            cmdEntry,
            makeEntry(
              'alert',
              `[ALERTE DISPONIBILITÉ -35%] Vous avez tué le processus critique légitime PID ${pid} (${procName}) ! Panne de service détectée.`,
            ),
          ],
          effects: {
            commandValid: true,
            questCategory: 'other',
            killPid: pid,
            availabilityDelta: -35,
            mistakeTag: 'killed_legit_process',
            cmd,
            args,
          },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry('success', `[M1040] SIGKILL envoyé au processus PID ${pid} : processus arrêté.`, 'M1040'),
        ],
        effects: {
          commandValid: true,
          questCategory: 'block',
          mitreId: 'M1040',
          killPid: pid,
          energyBonus: 1,
          cmd,
          args,
        },
      };
    }

    if (cmd === 'patch') {
      const target = args[0]?.trim().toLowerCase();
      if (!target || !VALID_PATCH_TARGETS.has(target)) {
        return {
          entries: [
            cmdEntry,
            makeEntry(
              'stderr',
              target
                ? `apt/patch: service "${target}" introuvable. Services présents : http, ssh, mysql, smb, mail, reverse-shell.`
                : 'Usage : patch <service>. Exemple : patch ssh',
            ),
          ],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[M1051] Correctif de sécurité déployé sur "${target}" : service durci.`,
            'M1051',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'block',
          mitreId: 'M1051',
          patchTarget: target,
          cmd,
          args,
        },
      };
    }

    if (cmd === 'vlan-isolate') {
      const sector = parseSectorArg(args);
      if (!sector) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : vlan-isolate <Secteur: A|B|C|CORE>')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      if (sector === 'CORE') {
        return {
          entries: [
            cmdEntry,
            makeEntry(
              'alert',
              `[ALERTE DISPONIBILITÉ -35%] Vous avez isolé le Noyau (CORE) ! Tous les services métiers de NovaCorp sont coupés.`,
            ),
          ],
          effects: {
            commandValid: true,
            questCategory: 'other',
            isolateSector: sector,
            availabilityDelta: -35,
            mistakeTag: 'isolated_core',
            cmd,
            args,
          },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[M1030] Secteur ${sector} isolé par VLAN strict : propagation latérale bloquée.`,
            'M1030',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'block',
          mitreId: 'M1030',
          isolateSector: sector,
          cmd,
          args,
        },
      };
    }

    if (cmd === 'restore-backup') {
      const sector = parseSectorArg(args);
      if (!sector) {
        return {
          entries: [cmdEntry, makeEntry('stderr', 'Usage : restore-backup <Secteur: A|B|C|CORE>')],
          effects: { commandValid: false, questCategory: 'other', cmd, args },
        };
      }
      return {
        entries: [
          cmdEntry,
          makeEntry(
            'success',
            `[M1053] Sauvegarde immuable restaurée sur ${sector} : intégrité vérifiée + bouclier actif.`,
            'M1053',
          ),
        ],
        effects: {
          commandValid: true,
          questCategory: 'block',
          mitreId: 'M1053',
          restoreSector: sector,
          cmd,
          args,
        },
      };
    }
  }

  return {
    entries: [cmdEntry, makeEntry('stderr', `Impossible d'interpréter "${cleanRaw}".`)],
    effects: { commandValid: false, questCategory: 'other', cmd, args },
  };
}

export function validateMissionStepCommand(params: {
  rawCommand: string;
  mission: CampaignMission;
  stepIndex: number;
  truth: ProceduralMissionTruth;
  effects: CliExecutionEffects;
  pivotReached: boolean;
  ports?: NetworkServicePort[];
}): StepValidationResult {
  const { rawCommand, mission, stepIndex, truth, effects, pivotReached, ports } = params;
  const step = mission.steps[stepIndex];
  if (!step || !effects.commandValid) {
    return {
      stepCompleted: false,
      mistakeTag: effects.mistakeTag,
      availabilityDelta: effects.availabilityDelta,
    };
  }

  if (effects.availabilityDelta && effects.availabilityDelta < 0) {
    return {
      stepCompleted: false,
      feedback: 'Action rejetée pour cette étape : vous avez perturbé un service légitime.',
      mistakeTag: effects.mistakeTag,
      availabilityDelta: effects.availabilityDelta,
    };
  }

  const rule = step.validation;
  const tokens = tokenizeCommand(rawCommand);
  const cmd = resolveCliCommandAlias(tokens[0] ?? '');
  const args = tokens.slice(1);
  const argsLower = args.map((a) => a.toLowerCase());
  const rawLower = rawCommand.toLowerCase();

  if (!step.acceptedCommands.includes(cmd)) {
    return { stepCompleted: false };
  }

  if (rule.requireFlags && rule.requireFlags.length > 0) {
    const missingFlag = rule.requireFlags.find(
      (f) => !argsLower.some((a) => a === f.toLowerCase() || a.includes(f.toLowerCase())),
    );
    if (missingFlag) {
      return {
        stepCompleted: false,
        feedback: `Commande incomplète : option ou paramètre "${missingFlag}" requis pour cette étape.`,
        mistakeTag: 'missing_flag',
      };
    }
  }

  const ipUsed = extractIp(args);
  const sectorUsed = parseSectorArg(args);
  const pidUsed = args.find((a) => /^\d{1,6}$/.test(a));

  switch (rule.targetType) {
    case 'any_target':
      return { stepCompleted: true };

    case 'web_ip': {
      const ok = ipUsed === truth.webIp || rawLower.includes(truth.webIp);
      if (!ok) {
        return {
          stepCompleted: false,
          feedback: `Mauvaise cible : cette action doit viser le serveur web (${truth.webIp}), pas ${ipUsed ?? 'un autre hôte'}.`,
          mistakeTag: 'wrong_target',
        };
      }
      if (cmd === 'sqlmap' && !rawLower.includes('/item?id=1') && !rawLower.includes('?id=')) {
        return {
          stepCompleted: false,
          feedback: 'Indiquez l\'URL complète avec la route dynamique vue dans curl (ex: .../item?id=1).',
          mistakeTag: 'missing_endpoint',
        };
      }
      return { stepCompleted: true };
    }

    case 'ssh_ip': {
      if (ipUsed !== truth.sshIp) {
        return {
          stepCompleted: false,
          feedback: `Mauvaise cible : vérifiez dans nmap quel hôte expose le service SSH (port 22).`,
          mistakeTag: 'wrong_target',
        };
      }
      if (rule.expectedService && !argsLower.some((a) => a.includes(rule.expectedService!))) {
        return {
          stepCompleted: false,
          feedback: `Précisez le protocole cible (${rule.expectedService}) dans la commande.`,
          mistakeTag: 'missing_service',
        };
      }
      return { stepCompleted: true };
    }

    case 'attacker_ip': {
      if (ipUsed !== truth.attackerIp) {
        return {
          stepCompleted: false,
          feedback: ipUsed
            ? `Mauvaise IP (${ipUsed}) : inspectez les lignes CRIT/Failed password dans /var/log/auth.log.`
            : 'Précisez l\'IP attaquante exacte à bloquer.',
          mistakeTag: 'wrong_ip',
          availabilityDelta: ipUsed && LEGITIMATE_INFRA_IPS.has(ipUsed) ? -25 : undefined,
        };
      }
      return { stepCompleted: true };
    }

    case 'c2_ip': {
      if (ipUsed !== truth.c2Ip) {
        return {
          stepCompleted: false,
          feedback: ipUsed
            ? `Mauvaise IP (${ipUsed}) : repérez l'IP distante suspecte avec "ss -tulnp" ou les alertes EDR.`
            : 'Précisez l\'IP du serveur C2 identifiée.',
          mistakeTag: 'wrong_c2_ip',
        };
      }
      return { stepCompleted: true };
    }

    case 'bad_pid': {
      const pidNum = pidUsed ? Number(pidUsed) : 0;
      if (pidNum !== truth.maliciousPid) {
        return {
          stepCompleted: false,
          feedback: `PID ${pidNum || '?'} incorrect : inspectez "ps aux" pour repérer le processus suspect dans /tmp/.`,
          mistakeTag: 'wrong_pid',
        };
      }
      return { stepCompleted: true };
    }

    case 'compromised_sector': {
      if (sectorUsed !== truth.compromisedSector) {
        return {
          stepCompleted: false,
          feedback: `Secteur ${sectorUsed ?? '?'} incorrect : lisez les journaux pour identifier quel secteur subit le chiffrement.`,
          mistakeTag: 'wrong_sector',
        };
      }
      return { stepCompleted: true };
    }

    case 'target_sector': {
      const expectedSec = rule.expectedSector ?? truth.targetSector;
      if (cmd === 'exfil' && expectedSec === 'CORE' && !pivotReached) {
        return {
          stepCompleted: false,
          feedback: 'Exfiltration impossible : établissez d\'abord le pivot latéral.',
          mistakeTag: 'missing_pivot',
        };
      }
      const resolvedSectorFromIp = ipUsed ? ports?.find((p) => p.ip === ipUsed)?.sector : undefined;
      if (sectorUsed !== expectedSec && resolvedSectorFromIp !== expectedSec) {
        return {
          stepCompleted: false,
          feedback: `Secteur cible incorrect : cette étape vise le secteur ${expectedSec}.`,
          mistakeTag: 'wrong_sector',
        };
      }
      return { stepCompleted: true };
    }

    case 'service_target': {
      const expectedSvc = (rule.expectedService ?? '').toLowerCase();
      const matched = expectedSvc ? argsLower.some((a) => a === expectedSvc || a.includes(expectedSvc)) : false;
      if (!matched) {
        return {
          stepCompleted: false,
          feedback: `Ce correctif ne vise pas le service exposé (${rule.expectedService ?? 'cible'}) de cet incident.`,
          mistakeTag: 'wrong_service',
        };
      }
      return { stepCompleted: true };
    }

    default:
      return { stepCompleted: true };
  }
}
