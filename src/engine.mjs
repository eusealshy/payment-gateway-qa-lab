export const INITIAL_USER_BALANCE_CENTS = 250000; // $2,500.00

export const GATEWAYS = {
  card: { id: 'card', label: 'Card Gateway (Web2)', rail: 'web2', currency: 'USD', feeBps: 290 },
  pix: { id: 'pix', label: 'Pix Instant (Web2)', rail: 'web2', currency: 'USD', feeBps: 50 },
  usdc_polygon: { id: 'usdc_polygon', label: 'USDC · Polygon (Web3)', rail: 'web3', currency: 'USDC', feeBps: 15 },
  usdc_base: { id: 'usdc_base', label: 'USDC · Base (Web3)', rail: 'web3', currency: 'USDC', feeBps: 10 },
};

export const FAULT_MODES = {
  normal: { id: 'normal', label: 'Normal settlement', httpStatus: 200 },
  timeout: { id: 'timeout', label: 'Gateway timeout (504)', httpStatus: 504 },
  duplicate_webhook: { id: 'duplicate_webhook', label: 'Duplicate webhook replay', httpStatus: 200 },
  invalid_signature: { id: 'invalid_signature', label: 'Invalid HMAC signature (401)', httpStatus: 401 },
  insufficient_funds: { id: 'insufficient_funds', label: 'Insufficient funds / balance check', httpStatus: 402 },
  slippage: { id: 'slippage', label: 'Web3 slippage exceeded (422)', httpStatus: 422 },
};

export function createLedgerState(initialCents = INITIAL_USER_BALANCE_CENTS) {
  return {
    initialCents,
    userAvailableCents: initialCents,
    escrowPendingCents: 0,
    merchantSettledCents: 0,
    feeCollectedCents: 0,
    processedIdempotencyKeys: [],
    transactions: [],
    webhooks: [],
    qaChecks: {
      normal_settlement: false,
      idempotency_replay: false,
      timeout_escrow: false,
      invalid_signature_blocked: false,
      insufficient_funds_guarded: false,
      web3_slippage_guarded: false,
    },
  };
}

export function computeInvariant(state) {
  const totalAccountedCents =
    state.userAvailableCents +
    state.escrowPendingCents +
    state.merchantSettledCents +
    state.feeCollectedCents;
  const deltaCents = totalAccountedCents - state.initialCents;
  return {
    balanced: deltaCents === 0 && state.userAvailableCents >= 0,
    totalAccountedCents,
    expectedCents: state.initialCents,
    deltaCents,
  };
}

function makeFakeSignature(id, secretValid = true) {
  const base = `${id}_hmac_sha256`;
  let hash = 0;
  for (let i = 0; i < base.length; i += 1) {
    hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  }
  const hex = hash.toString(16).padStart(8, '0');
  return secretValid ? `t=1764700000,v1=sig_${hex}9f2a` : `t=1764700000,v1=tampered_0000`;
}

export function processPayment(state, input) {
  const amountCents = Math.round(Number(input.amountCents));
  const gateway = GATEWAYS[input.gatewayId] ?? GATEWAYS.card;
  const faultMode = FAULT_MODES[input.faultMode] ? input.faultMode : 'normal';
  const idempotencyKey = String(input.idempotencyKey || `idemp_${state.transactions.length + 1}`).trim();
  const txId = `tx_${String(state.transactions.length + 1).padStart(4, '0')}`;
  const timestamp = new Date().toISOString();

  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new Error('Amount must be greater than zero.');
  }

  // 1. Authenticate webhook HMAC signature BEFORE touching idempotency or ledger state
  if (faultMode === 'invalid_signature') {
    state.qaChecks.invalid_signature_blocked = true;
    const webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId,
      event: 'payment.webhook_rejected',
      httpStatus: 401,
      signatureValid: false,
      signature: makeFakeSignature(txId, false),
      idempotencyKey,
      note: 'HMAC verification failed before idempotency check or ledger write.',
      timestamp,
    };
    state.webhooks.unshift(webhook);
    const tx = {
      id: txId,
      gatewayId: gateway.id,
      gatewayLabel: gateway.label,
      rail: gateway.rail,
      amountCents,
      feeCents: 0,
      netCents: 0,
      status: 'REJECTED_AUTH',
      faultMode,
      idempotencyKey,
      httpStatus: 401,
      reason: 'Invalid webhook HMAC signature.',
      timestamp,
    };
    state.transactions.unshift(tx);
    return { transaction: tx, webhook, invariant: computeInvariant(state) };
  }

  // 2. Idempotency guard: prevent double-charge on repeated authenticated key
  const alreadyProcessed = state.processedIdempotencyKeys.includes(idempotencyKey);
  if (alreadyProcessed) {
    state.qaChecks.idempotency_replay = true;
    const webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId,
      event: 'payment.duplicate_blocked',
      httpStatus: 200,
      signatureValid: true,
      signature: makeFakeSignature(txId, true),
      idempotencyKey,
      note: 'Duplicate idempotency key detected. Balance unchanged.',
      timestamp,
    };
    state.webhooks.unshift(webhook);
    const tx = {
      id: txId,
      gatewayId: gateway.id,
      gatewayLabel: gateway.label,
      rail: gateway.rail,
      amountCents,
      feeCents: 0,
      netCents: 0,
      status: 'DUPLICATE_BLOCKED',
      faultMode,
      idempotencyKey,
      httpStatus: 200,
      reason: 'Idempotency guard blocked double debit.',
      timestamp,
    };
    state.transactions.unshift(tx);
    return { transaction: tx, webhook, invariant: computeInvariant(state) };
  }

  // Insufficient funds guard
  if (faultMode === 'insufficient_funds' || amountCents > state.userAvailableCents) {
    state.qaChecks.insufficient_funds_guarded = true;
    const webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId,
      event: 'payment.declined',
      httpStatus: 402,
      signatureValid: true,
      signature: makeFakeSignature(txId, true),
      idempotencyKey,
      note: 'Insufficient available balance. No funds moved.',
      timestamp,
    };
    state.webhooks.unshift(webhook);
    const tx = {
      id: txId,
      gatewayId: gateway.id,
      gatewayLabel: gateway.label,
      rail: gateway.rail,
      amountCents,
      feeCents: 0,
      netCents: 0,
      status: 'FAILED',
      faultMode: amountCents > state.userAvailableCents ? 'insufficient_funds' : faultMode,
      idempotencyKey,
      httpStatus: 402,
      reason: 'Insufficient user balance.',
      timestamp,
    };
    state.transactions.unshift(tx);
    return { transaction: tx, webhook, invariant: computeInvariant(state) };
  }

  // Web3 slippage guard
  if (faultMode === 'slippage') {
    state.qaChecks.web3_slippage_guarded = true;
    const webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId,
      event: 'onchain.reverted_slippage',
      httpStatus: 422,
      signatureValid: true,
      signature: makeFakeSignature(txId, true),
      idempotencyKey,
      note: 'Price moved above max slippage tolerance (0.50%). Tx reverted cleanly.',
      timestamp,
    };
    state.webhooks.unshift(webhook);
    const tx = {
      id: txId,
      gatewayId: gateway.id,
      gatewayLabel: gateway.label,
      rail: gateway.rail,
      amountCents,
      feeCents: 0,
      netCents: 0,
      status: 'REVERTED',
      faultMode,
      idempotencyKey,
      httpStatus: 422,
      reason: 'On-chain quote exceeded slippage guard.',
      timestamp,
    };
    state.transactions.unshift(tx);
    return { transaction: tx, webhook, invariant: computeInvariant(state) };
  }

  // Timeout: hold in escrow pending reconciliation
  if (faultMode === 'timeout') {
    state.userAvailableCents -= amountCents;
    state.escrowPendingCents += amountCents;
    state.processedIdempotencyKeys.push(idempotencyKey);
    state.qaChecks.timeout_escrow = true;

    const webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId,
      event: 'payment.pending_reconciliation',
      httpStatus: 504,
      signatureValid: true,
      signature: makeFakeSignature(txId, true),
      idempotencyKey,
      note: 'Gateway timed out. Funds reserved in escrow pending reconciliation.',
      timestamp,
    };
    state.webhooks.unshift(webhook);
    const tx = {
      id: txId,
      gatewayId: gateway.id,
      gatewayLabel: gateway.label,
      rail: gateway.rail,
      amountCents,
      feeCents: 0,
      netCents: amountCents,
      status: 'PENDING',
      faultMode,
      idempotencyKey,
      httpStatus: 504,
      reason: 'Gateway 504 timeout; held in escrow.',
      timestamp,
    };
    state.transactions.unshift(tx);
    return { transaction: tx, webhook, invariant: computeInvariant(state) };
  }

  // Normal settlement (or duplicate_webhook: settle once, then auto-simulate replay)
  const feeCents = Math.round((amountCents * gateway.feeBps) / 10000);
  const netCents = amountCents - feeCents;

  state.userAvailableCents -= amountCents;
  state.merchantSettledCents += netCents;
  state.feeCollectedCents += feeCents;
  state.processedIdempotencyKeys.push(idempotencyKey);
  state.qaChecks.normal_settlement = true;

  const webhook = {
    id: `wh_${state.webhooks.length + 1}`,
    txId,
    event: 'payment.settled',
    httpStatus: 200,
    signatureValid: true,
    signature: makeFakeSignature(txId, true),
    idempotencyKey,
    note: 'Payment settled and reconciled across user, merchant, and fee accounts.',
    timestamp,
  };
  state.webhooks.unshift(webhook);

  const tx = {
    id: txId,
    gatewayId: gateway.id,
    gatewayLabel: gateway.label,
    rail: gateway.rail,
    amountCents,
    feeCents,
    netCents,
    status: 'SETTLED',
    faultMode,
    idempotencyKey,
    httpStatus: 200,
    reason: 'Settled cleanly.',
    timestamp,
  };
  state.transactions.unshift(tx);

  if (faultMode === 'duplicate_webhook') {
    return processPayment(state, { ...input, faultMode: 'normal', idempotencyKey });
  }

  return { transaction: tx, webhook, invariant: computeInvariant(state) };
}

export function reconcilePending(state, txId, action = 'settle') {
  const tx = state.transactions.find((item) => item.id === txId);
  if (!tx || tx.status !== 'PENDING') {
    throw new Error('Transaction is not pending reconciliation.');
  }
  const gateway = GATEWAYS[tx.gatewayId] ?? GATEWAYS.card;

  const timestamp = new Date().toISOString();
  let webhook;

  if (action === 'refund') {
    state.escrowPendingCents -= tx.amountCents;
    state.userAvailableCents += tx.amountCents;
    tx.status = 'REFUNDED';
    tx.reason = 'Escrow released back to user after timeout reconciliation.';
    webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId: tx.id,
      event: 'payment.refunded',
      httpStatus: 200,
      signatureValid: true,
      signature: makeFakeSignature(`${tx.id}_refund`, true),
      idempotencyKey: tx.idempotencyKey,
      note: 'Timeout reconciliation refunded 100% of escrow back to user available balance.',
      timestamp,
    };
  } else {
    const feeCents = Math.round((tx.amountCents * gateway.feeBps) / 10000);
    const netCents = tx.amountCents - feeCents;
    state.escrowPendingCents -= tx.amountCents;
    state.merchantSettledCents += netCents;
    state.feeCollectedCents += feeCents;
    tx.feeCents = feeCents;
    tx.netCents = netCents;
    tx.status = 'SETTLED';
    tx.reason = 'Late webhook confirmed settlement from escrow.';
    webhook = {
      id: `wh_${state.webhooks.length + 1}`,
      txId: tx.id,
      event: 'payment.settled',
      httpStatus: 200,
      signatureValid: true,
      signature: makeFakeSignature(`${tx.id}_settle`, true),
      idempotencyKey: tx.idempotencyKey,
      note: 'Late webhook reconciled pending escrow into merchant net and gateway fee.',
      timestamp,
    };
  }

  state.webhooks.unshift(webhook);
  return { transaction: tx, webhook, invariant: computeInvariant(state) };
}
