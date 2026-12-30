import * as THREE from 'three';
import { rankOf, type Card } from '../../../shared/cards.ts';
import { cardSheet, cellOf, SHEET } from '../art/cards.ts';
import { block, roundedOutline, toShape } from './shapes.ts';
import { CARD } from './room.ts';

/** A place a card can be: where, how it is turned, and how big. */
export interface Placement { at: THREE.Vector3; turn: THREE.Quaternion; size: number }

export const mixPlacement = (a: Placement, b: Placement, t: number, arc = 0): Placement => ({
  at: a.at.clone().lerp(b.at, t).add(new THREE.Vector3(0, Math.sin(Math.PI * t) * arc, 0)),
  turn: a.turn.clone().slerp(b.turn, t), size: a.size + (b.size - a.size) * t,
});

let material: THREE.MeshStandardMaterial | null = null;
const stock = (detail: number): THREE.MeshStandardMaterial => {
  if (material) return material;
  const map = new THREE.CanvasTexture(cardSheet(detail));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  // A touch of glow keeps faces legible when the carriage is dim.
  return (material = new THREE.MeshStandardMaterial({ map, roughness: 0.5, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0.1 }));
};

function sheetFace(card: Card | null): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(toShape(roundedOutline(CARD.w, CARD.h, 0.011, 0, 0, 5)));
  cut(g, card);
  return g;
}

function cut(g: THREE.BufferGeometry, card: Card | null): void {
  const { column, row } = cellOf(card), p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, (column + p.getX(i) / CARD.w + 0.5) / SHEET.columns, 1 - (row + 0.5 - p.getY(i) / CARD.h) / SHEET.rows);
  }
  uv.needsUpdate = true;
}

/** A playing card, origin at its centre, face towards +Z. */
export class CardProp {
  readonly group = new THREE.Group();
  private readonly front: THREE.Mesh;
  private shown: Card | null | undefined;

  constructor(detail: number) {
    this.front = new THREE.Mesh(sheetFace(null), stock(detail));
    const back = new THREE.Mesh(sheetFace(null), stock(detail));
    back.rotation.y = Math.PI;
    this.front.position.z = 0.0007;
    back.position.z = -0.0007;
    for (const m of [this.front, back]) { m.castShadow = m.receiveShadow = true; }
    this.group.add(this.front, back);
    this.group.visible = false;
  }

  show(card: Card | null, p: Placement): void {
    if (card !== this.shown) { cut(this.front.geometry, card); this.shown = card; }
    this.group.visible = p.size > 0.01;
    this.group.position.copy(p.at);
    this.group.quaternion.copy(p.turn);
    this.group.scale.setScalar(p.size);
  }

  hide(): void { this.group.visible = false; }
}

/** The undealt deck and the dealer button. */
export function deckProp(detail: number): THREE.Group {
  const group = new THREE.Group();
  const h = 0.03;
  const pile = new THREE.Mesh(block(CARD.w * 0.72, CARD.h * 0.72, h, 0.003).rotateX(-Math.PI / 2).translate(0, h / 2, 0), new THREE.MeshStandardMaterial({ color: '#efe6d2', roughness: 0.7 }));
  const top = new THREE.Mesh(sheetFace(null), stock(detail));
  top.scale.setScalar(0.72);
  top.rotation.x = -Math.PI / 2;
  top.position.y = h + 0.0006;
  for (const m of [pile, top]) { m.castShadow = m.receiveShadow = true; }
  group.add(pile, top);
  return group;
}

export const byRank = (a: Card, b: Card): number => rankOf(b) - rankOf(a);
