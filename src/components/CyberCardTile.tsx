import React from 'react';
import {
  Activity,
  Bug,
  Cpu,
  DatabaseZap,
  Eye,
  Flame,
  GraduationCap,
  KeyRound,
  Lock,
  Network,
  Radar,
  RadioTower,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  UserCheck,
  VenetianMask,
  Waves,
  Wrench,
  Zap,
} from 'lucide-react';
import { CyberCard } from '../shared/types.ts';

interface CyberCardTileProps {
  card: CyberCard;
  compact?: boolean;
  selected?: boolean;
  affordable?: boolean;
  unlocked?: boolean;
  playerLevel?: number;
  playerCredits?: number;
  onClick?: () => void;
  onUnlock?: (cardId: string) => void;
}

function renderCardIcon(card: CyberCard) {
  const cls = 'w-5 h-5';
  switch (card.id) {
    case 'def_vlan':
      return <Network className={cls} />;
    case 'def_firewall':
      return <Shield className={cls} />;
    case 'def_edr':
      return <Radar className={cls} />;
    case 'def_backup':
      return <RefreshCw className={cls} />;
    case 'def_telemetry_hub':
      return <Cpu className={cls} />;
    case 'def_patch_factory':
      return <Wrench className={cls} />;
    case 'def_ids':
      return <Eye className={cls} />;
    case 'def_mfa':
      return <KeyRound className={cls} />;
    case 'def_training':
      return <GraduationCap className={cls} />;
    case 'def_pam':
      return <UserCheck className={cls} />;
    case 'def_honeypot':
      return <ShieldAlert className={cls} />;
    case 'def_waf':
      return <ShieldCheck className={cls} />;
    case 'atk_scan':
      return <Activity className={cls} />;
    case 'atk_phishing':
      return <Terminal className={cls} />;
    case 'atk_bruteforce':
      return <Zap className={cls} />;
    case 'atk_malware':
      return <Bug className={cls} />;
    case 'atk_powershell':
      return <Terminal className={cls} />;
    case 'atk_sqli':
      return <DatabaseZap className={cls} />;
    case 'atk_masquerade':
      return <VenetianMask className={cls} />;
    case 'atk_ddos':
      return <Waves className={cls} />;
    case 'atk_cred_dump':
      return <KeyRound className={cls} />;
    case 'atk_pivot':
      return <Flame className={cls} />;
    case 'atk_c2':
      return <RadioTower className={cls} />;
    default:
      return <Lock className={cls} />;
  }
}

export const CyberCardTile: React.FC<CyberCardTileProps> = ({
  card,
  compact = false,
  selected = false,
  affordable = true,
  unlocked = true,
  playerLevel = 1,
  playerCredits = 0,
  onClick,
  onUnlock,
}) => {
  const isDefense = card.role === 'DEFENSE';
  const isFactory = card.category === 'production';

  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={!affordable}
        className={`relative flex flex-col justify-between p-2.5 rounded-xl border text-left transition-transform duration-150 min-h-[84px] min-w-[74px] active:scale-[0.97] ${
          selected
            ? isFactory
              ? 'bg-amber-950/70 border-amber-400 ring-2 ring-amber-400/40 -translate-y-1'
              : isDefense
                ? 'bg-emerald-950/80 border-emerald-400 ring-2 ring-emerald-400/50 -translate-y-1'
                : 'bg-rose-950/80 border-rose-400 ring-2 ring-rose-400/50 -translate-y-1'
            : affordable
              ? 'bg-slate-900 border-slate-700 hover:border-slate-500'
              : 'bg-slate-900/50 border-slate-800 opacity-50 cursor-not-allowed'
        }`}
      >
        <div className="flex items-center justify-between gap-1 w-full">
          <span
            className={
              isFactory ? 'text-amber-400' : isDefense ? 'text-emerald-400' : 'text-rose-400'
            }
          >
            {renderCardIcon(card)}
          </span>
          <span className="font-mono text-xs font-bold tabular-nums text-amber-300">
            {card.cost}
          </span>
        </div>
        <div className="mt-1.5">
          <div className="text-xs font-semibold text-slate-100 leading-tight truncate">
            {card.shortName}
          </div>
          <div className="font-mono text-[10px] text-slate-400 truncate">
            {card.mitreId}
          </div>
        </div>
      </button>
    );
  }

  const levelMet = playerLevel >= card.requiredLevel;
  const canAffordUnlock = playerCredits >= card.unlockCost && levelMet;

  return (
    <div
      className={`flex flex-col justify-between p-4 rounded-xl border transition-colors ${
        unlocked
          ? 'bg-slate-900 border-slate-800'
          : 'bg-slate-900/50 border-slate-800/80'
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                isFactory
                  ? 'bg-amber-500/15 text-amber-400'
                  : isDefense
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-rose-500/15 text-rose-400'
              }`}
            >
              {renderCardIcon(card)}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-100 leading-snug">
                {card.name}
              </h3>
              <p className="text-xs text-slate-400">
                {isFactory ? 'Usine de flux' : isDefense ? 'Défense' : 'Attaque'} ·{' '}
                <span className="font-mono">{card.mitreId}</span>
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="font-mono text-xs font-semibold tabular-nums text-amber-300">
              {card.cost} énergie
            </div>
            <div className="text-[11px] text-slate-400">
              Niv. {card.requiredLevel}
            </div>
          </div>
        </div>

        <p className="mt-3 text-xs text-slate-300 leading-relaxed">
          {card.summary}
        </p>

        <div className="mt-2.5 pt-2.5 border-t border-slate-800/80 text-xs text-slate-400">
          <span className="font-medium text-slate-300">{card.mitreTactic} :</span>{' '}
          {card.pedagogyNote}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 pt-2">
        <div className="font-mono text-[11px] text-slate-400 tabular-nums">
          PV {card.stats.hp} · Force {card.stats.power}
        </div>
        {unlocked ? (
          <span className="text-xs font-medium text-emerald-400 whitespace-nowrap">
            Débloquée
          </span>
        ) : (
          <button
            type="button"
            disabled={!canAffordUnlock}
            onClick={() => onUnlock?.(card.id)}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              canAffordUnlock
                ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                : 'bg-slate-800 text-slate-400 cursor-not-allowed'
            }`}
          >
            {!levelMet
              ? `Niveau ${card.requiredLevel} requis`
              : `Rechercher · ${card.unlockCost} cr`}
          </button>
        )}
      </div>
    </div>
  );
};
