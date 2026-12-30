import { fullDeck, isRed, rankLabel, type Card } from '../../../shared/cards.ts';
import { PAINT } from './palette.ts';

/** Card faces are drawn once into a sheet that both the 3D table and the page cut their cards from. */
export const SHEET = { columns: 9, rows: 6 };
const CELL = { w: 224, h: 314 };
const DECK = fullDeck();
const BACK = 52;

export const cellOf = (card: Card | null): { column: number; row: number } => {
  const i = card === null ? BACK : DECK.indexOf(card);
  return { column: i % SHEET.columns, row: Math.floor(i / SHEET.columns) };
};

type G = CanvasRenderingContext2D;

/** Suit shapes drawn to fill a box of side `s` centred on the origin. */
export function pip(g: G, suit: string, x: number, y: number, s: number): void {
  const r = s / 2;
  g.save();
  g.translate(x, y);
  g.beginPath();
  if (suit === 'd') {
    g.moveTo(0, -r);
    g.bezierCurveTo(r * 0.24, -r * 0.5, r * 0.5, -r * 0.2, r * 0.8, 0);
    g.bezierCurveTo(r * 0.5, r * 0.2, r * 0.24, r * 0.5, 0, r);
    g.bezierCurveTo(-r * 0.24, r * 0.5, -r * 0.5, r * 0.2, -r * 0.8, 0);
    g.bezierCurveTo(-r * 0.5, -r * 0.2, -r * 0.24, -r * 0.5, 0, -r);
  } else if (suit === 'h' || suit === 's') {
    if (suit === 's') g.rotate(Math.PI);
    const lift = suit === 's' ? r * 0.12 : 0;
    g.moveTo(0, r * 0.96 - lift * 0);
    g.bezierCurveTo(-r * 0.2, r * 0.55, -r * 0.98, r * 0.18, -r * 0.98, -r * 0.36);
    g.bezierCurveTo(-r * 0.98, -r * 0.78, -r * 0.66, -r * 0.96, -r * 0.42, -r * 0.96);
    g.bezierCurveTo(-r * 0.18, -r * 0.96, -r * 0.04, -r * 0.8, 0, -r * 0.62);
    g.bezierCurveTo(r * 0.04, -r * 0.8, r * 0.18, -r * 0.96, r * 0.42, -r * 0.96);
    g.bezierCurveTo(r * 0.66, -r * 0.96, r * 0.98, -r * 0.78, r * 0.98, -r * 0.36);
    g.bezierCurveTo(r * 0.98, r * 0.18, r * 0.2, r * 0.55, 0, r * 0.96);
  } else {
    for (const [cx, cy] of [[0, -r * 0.48], [-r * 0.49, r * 0.18], [r * 0.49, r * 0.18]]) { g.moveTo(cx + r * 0.46, cy); g.arc(cx, cy, r * 0.46, 0, Math.PI * 2); }
    g.rect(-r * 0.2, -r * 0.2, r * 0.4, r * 0.5);
  }
  g.fill();
  if (suit === 's' || suit === 'c') {
    if (suit === 's') g.rotate(Math.PI);
    g.beginPath();
    g.moveTo(-r * 0.07, r * 0.1);
    g.quadraticCurveTo(-r * 0.06, r * 0.72, -r * 0.4, r * 0.98);
    g.lineTo(r * 0.4, r * 0.98);
    g.quadraticCurveTo(r * 0.06, r * 0.72, r * 0.07, r * 0.1);
    g.fill();
  }
  g.restore();
}

/** The court cards are the train's staff: porter, lady in the sleeping car, and conductor. */
function court(g: G, rank: string, x: number, y: number, s: number, main: string, other: string): void {
  g.save();
  g.translate(x, y);
  g.scale(s / 100, s / 100);
  const skin = '#eebf94';
  const fill = (colour: string, draw: () => void) => { g.fillStyle = colour; g.beginPath(); draw(); g.fill(); };
  // Shoulders and collar.
  fill(main, () => { g.moveTo(-46, 64); g.quadraticCurveTo(-44, 26, -14, 22); g.lineTo(14, 22); g.quadraticCurveTo(44, 26, 46, 64); });
  if (rank === 'Q') fill(PAINT.ivory, () => { g.moveTo(-24, 24); g.quadraticCurveTo(0, 48, 24, 24); g.lineTo(16, 18); g.lineTo(-16, 18); });
  else {
    fill(PAINT.ivory, () => { g.moveTo(-10, 20); g.lineTo(0, 42); g.lineTo(10, 20); });
    for (const by of [40, 52]) for (const bx of [-13, 13]) fill('#d9a441', () => g.arc(bx, by + 4, 3.4, 0, 7));
  }
  fill(skin, () => { g.roundRect(-8, 6, 16, 20, 5); });
  fill(skin, () => { g.ellipse(0, -10, 19, 24, 0, 0, 7); });
  if (rank === 'Q') {
    fill(other, () => { g.moveTo(-27, 2); g.bezierCurveTo(-34, -56, 34, -56, 27, 2); g.bezierCurveTo(18, -14, -8, -18, -27, 2); });
    fill('#d9a441', () => { g.moveTo(-28, -8); g.bezierCurveTo(-12, -28, 14, -26, 27, -8); g.lineTo(27, -1); g.bezierCurveTo(14, -18, -10, -20, -27, 0); });
    fill('#d8432a', () => g.ellipse(0, 5, 5, 2.8, 0, 0, 7));
  } else if (rank === 'K') {
    fill(main, () => { g.moveTo(-30, -26); g.quadraticCurveTo(-32, -48, 0, -50); g.quadraticCurveTo(32, -48, 30, -26); });
    fill('#1b211f', () => { g.moveTo(-24, -26); g.quadraticCurveTo(0, -36, 24, -26); g.quadraticCurveTo(18, -15, 0, -16); g.quadraticCurveTo(-18, -15, -24, -26); });
    fill('#d9a441', () => g.arc(0, -38, 5, 0, 7));
    fill('#8a8478', () => { g.moveTo(0, -2); g.bezierCurveTo(9, -5, 17, 0, 25, -5); g.bezierCurveTo(20, 8, 8, 9, 0, 4); g.bezierCurveTo(-8, 9, -20, 8, -25, -5); g.bezierCurveTo(-17, 0, -9, -5, 0, -2); });
  } else {
    fill(other, () => g.roundRect(-18, -50, 36, 22, 4));
    fill('#d9a441', () => g.rect(-18, -34, 36, 5));
    g.strokeStyle = PAINT.ink; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-19, -28); g.quadraticCurveTo(-20, 12, 0, 15); g.stroke();
    fill('#d8432a', () => g.ellipse(0, 4, 4, 2, 0, 0, 7));
  }
  if (rank !== 'Q') for (const ex of [-7, 7]) fill(PAINT.ink, () => g.arc(ex, -13, 2.2, 0, 7));
  else for (const ex of [-7, 7]) { g.strokeStyle = PAINT.ink; g.lineWidth = 2; g.beginPath(); g.arc(ex, -10, 4, 0.2, Math.PI - 0.2); g.stroke(); }
  g.restore();
}

function face(g: G, card: Card, w: number, h: number): void {
  const [rank, suit] = [card[0], card[1]];
  const main = isRed(card) ? PAINT.vermilion : PAINT.navy;
  g.fillStyle = PAINT.ivory;
  g.fillRect(0, 0, w, h);
  g.fillStyle = main;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const label = rankLabel(card);
  g.save();
  g.translate(w * 0.3, h * 0.415);
  g.font = `800 ${h * 0.42}px "Besley Variable", serif`;
  if (label.length > 1) { g.translate(w * 0.05, 0); g.scale(0.68, 1); }
  g.fillText(label, 0, 0);
  g.restore();
  pip(g, suit, w * 0.27, h * 0.56, w * 0.27);
  if ('JQK'.includes(rank)) court(g, rank, w * 0.66, h * 0.735, w * 0.62, main, isRed(card) ? PAINT.navy : PAINT.vermilion);
  else pip(g, suit, w * 0.665, h * 0.755, w * 0.52);
  g.strokeStyle = main;
  g.globalAlpha = 0.22;
  g.lineWidth = w * 0.009;
  g.beginPath();
  g.roundRect(w * 0.045, w * 0.045, w * 0.91, h - w * 0.09, w * 0.06);
  g.stroke();
  g.globalAlpha = 1;
}

function back(g: G, w: number, h: number): void {
  g.fillStyle = PAINT.ivory;
  g.fillRect(0, 0, w, h);
  g.save();
  g.beginPath();
  g.roundRect(w * 0.07, w * 0.07, w * 0.86, h - w * 0.14, w * 0.045);
  g.clip();
  g.fillStyle = '#b8341f';
  g.fillRect(0, 0, w, h);
  // Elongated diamonds, alternating solid and ringed.
  const dx = w * 0.143, dy = h * 0.128;
  for (let j = -1; j < 10; j++)
    for (let i = -1; i < 9; i++) {
      const x = i * dx + (j % 2 ? dx / 2 : 0) + w * 0.035, y = j * dy * 0.98 + h * 0.012;
      const lozenge = (k: number) => { g.beginPath(); g.moveTo(x, y - dy * k); g.lineTo(x + (dx / 2) * k * 0.96, y); g.lineTo(x, y + dy * k); g.lineTo(x - (dx / 2) * k * 0.96, y); g.closePath(); };
      g.fillStyle = (i + j) % 3 === 0 ? '#e9b04a' : PAINT.ivory;
      lozenge(0.86); g.fill();
      g.fillStyle = (i + j) % 3 === 0 ? '#7c1d14' : '#b8341f';
      lozenge(0.5); g.fill();
    }
  g.restore();
  // A round window with a train running through it.
  g.save();
  g.translate(w / 2, h / 2);
  g.fillStyle = PAINT.ivory; g.beginPath(); g.arc(0, 0, w * 0.265, 0, 7); g.fill();
  g.fillStyle = PAINT.navy; g.beginPath(); g.arc(0, 0, w * 0.235, 0, 7); g.fill();
  g.beginPath(); g.arc(0, 0, w * 0.235, 0, 7); g.clip();
  g.fillStyle = '#e9b04a'; g.beginPath(); g.arc(w * 0.07, -w * 0.08, w * 0.05, 0, 7); g.fill();
  g.fillStyle = PAINT.ivory;
  g.beginPath(); g.moveTo(-w * 0.3, w * 0.09); g.lineTo(-w * 0.3, -w * 0.03); g.lineTo(w * 0.02, -w * 0.03); g.quadraticCurveTo(w * 0.16, -w * 0.02, w * 0.17, w * 0.09); g.fill();
  g.fillStyle = PAINT.vermilion; g.fillRect(-w * 0.3, w * 0.045, w * 0.465, w * 0.022);
  g.fillStyle = PAINT.navy;
  for (let i = 0; i < 5; i++) { g.beginPath(); g.roundRect(-w * 0.24 + i * w * 0.062, -w * 0.008, w * 0.04, w * 0.034, w * 0.01); g.fill(); }
  g.restore();
}

let sheet: HTMLCanvasElement | null = null;

/** Needs the fonts to have loaded. */
export function cardSheet(scale = 1): HTMLCanvasElement {
  if (sheet) return sheet;
  const c = document.createElement('canvas');
  const w = Math.round(CELL.w * scale), h = Math.round(CELL.h * scale);
  c.width = w * SHEET.columns;
  c.height = h * SHEET.rows;
  const g = c.getContext('2d')!;
  for (let i = 0; i <= DECK.length; i++) {
    g.save();
    g.translate((i % SHEET.columns) * w, Math.floor(i / SHEET.columns) * h);
    g.beginPath(); g.rect(0, 0, w, h); g.clip();
    if (i < DECK.length) face(g, DECK[i], w, h); else back(g, w, h);
    g.restore();
  }
  return (sheet = c);
}
