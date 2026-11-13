import type { Patience } from './patience';
import { fraction } from './patience';

export interface EconomyConfig {
  orderReward: number;
  maxTip: number;
  latePenalty: number;
}

export interface Payout {
  reward: number;
  tip: number;
  penalty: number;
  total: number;
  happy: boolean;
}

/** Tip scales linearly with the patience left when the dish lands on the window sill. */
export function tipFor(p: Patience, cfg: EconomyConfig): number {
  return Math.round(fraction(p) * cfg.maxTip);
}

export function payoutForDelivered(p: Patience, cfg: EconomyConfig): Payout {
  const tip = tipFor(p, cfg);
  return { reward: cfg.orderReward, tip, penalty: 0, total: cfg.orderReward + tip, happy: true };
}

/** Customer left: no reward, a small penalty, and one more unhappy customer. */
export function payoutForExpired(cfg: EconomyConfig): Payout {
  return { reward: 0, tip: 0, penalty: cfg.latePenalty, total: -cfg.latePenalty, happy: false };
}

/** Vague order accepted any dish? Rolled by the caller so tests stay deterministic. */
export function payoutForWrongDish(cfg: EconomyConfig): Payout {
  return { reward: 0, tip: 0, penalty: 0, total: 0, happy: false };
}

/** What a shift brought in, as shown on the end-of-shift screen. */
export interface Ledger {
  orders: number;
  tips: number;
  penalties: number;
}

export function emptyLedger(): Ledger {
  return { orders: 0, tips: 0, penalties: 0 };
}

export function record(ledger: Ledger, payout: Payout): Ledger {
  return { orders: ledger.orders + payout.reward, tips: ledger.tips + payout.tip, penalties: ledger.penalties + payout.penalty };
}

/** A shift never costs the player coins they already had. */
export function ledgerTotal(ledger: Ledger): number {
  return Math.max(0, ledger.orders + ledger.tips - ledger.penalties);
}

export function applyPayout(wallet: number, payout: Payout): number {
  return Math.max(0, wallet + payout.total);
}

export function canAfford(wallet: number, price: number): boolean {
  return wallet >= price;
}
