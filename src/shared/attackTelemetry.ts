import { MAP_DEFINITIONS } from './catalog.ts';
import type { MapId } from './types.ts';

export interface AttackVectorTelemetry {
  commandLine: string;
  targetIp: string;
  targetPort: number;
  targetService: string;
  targetAccess: string;
  recommendedCardId: string;
  recommendedSlotId: string;
  parryCommand: string;
}

const SECTOR_ENDPOINTS: Record<
  'A' | 'B' | 'C' | 'CORE',
  { ip: string; port: number; service: string }
> = {
  A: { ip: '10.10.1.10', port: 80, service: 'http' },
  B: { ip: '10.10.2.20', port: 22, service: 'ssh' },
  C: { ip: '10.10.3.30', port: 3306, service: 'mysql' },
  CORE: { ip: '10.10.99.1', port: 445, service: 'smb' },
};

export function resolveSlotForSector(
  mapId: MapId,
  sector: 'A' | 'B' | 'C' | 'CORE',
): { id: string; deviceLabel: string } {
  const mapDef = MAP_DEFINITIONS[mapId];
  const direct =
    sector === 'CORE'
      ? mapDef.slots.find((s) => s.zone === 'core')
      : mapDef.slots.find((s) => s.zone === sector);
  const fallback = mapDef.slots[0] ?? { id: 's1', deviceLabel: 'Périmètre' };
  const chosen = direct ?? fallback;
  return { id: chosen.id, deviceLabel: chosen.deviceLabel };
}

export function buildAttackVectorTelemetry(params: {
  cardId: string;
  sector: 'A' | 'B' | 'C' | 'CORE';
  mapId: MapId;
  sourceIp: string;
  pid: number;
  customCommand?: string;
}): AttackVectorTelemetry {
  const { cardId, sector, mapId, sourceIp, pid, customCommand } = params;
  const endpoint = SECTOR_ENDPOINTS[sector];
  const slot = resolveSlotForSector(mapId, sector);

  let targetPort = endpoint.port;
  let targetService = endpoint.service;
  let commandLine = customCommand?.trim() ?? '';
  let recommendedCardId = 'def_firewall';
  let parryCommand = `iptables -A INPUT -s ${sourceIp} -j DROP`;

  switch (cardId) {
    case 'atk_scan':
      commandLine = commandLine || `nmap -sV -p 22,80,445,3306 ${endpoint.ip}`;
      recommendedCardId = 'def_firewall';
      parryCommand = `iptables -A INPUT -s ${sourceIp} -j DROP`;
      break;
    case 'atk_phishing':
      targetPort = 25;
      targetService = 'smtp/mail';
      commandLine = commandLine || `smtp-lure --to staff@${endpoint.ip} --spoof rssi (T1566)`;
      recommendedCardId = 'def_training';
      parryCommand = `patch mail`;
      break;
    case 'atk_bruteforce':
      targetPort = 22;
      targetService = 'ssh';
      commandLine = commandLine || `hydra -l admin -P rockyou.txt ${endpoint.ip} ssh`;
      recommendedCardId = 'def_mfa';
      parryCommand = `patch ssh`;
      break;
    case 'atk_malware':
      commandLine = commandLine || `exploit ${sector} trojan_dropper`;
      recommendedCardId = 'def_edr';
      parryCommand = `kill -9 ${pid}`;
      break;
    case 'atk_powershell':
      commandLine = commandLine || `exploit ${sector} powershell -enc JABjAGwAaQBlAG4AdAA=`;
      recommendedCardId = 'def_edr';
      parryCommand = `kill -9 ${pid}`;
      break;
    case 'atk_sqli':
      targetPort = 80;
      targetService = 'http';
      commandLine = commandLine || `sqlmap -u "http://${endpoint.ip}/item?id=1" --dbs`;
      recommendedCardId = 'def_waf';
      parryCommand = `patch http`;
      break;
    case 'atk_masquerade':
      commandLine = commandLine || `exploit ${sector} /tmp/.svchost_spoof`;
      recommendedCardId = 'def_edr';
      parryCommand = `kill -9 ${pid}`;
      break;
    case 'atk_ddos':
      targetPort = 80;
      targetService = 'http';
      commandLine = commandLine || `curl -s http://${endpoint.ip}/api --rate 10000/s`;
      recommendedCardId = 'def_firewall';
      parryCommand = `iptables -A INPUT -s ${sourceIp} -j DROP`;
      break;
    case 'atk_cred_dump':
      targetPort = 445;
      targetService = 'lsass/smb';
      commandLine = commandLine || `exploit ${sector} lsass_dump --sam`;
      recommendedCardId = 'def_pam';
      parryCommand = `kill -9 ${pid}`;
      break;
    case 'atk_pivot':
      targetPort = 22;
      targetService = 'ssh-tunnel';
      commandLine = commandLine || `pivot ${sector === 'CORE' ? 'B CORE' : `A ${sector}`}`;
      recommendedCardId = 'def_vlan';
      parryCommand = `vlan-isolate ${sector}`;
      break;
    case 'atk_c2':
      targetPort = 53;
      targetService = 'udp/dns-c2';
      commandLine = commandLine || `exfil ${sector} --dns`;
      recommendedCardId = 'def_ids';
      parryCommand = `iptables -A INPUT -s ${sourceIp} -j DROP`;
      break;
    case 'atk_ransomware':
      targetPort = 445;
      targetService = 'smb';
      commandLine = commandLine || `exploit ${sector} smb_crypt --all`;
      recommendedCardId = 'def_vlan';
      parryCommand = `vlan-isolate ${sector}`;
      break;
    default:
      commandLine = commandLine || `exploit ${sector} ${targetService}`;
      recommendedCardId = 'def_firewall';
      parryCommand = `iptables -A INPUT -s ${sourceIp} -j DROP`;
  }

  const targetAccess = `${endpoint.ip}:${targetPort} (${targetService} · ${slot.deviceLabel} ${slot.id.toUpperCase()})`;

  return {
    commandLine,
    targetIp: endpoint.ip,
    targetPort,
    targetService,
    targetAccess,
    recommendedCardId,
    recommendedSlotId: slot.id,
    parryCommand,
  };
}
