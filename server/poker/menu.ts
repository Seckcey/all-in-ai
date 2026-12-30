import type { MenuItem, Seat } from '../../shared/protocol.ts';
import type { Hand } from './hand.ts';

/**
 * Turn the legal moves into a short menu with concrete bet sizes. Every item is legal by
 * construction, and the engine checks the chosen one again when it is played.
 */
export function buildMenu(hand: Hand): MenuItem[] {
  const seat = hand.toAct;
  if (seat === null) return [];
  const legal = hand.legal(seat);
  const rival: Seat = seat === 0 ? 1 : 0;
  const items: MenuItem[] = [];

  if (legal.canFold) items.push({ id: 'fold', label: 'Fold', action: { kind: 'fold' } });
  if (legal.canCheck) items.push({ id: 'check', label: 'Check', action: { kind: 'check' } });
  if (legal.call > 0) {
    const allIn = legal.call === hand.stacks[seat];
    items.push({ id: `call_${legal.call}`, label: allIn ? `Call ${legal.call}, all-in` : `Call ${legal.call}`, action: { kind: 'call' } });
  }

  if (legal.raise) {
    const { min, max } = legal.raise;
    const level = Math.max(hand.bets[0], hand.bets[1]);
    const kind = level === 0 ? 'bet' : 'raise';
    const verb = kind === 'bet' ? 'Bet' : 'Raise to';
    const potAfterCall = hand.pot + legal.call;
    const opening = hand.street === 'preflop' && level <= hand.blinds[1];
    const wanted = opening
      ? [min, level * 3]
      : [level + Math.round(potAfterCall / 2), level + potAfterCall];

    const sizes = new Set<number>();
    for (const size of wanted) {
      const to = Math.max(min, size);
      // Betting nearly everything is just an awkward all-in, so leave that to the all-in item.
      if (to < max * 0.9) sizes.add(to);
    }
    for (const to of [...sizes].sort((a, b) => a - b)) {
      items.push({ id: `${kind}_${kind === 'raise' ? 'to_' : ''}${to}`, label: `${verb} ${to}`, action: { kind, to } });
    }
    // Shoving more than the rival can call only wins the refund, so size it to what is really at stake.
    const effective = Math.min(max, hand.bets[rival] + hand.stacks[rival]);
    const to = Math.max(effective, Math.min(min, max));
    items.push({ id: `all_in_${to}`, label: `All-in for ${to}`, action: { kind, to } });
  }
  return items;
}
