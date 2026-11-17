import { describe, expect, it } from 'vitest';
import { applyPayout, payoutForDelivered, payoutForExpired, tipFor, type EconomyConfig } from '@/rules/economy';
import { isExpired, startPatience, tickPatience } from '@/rules/patience';

const cfg: EconomyConfig = { orderReward: 12, maxTip: 8, latePenalty: 5 };

describe('patience + economy', () => {
  it('full tip when delivered instantly', () => {
    const p = startPatience(90);
    expect(tipFor(p, cfg)).toBe(8);
    expect(payoutForDelivered(p, cfg).total).toBe(20);
  });

  it('half tip at half patience', () => {
    const p = tickPatience(startPatience(90), 45);
    expect(tipFor(p, cfg)).toBe(4);
  });

  it('no tip right before the customer leaves, but still the base reward', () => {
    const p = tickPatience(startPatience(90), 89.9);
    expect(tipFor(p, cfg)).toBe(0);
    expect(payoutForDelivered(p, cfg).total).toBe(12);
  });

  it('expired order: penalty, unhappy customer, wallet never below zero', () => {
    const p = tickPatience(startPatience(60), 61);
    expect(isExpired(p)).toBe(true);
    const payout = payoutForExpired(cfg);
    expect(payout.happy).toBe(false);
    expect(applyPayout(0, payout)).toBe(0);
    expect(applyPayout(20, payout)).toBe(15);
  });
});

describe('shift ledger', () => {
  it('adds up orders, tips and penalties; a bad shift never goes below zero', async () => {
    const { emptyLedger, ledgerTotal, record } = await import('@/rules/economy');
    let l = record(emptyLedger(), payoutForDelivered(startPatience(90), cfg));
    l = record(l, payoutForExpired(cfg));
    expect(l).toEqual({ orders: 12, tips: 8, penalties: 5, fees: 0 });
    expect(ledgerTotal(l)).toBe(15);
    expect(ledgerTotal(record(emptyLedger(), payoutForExpired(cfg)))).toBe(0);
  });
});
