import React, { useEffect, useRef } from 'react';
import { MAP_DEFINITIONS, getCardById } from '../shared/catalog.ts';
import {
  ActiveAttackUnit,
  MapId,
  MatrixTheme,
  ObjectiveTarget,
  PlacedDefense,
  SideRole,
  SignalPulse,
} from '../shared/types.ts';

interface IsometricArenaProps {
  mapId: MapId;
  matrixTheme: MatrixTheme;
  playerSide: SideRole;
  phase: string;
  selectedCardId: string | null;
  selectedEntryId: 'N' | 'E' | 'S' | 'W';
  selectedSlotId?: string | null;
  objectives: Record<'A' | 'B' | 'C' | 'CORE', ObjectiveTarget>;
  defenses: PlacedDefense[];
  attacks: ActiveAttackUnit[];
  signals: SignalPulse[];
  onSelectSlot: (slotId: string) => void;
  onSelectEntry: (entryId: 'N' | 'E' | 'S' | 'W') => void;
}

const MATRIX_TOKENS = [
  '0x4F', 'VLAN', 'SYN', 'ACK', 'TLS', '0110', 'SSH', 'FW_OK', 'M1030', 'T1566', 'IDS', 'SOC', 'T1059',
];

export const IsometricArena: React.FC<IsometricArenaProps> = ({
  mapId,
  matrixTheme,
  playerSide,
  phase,
  selectedCardId,
  selectedEntryId,
  selectedSlotId,
  objectives,
  defenses,
  attacks,
  signals,
  onSelectSlot,
  onSelectEntry,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const stateRef = useRef({
    mapId,
    matrixTheme,
    playerSide,
    phase,
    selectedCardId,
    selectedEntryId,
    selectedSlotId,
    objectives,
    defenses,
    attacks,
    signals,
  });
  stateRef.current = {
    mapId,
    matrixTheme,
    playerSide,
    phase,
    selectedCardId,
    selectedEntryId,
    selectedSlotId,
    objectives,
    defenses,
    attacks,
    signals,
  };

  const geometryRef = useRef<{
    originX: number;
    originY: number;
    tileW: number;
    tileH: number;
  }>({ originX: 300, originY: 120, tileW: 40, tileH: 20 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth;
    let height = container.clientHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const columnsCount = 34;
    const drops = Array.from({ length: columnsCount }, (_, idx) => ({
      xFrac: (idx + 0.5) / columnsCount,
      y: Math.random() * 600,
      speed: 24 + Math.random() * 38,
      tokenIdx: Math.floor(Math.random() * MATRIX_TOKENS.length),
    }));

    const resize = () => {
      if (!container || !canvas) return;
      width = container.clientWidth;
      height = container.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let animId = 0;
    let lastTime = performance.now();

    const toIso = (gx: number, gy: number, originX: number, originY: number, tileW: number, tileH: number) => ({
      x: originX + (gx - gy) * (tileW / 2),
      y: originY + (gx + gy) * (tileH / 2),
    });

    const drawIsoPrism = (
      cx: number,
      cy: number,
      w: number,
      h: number,
      extrude: number,
      topColor: string,
      leftColor: string,
      rightColor: string,
      strokeColor: string,
    ) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - extrude - h / 2);
      ctx.lineTo(cx + w / 2, cy - extrude);
      ctx.lineTo(cx, cy - extrude + h / 2);
      ctx.lineTo(cx - w / 2, cy - extrude);
      ctx.closePath();
      ctx.fillStyle = topColor;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx - w / 2, cy - extrude);
      ctx.lineTo(cx, cy - extrude + h / 2);
      ctx.lineTo(cx, cy + h / 2);
      ctx.lineTo(cx - w / 2, cy);
      ctx.closePath();
      ctx.fillStyle = leftColor;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx + w / 2, cy - extrude);
      ctx.lineTo(cx, cy - extrude + h / 2);
      ctx.lineTo(cx, cy + h / 2);
      ctx.lineTo(cx + w / 2, cy);
      ctx.closePath();
      ctx.fillStyle = rightColor;
      ctx.fill();
      ctx.stroke();
    };

    const render = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const s = stateRef.current;
      const mapDef = MAP_DEFINITIONS[s.mapId];
      const isBlue = s.matrixTheme === 'blue';
      const themePrimary = isBlue ? '#0EA5E9' : '#10B981';
      const themeBright = isBlue ? '#38BDF8' : '#34D399';
      const themeDark = isBlue ? '#082F49' : '#064E3B';
      const themeGrid = isBlue ? 'rgba(56, 189, 248, 0.16)' : 'rgba(52, 211, 153, 0.16)';

      ctx.save();
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#070D14';
      ctx.fillRect(0, 0, width, height);

      ctx.font = '11px "JetBrains Mono", monospace';
      for (const drop of drops) {
        drop.y += drop.speed * dt;
        if (drop.y > height + 30) {
          drop.y = -20;
          drop.tokenIdx = (drop.tokenIdx + 1) % MATRIX_TOKENS.length;
        }
        const x = drop.xFrac * width;
        ctx.fillStyle = isBlue ? 'rgba(14, 165, 233, 0.17)' : 'rgba(16, 185, 129, 0.17)';
        ctx.fillText(MATRIX_TOKENS[drop.tokenIdx], x, drop.y);
      }

      const gridSize = 11;
      const availW = width * 0.92;
      const availH = height * 0.82;
      const tileW = Math.min(availW / (gridSize + 1), (availH * 2) / (gridSize + 2.4));
      const tileH = tileW * 0.5;
      const totalIsoH = (gridSize + 1) * tileH;
      const originX = width / 2;
      const originY = Math.max(36, (height - totalIsoH) / 2 + 10);

      geometryRef.current = { originX, originY, tileW, tileH };

      const topC = toIso(0, 0, originX, originY, tileW, tileH);
      const rightC = toIso(gridSize, 0, originX, originY, tileW, tileH);
      const bottomC = toIso(gridSize, gridSize, originX, originY, tileW, tileH);
      const leftC = toIso(0, gridSize, originX, originY, tileW, tileH);

      const slabDepth = Math.max(10, tileH * 0.65);
      ctx.beginPath();
      ctx.moveTo(leftC.x, leftC.y);
      ctx.lineTo(bottomC.x, bottomC.y);
      ctx.lineTo(bottomC.x, bottomC.y + slabDepth);
      ctx.lineTo(leftC.x, leftC.y + slabDepth);
      ctx.closePath();
      ctx.fillStyle = '#0B1320';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(rightC.x, rightC.y);
      ctx.lineTo(bottomC.x, bottomC.y);
      ctx.lineTo(bottomC.x, bottomC.y + slabDepth);
      ctx.lineTo(rightC.x, rightC.y + slabDepth);
      ctx.closePath();
      ctx.fillStyle = '#0F1A2B';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(topC.x, topC.y);
      ctx.lineTo(rightC.x, rightC.y);
      ctx.lineTo(bottomC.x, bottomC.y);
      ctx.lineTo(leftC.x, leftC.y);
      ctx.closePath();
      ctx.fillStyle = '#0D1724';
      ctx.fill();
      ctx.strokeStyle = themePrimary;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.strokeStyle = themeGrid;
      ctx.lineWidth = 0.8;
      for (let i = 1; i < gridSize; i++) {
        const a = toIso(i, 0, originX, originY, tileW, tileH);
        const b = toIso(i, gridSize, originX, originY, tileW, tileH);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        const c = toIso(0, i, originX, originY, tileW, tileH);
        const d = toIso(gridSize, i, originX, originY, tileW, tileH);
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }

      const c1 = toIso(4, 4, originX, originY, tileW, tileH);
      const c2 = toIso(8, 4, originX, originY, tileW, tileH);
      const c3 = toIso(8, 8, originX, originY, tileW, tileH);
      const c4 = toIso(4, 8, originX, originY, tileW, tileH);
      ctx.beginPath();
      ctx.moveTo(c1.x, c1.y);
      ctx.lineTo(c2.x, c2.y);
      ctx.lineTo(c3.x, c3.y);
      ctx.lineTo(c4.x, c4.y);
      ctx.closePath();
      ctx.fillStyle = isBlue ? 'rgba(14, 165, 233, 0.10)' : 'rgba(16, 185, 129, 0.10)';
      ctx.fill();
      ctx.strokeStyle = themeBright;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const corePt = toIso(s.objectives.CORE.gx + 0.5, s.objectives.CORE.gy + 0.5, originX, originY, tileW, tileH);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isBlue ? 'rgba(56, 189, 248, 0.25)' : 'rgba(52, 211, 153, 0.25)';
      ctx.lineWidth = 1;
      (['A', 'B', 'C'] as const).forEach((key) => {
        const obj = s.objectives[key];
        const pt = toIso(obj.gx + 0.5, obj.gy + 0.5, originX, originY, tileW, tileH);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(corePt.x, corePt.y);
        ctx.stroke();
      });
      // Mindustry resource conveyor lines from production buildings to Core
      for (const def of s.defenses) {
        if (def.cardId === 'def_telemetry_hub' || def.cardId === 'def_patch_factory') {
          const dPt = toIso(def.gx + 0.5, def.gy + 0.5, originX, originY, tileW, tileH);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
          ctx.beginPath();
          ctx.moveTo(dPt.x, dPt.y);
          ctx.lineTo(corePt.x, corePt.y);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);

      for (const wall of mapDef.walls) {
        const pt = toIso(wall.gx + 0.5, wall.gy + 0.5, originX, originY, tileW, tileH);
        drawIsoPrism(
          pt.x,
          pt.y,
          tileW * 0.72,
          tileH * 0.72,
          tileH * 0.75,
          '#334155',
          '#1E293B',
          '#0F172A',
          themePrimary,
        );
      }

      const isDefenseSelecting =
        s.playerSide === 'DEFENSE' &&
        (s.phase === 'PREP' || s.phase === 'ASSAULT' || s.phase === 'BUILDER');

      for (const slot of mapDef.slots) {
        const pt = toIso(slot.gx + 0.5, slot.gy + 0.5, originX, originY, tileW, tileH);
        const placed = s.defenses.find((d) => d.slotId === slot.id);
        const isSlotFocused = s.selectedSlotId === slot.id;

        if (!placed || isSlotFocused) {
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y - tileH * 0.4);
          ctx.lineTo(pt.x + tileW * 0.4, pt.y);
          ctx.lineTo(pt.x, pt.y + tileH * 0.4);
          ctx.lineTo(pt.x - tileW * 0.4, pt.y);
          ctx.closePath();
          ctx.fillStyle = isSlotFocused
            ? 'rgba(56, 189, 248, 0.28)'
            : isDefenseSelecting
              ? 'rgba(16, 185, 129, 0.16)'
              : 'rgba(30, 41, 59, 0.65)';
          ctx.fill();
          ctx.strokeStyle = isSlotFocused
            ? '#38BDF8'
            : isDefenseSelecting
              ? themeBright
              : 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = isSlotFocused ? 2.2 : isDefenseSelecting ? 1.6 : 1;
          ctx.stroke();

          if (!placed && isDefenseSelecting) {
            if (s.selectedCardId) {
              const pulse = 0.5 + 0.5 * Math.sin(now / 180);
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, Math.max(3, tileW * 0.1 * (0.8 + pulse * 0.4)), 0, Math.PI * 2);
              ctx.fillStyle = isSlotFocused ? '#38BDF8' : themeBright;
              ctx.fill();
            }
            if (s.phase === 'BUILDER') {
              ctx.fillStyle = isSlotFocused ? '#E0F2FE' : 'rgba(203, 213, 225, 0.85)';
              ctx.font = `600 ${Math.max(8, Math.round(tileW * 0.2))}px "JetBrains Mono", monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(slot.id.toUpperCase(), pt.x, pt.y + tileH * 0.58);
            }
          }
        }
      }

      const isAttackSelecting = s.playerSide === 'ATTACK' && s.phase === 'ASSAULT';
      for (const entry of mapDef.entries) {
        const pt = toIso(entry.gx + 0.5, entry.gy + 0.5, originX, originY, tileW, tileH);
        const isSelected = s.selectedEntryId === entry.id;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(10, tileW * 0.32), 0, Math.PI * 2);
        ctx.fillStyle = isSelected && isAttackSelecting ? 'rgba(244, 63, 94, 0.28)' : 'rgba(15, 23, 42, 0.85)';
        ctx.fill();
        ctx.strokeStyle = isSelected && isAttackSelecting ? '#FB7185' : '#F43F5E';
        ctx.lineWidth = isSelected && isAttackSelecting ? 2.4 : 1.3;
        ctx.stroke();

        ctx.fillStyle = '#FFE4E6';
        ctx.font = `700 ${Math.max(10, Math.round(tileW * 0.25))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(entry.id, pt.x, pt.y);
      }

      type Renderable = { depth: number; draw: () => void };
      const renderables: Renderable[] = [];

      (['A', 'B', 'C', 'CORE'] as const).forEach((key) => {
        const obj = s.objectives[key];
        const pt = toIso(obj.gx + 0.5, obj.gy + 0.5, originX, originY, tileW, tileH);
        const isCore = key === 'CORE';
        renderables.push({
          depth: obj.gx + obj.gy,
          draw: () => {
            const w = isCore ? tileW * 1.15 : tileW * 0.86;
            const h = isCore ? tileH * 1.15 : tileH * 0.86;
            const extrude = isCore ? tileH * 1.9 : tileH * 1.25;
            const shielded = obj.shieldUntil > Date.now();

            const topC = obj.captured ? '#7F1D1D' : isCore ? themeBright : themePrimary;
            const leftC = obj.captured ? '#450A0A' : isCore ? themePrimary : themeDark;
            const rightC = obj.captured ? '#2D0707' : '#0F172A';
            const borderC = obj.captured ? '#F43F5E' : shielded ? '#FBBF24' : '#E2E8F0';

            drawIsoPrism(pt.x, pt.y, w, h, extrude, topC, leftC, rightC, borderC);

            if (shielded && !obj.captured) {
              ctx.beginPath();
              ctx.ellipse(pt.x, pt.y - extrude * 0.5, w * 0.65, h * 1.1, 0, 0, Math.PI * 2);
              ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
              ctx.lineWidth = 1.8;
              ctx.stroke();
            }

            const badgeY = pt.y - extrude - h * 0.9;
            ctx.fillStyle = obj.captured ? '#F43F5E' : '#F8FAFC';
            ctx.font = `700 ${Math.max(10, Math.round(tileW * 0.28))}px "Outfit", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(isCore ? 'NOYAU' : key, pt.x, badgeY - 7);

            const barW = isCore ? 44 : 34;
            const pct = Math.max(0, obj.hp / obj.maxHp);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fillRect(pt.x - barW / 2, badgeY + 1, barW, 5);
            ctx.fillStyle = obj.captured ? '#F43F5E' : pct > 0.5 ? themeBright : '#F59E0B';
            ctx.fillRect(pt.x - barW / 2, badgeY + 1, barW * pct, 5);
          },
        });
      });

      for (const def of s.defenses) {
        const card = getCardById(def.cardId);
        const isFactory = card?.category === 'production';
        const pt = toIso(def.gx + 0.5, def.gy + 0.5, originX, originY, tileW, tileH);
        renderables.push({
          depth: def.gx + def.gy + 0.1,
          draw: () => {
            const stunned = def.stunnedUntil > Date.now();
            const extrude =
              def.cardId === 'def_waf'
                ? tileH * 1.25
                : def.cardId === 'def_vlan'
                  ? tileH * 0.8
                  : isFactory
                    ? tileH * 1.15
                    : tileH * 1.05;
            const topColor = stunned ? '#F59E0B' : isFactory ? '#FBBF24' : themeBright;
            const leftColor = isFactory ? '#D97706' : themePrimary;
            const rightColor = isFactory ? '#78350F' : themeDark;

            drawIsoPrism(
              pt.x,
              pt.y,
              tileW * 0.68,
              tileH * 0.68,
              extrude,
              topColor,
              leftColor,
              rightColor,
              '#E2E8F0',
            );

            const topY = pt.y - extrude - tileH * 0.65;
            ctx.fillStyle = isFactory ? '#FDE68A' : '#E2E8F0';
            ctx.font = `600 ${Math.max(9, Math.round(tileW * 0.21))}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            const lvlSuffix = def.levelBoost > 0 ? ` N${def.levelBoost + 1}` : '';
            ctx.fillText(`${card?.shortName ?? 'DEF'}${lvlSuffix}`, pt.x, topY - 4);

            const barW = 28;
            const pct = Math.max(0, def.hp / def.maxHp);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fillRect(pt.x - barW / 2, topY, barW, 4);
            ctx.fillStyle = stunned ? '#F59E0B' : isFactory ? '#FBBF24' : themeBright;
            ctx.fillRect(pt.x - barW / 2, topY, barW * pct, 4);
          },
        });
      }

      for (const atk of s.attacks) {
        const card = getCardById(atk.cardId);
        const pt = toIso(atk.gx + 0.5, atk.gy + 0.5, originX, originY, tileW, tileH);
        renderables.push({
          depth: atk.gx + atk.gy + 0.2,
          draw: () => {
            const r = Math.max(7, tileW * 0.23);
            const bob = Math.sin(now / 140 + atk.gx) * 2;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y - r * 0.8 + bob, r, 0, Math.PI * 2);
            ctx.fillStyle = atk.trappedUntil > Date.now() ? '#F59E0B' : '#F43F5E';
            ctx.fill();
            ctx.strokeStyle = '#FFE4E6';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            ctx.fillStyle = '#FFE4E6';
            ctx.font = `700 ${Math.max(8, Math.round(tileW * 0.19))}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.fillText(card?.shortName ?? 'ATK', pt.x, pt.y - r * 2.1 + bob);

            const barW = 24;
            const pct = Math.max(0, atk.hp / atk.maxHp);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fillRect(pt.x - barW / 2, pt.y - r * 1.7 + bob, barW, 3.5);
            ctx.fillStyle = '#FB7185';
            ctx.fillRect(pt.x - barW / 2, pt.y - r * 1.7 + bob, barW * pct, 3.5);
          },
        });
      }

      renderables.sort((a, b) => a.depth - b.depth);
      for (const item of renderables) {
        item.draw();
      }

      for (const sig of s.signals) {
        const fromPt = toIso(sig.fromGx + 0.5, sig.fromGy + 0.5, originX, originY, tileW, tileH);
        const toPt = toIso(sig.toGx + 0.5, sig.toGy + 0.5, originX, originY, tileW, tileH);
        const age = Math.min(1, (Date.now() - sig.createdAt) / 700);
        const alpha = Math.max(0, 1 - age);

        ctx.beginPath();
        ctx.moveTo(fromPt.x, fromPt.y - 10);
        ctx.lineTo(toPt.x, toPt.y - 10);
        if (sig.kind === 'defense_beam') {
          ctx.strokeStyle = isBlue ? `rgba(56, 189, 248, ${alpha})` : `rgba(52, 211, 153, ${alpha})`;
          ctx.lineWidth = 2.2;
        } else if (sig.kind === 'alert_signal') {
          ctx.strokeStyle = `rgba(251, 191, 36, ${alpha})`;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 3]);
        } else if (sig.kind === 'resource_flow') {
          ctx.strokeStyle = `rgba(251, 191, 36, ${alpha})`;
          ctx.lineWidth = 2.4;
        } else if (sig.kind === 'recovery') {
          ctx.strokeStyle = `rgba(16, 185, 129, ${alpha})`;
          ctx.lineWidth = 2.6;
        } else {
          ctx.strokeStyle = `rgba(244, 63, 94, ${alpha})`;
          ctx.lineWidth = 2;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const { originX, originY, tileW, tileH } = geometryRef.current;
    const mapDef = MAP_DEFINITIONS[mapId];

    if (playerSide === 'ATTACK') {
      let bestEntry: 'N' | 'E' | 'S' | 'W' | null = null;
      let bestDist = 44;
      for (const entry of mapDef.entries) {
        const sx = originX + (entry.gx + 0.5 - (entry.gy + 0.5)) * (tileW / 2);
        const sy = originY + (entry.gx + 0.5 + (entry.gy + 0.5)) * (tileH / 2);
        const d = Math.hypot(px - sx, py - sy);
        if (d < bestDist) {
          bestDist = d;
          bestEntry = entry.id;
        }
      }
      if (bestEntry) {
        onSelectEntry(bestEntry);
        return;
      }
    }

    if (playerSide === 'DEFENSE') {
      let bestSlot: string | null = null;
      let bestDist = 48;
      for (const slot of mapDef.slots) {
        const sx = originX + (slot.gx + 0.5 - (slot.gy + 0.5)) * (tileW / 2);
        const sy = originY + (slot.gx + 0.5 + (slot.gy + 0.5)) * (tileH / 2);
        const hasBuilding = defenses.some((d) => d.slotId === slot.id);
        const baseDist = Math.hypot(px - sx, py - sy);
        const bodyDist = hasBuilding
          ? Math.hypot(px - sx, py - (sy - tileH * 0.65))
          : baseDist;
        const d = Math.min(baseDist, bodyDist);
        if (d < bestDist) {
          bestDist = d;
          bestSlot = slot.id;
        }
      }
      if (bestSlot) {
        onSelectSlot(bestSlot);
      }
    }
  };

  return (
    <div ref={containerRef} className="relative w-full h-full min-h-[300px] select-none overflow-hidden rounded-2xl border border-slate-800 bg-[#070D14]">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        className="w-full h-full block touch-manipulation cursor-crosshair"
      />
    </div>
  );
};
