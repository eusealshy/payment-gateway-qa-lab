import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INITIAL_USER_BALANCE_CENTS,
  computeInvariant,
  createLedgerState,
  processPayment,
  reconcilePending,
} from '../src/engine.mjs';

test('01. Normal Web2 Card settlement debits user, credits merchant net, and preserves invariant', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 10000,
    gatewayId: 'card',
    faultMode: 'normal',
    idempotencyKey: 'k_card_1',
  });

  assert.equal(res.transaction.status, 'SETTLED');
  assert.equal(res.transaction.feeCents, 290);
  assert.equal(res.transaction.netCents, 9710);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS - 10000);
  assert.equal(res.invariant.balanced, true);
  assert.equal(res.invariant.deltaCents, 0);
});

test('02. Normal Web3 USDC Polygon settlement applies 0.15% fee accurately', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 20000,
    gatewayId: 'usdc_polygon',
    faultMode: 'normal',
    idempotencyKey: 'k_usdc_1',
  });

  assert.equal(res.transaction.status, 'SETTLED');
  assert.equal(res.transaction.feeCents, 30);
  assert.equal(res.transaction.netCents, 19970);
  assert.equal(res.invariant.balanced, true);
});

test('03. Duplicate webhook with identical idempotency key blocks double debit', () => {
  const state = createLedgerState();
  processPayment(state, {
    amountCents: 15000,
    gatewayId: 'pix',
    faultMode: 'normal',
    idempotencyKey: 'k_dup_1',
  });
  const availableAfterFirst = state.userAvailableCents;

  const replay = processPayment(state, {
    amountCents: 15000,
    gatewayId: 'pix',
    faultMode: 'normal',
    idempotencyKey: 'k_dup_1',
  });

  assert.equal(replay.transaction.status, 'DUPLICATE_BLOCKED');
  assert.equal(state.userAvailableCents, availableAfterFirst);
  assert.equal(state.qaChecks.idempotency_replay, true);
  assert.equal(replay.invariant.balanced, true);
});

test('04. Duplicate webhook fault mode settles once and blocks immediate replay automatically', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 5000,
    gatewayId: 'card',
    faultMode: 'duplicate_webhook',
    idempotencyKey: 'k_dup_auto',
  });

  assert.equal(res.transaction.status, 'DUPLICATE_BLOCKED');
  assert.equal(state.transactions.length, 2);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS - 5000);
  assert.equal(res.invariant.balanced, true);
});

test('05. Gateway 504 timeout moves funds to escrow without losing money', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 12000,
    gatewayId: 'pix',
    faultMode: 'timeout',
    idempotencyKey: 'k_timeout_1',
  });

  assert.equal(res.transaction.status, 'PENDING');
  assert.equal(res.webhook.httpStatus, 504);
  assert.equal(state.escrowPendingCents, 12000);
  assert.equal(state.merchantSettledCents, 0);
  assert.equal(res.invariant.balanced, true);
});

test('06. Reconciling pending timeout as SETTLED releases escrow to merchant + fee', () => {
  const state = createLedgerState();
  const pending = processPayment(state, {
    amountCents: 10000,
    gatewayId: 'pix',
    faultMode: 'timeout',
    idempotencyKey: 'k_timeout_settle',
  });

  const settled = reconcilePending(state, pending.transaction.id, 'settle');
  assert.equal(settled.transaction.status, 'SETTLED');
  assert.equal(settled.webhook.event, 'payment.settled');
  assert.equal(state.webhooks[0].event, 'payment.settled');
  assert.equal(state.escrowPendingCents, 0);
  assert.equal(state.merchantSettledCents, 9950);
  assert.equal(state.feeCollectedCents, 50);
  assert.equal(settled.invariant.balanced, true);
});

test('07. Reconciling pending timeout as REFUNDED returns 100% of escrow to user', () => {
  const state = createLedgerState();
  const pending = processPayment(state, {
    amountCents: 10000,
    gatewayId: 'card',
    faultMode: 'timeout',
    idempotencyKey: 'k_timeout_refund',
  });

  const refunded = reconcilePending(state, pending.transaction.id, 'refund');
  assert.equal(refunded.transaction.status, 'REFUNDED');
  assert.equal(refunded.webhook.event, 'payment.refunded');
  assert.equal(state.webhooks[0].event, 'payment.refunded');
  assert.equal(state.escrowPendingCents, 0);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS);
  assert.equal(refunded.invariant.balanced, true);
});

test('08. Invalid HMAC signature returns HTTP 401 and does not modify balances', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 25000,
    gatewayId: 'card',
    faultMode: 'invalid_signature',
    idempotencyKey: 'k_hmac_1',
  });

  assert.equal(res.transaction.status, 'REJECTED_AUTH');
  assert.equal(res.webhook.httpStatus, 401);
  assert.equal(res.webhook.signatureValid, false);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS);
  assert.equal(res.invariant.balanced, true);
});

test('09. Order exceeding user available balance is rejected with HTTP 402', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: INITIAL_USER_BALANCE_CENTS + 100,
    gatewayId: 'usdc_base',
    faultMode: 'normal',
    idempotencyKey: 'k_over_1',
  });

  assert.equal(res.transaction.status, 'FAILED');
  assert.equal(res.webhook.httpStatus, 402);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS);
  assert.equal(res.invariant.balanced, true);
});

test('10. Web3 slippage exceeded reverts cleanly (HTTP 422) without debiting user', () => {
  const state = createLedgerState();
  const res = processPayment(state, {
    amountCents: 30000,
    gatewayId: 'usdc_base',
    faultMode: 'slippage',
    idempotencyKey: 'k_slip_1',
  });

  assert.equal(res.transaction.status, 'REVERTED');
  assert.equal(res.webhook.httpStatus, 422);
  assert.equal(state.userAvailableCents, INITIAL_USER_BALANCE_CENTS);
  assert.equal(res.invariant.balanced, true);
});

test('11. Rejects zero or negative order amounts', () => {
  const state = createLedgerState();
  assert.throws(
    () =>
      processPayment(state, {
        amountCents: 0,
        gatewayId: 'card',
        faultMode: 'normal',
        idempotencyKey: 'k_zero',
      }),
    /greater than zero/,
  );
});

test('12. Multi-step mixed Web2 + Web3 fault sequence passes all 6 QA checks with zero drift', () => {
  const state = createLedgerState();
  processPayment(state, { amountCents: 14900, gatewayId: 'card', faultMode: 'normal', idempotencyKey: 'm_1' });
  processPayment(state, { amountCents: 14900, gatewayId: 'card', faultMode: 'normal', idempotencyKey: 'm_1' });
  processPayment(state, { amountCents: 8900, gatewayId: 'pix', faultMode: 'timeout', idempotencyKey: 'm_2' });
  processPayment(state, { amountCents: 5000, gatewayId: 'usdc_polygon', faultMode: 'invalid_signature', idempotencyKey: 'm_3' });
  processPayment(state, { amountCents: 500000, gatewayId: 'card', faultMode: 'insufficient_funds', idempotencyKey: 'm_4' });
  processPayment(state, { amountCents: 22000, gatewayId: 'usdc_base', faultMode: 'slippage', idempotencyKey: 'm_5' });

  const invariant = computeInvariant(state);
  assert.equal(invariant.balanced, true);
  assert.equal(invariant.deltaCents, 0);
  assert.equal(Object.values(state.qaChecks).every(Boolean), true);
});

test('13. Replay with existing idempotency key AND invalid HMAC returns 401 before revealing key state', () => {
  const state = createLedgerState();
  processPayment(state, {
    amountCents: 10000,
    gatewayId: 'card',
    faultMode: 'normal',
    idempotencyKey: 'k_auth_first',
  });

  const tamperedReplay = processPayment(state, {
    amountCents: 10000,
    gatewayId: 'card',
    faultMode: 'invalid_signature',
    idempotencyKey: 'k_auth_first',
  });

  assert.equal(tamperedReplay.transaction.status, 'REJECTED_AUTH');
  assert.equal(tamperedReplay.webhook.httpStatus, 401);
  assert.equal(tamperedReplay.webhook.signatureValid, false);
  assert.equal(tamperedReplay.invariant.balanced, true);
});
