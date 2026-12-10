import React, { useState } from 'react';
import { Award, Shield, Swords } from 'lucide-react';
import { CYBER_CARDS, TROPHIES, getMaxModulesForLevel } from '../shared/catalog.ts';
import type { PlayerProfile } from '../shared/types.ts';
import { CyberCardTile } from './CyberCardTile.tsx';

interface ArsenalViewProps {
  profile: PlayerProfile;
  onUnlockCard: (cardId: string) => Promise<void>;
}

export const ArsenalView: React.FC<ArsenalViewProps> = ({ profile, onUnlockCard }) => {
  const [filter, setFilter] = useState<'ALL' | 'DEFENSE' | 'ATTACK'>('ALL');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const visibleCards = CYBER_CARDS.filter((c) =>
    filter === 'ALL' ? true : c.role === filter,
  );
  const unlockedCount = CYBER_CARDS.filter((c) => profile.unlockedCardIds.includes(c.id)).length;

  const handleUnlock = async (cardId: string) => {
    if (busyCardId) return;
    setBusyCardId(cardId);
    setStatusMessage(null);
    try {
      await onUnlockCard(cardId);
      setStatusMessage('Nouvelle méthode ajoutée définitivement à votre arsenal.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Recherche impossible.');
    } finally {
      setBusyCardId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-24 lg:pb-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">
            Arsenal & Encyclopédie MITRE ({unlockedCount}/{CYBER_CARDS.length})
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Débloquez de nouvelles défenses et attaques (250 cr min.) pour enrichir votre collection MITRE ATT&CK & D3FEND.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div className="font-mono tabular-nums text-amber-300 font-semibold">
            {profile.credits} crédits
          </div>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <div className="font-mono tabular-nums text-slate-300">
            Collection {unlockedCount}/{CYBER_CARDS.length}
          </div>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <div className="font-mono tabular-nums text-slate-300">
            Niv. {profile.level} ({getMaxModulesForLevel(profile.level)} modules max)
          </div>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-200">
          {statusMessage}
        </div>
      )}

      {/* Segmented filter tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setFilter('ALL')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
            filter === 'ALL'
              ? 'bg-slate-800 text-slate-100'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Toutes ({CYBER_CARDS.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('DEFENSE')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
            filter === 'DEFENSE'
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          Défense
        </button>
        <button
          type="button"
          onClick={() => setFilter('ATTACK')}
          className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
            filter === 'ATTACK'
              ? 'bg-rose-500/20 text-rose-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Swords className="w-3.5 h-3.5" />
          Attaque
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleCards.map((card) => (
          <CyberCardTile
            key={card.id}
            card={card}
            unlocked={profile.unlockedCardIds.includes(card.id)}
            playerLevel={profile.level}
            playerCredits={profile.credits}
            onUnlock={handleUnlock}
          />
        ))}
      </div>

      {/* Trophies Collection */}
      <section className="pt-4 border-t border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">
            Collection de trophées
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            {profile.trophies.length} / {TROPHIES.length} obtenus
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {TROPHIES.map((trophy) => {
            const earned = profile.trophies.includes(trophy.id);
            return (
              <div
                key={trophy.id}
                className={`flex items-start gap-3 p-4 rounded-xl border ${
                  earned
                    ? 'bg-slate-900 border-amber-500/40'
                    : 'bg-slate-900/40 border-slate-800 opacity-65'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                    earned
                      ? 'bg-amber-500/20 text-amber-400'
                      : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {trophy.title}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {trophy.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
