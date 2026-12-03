import {
  GATEWAYS,
  computeInvariant,
  createLedgerState,
  processPayment,
  reconcilePending,
} from '../src/engine.mjs';

let state = createLedgerState();
let keyCounter = 1001;
let activeRail = 'all';

const QA_DEFINITIONS = [
  {
    key: 'normal_settlement',
    title: 'Normal settlement & fee split',
    desc: 'User debit equals merchant net credit plus gateway fee with zero drift.',
  },
  {
    key: 'idempotency_replay',
    title: 'Idempotency replay guard',
    desc: 'Duplicate webhook with identical key is blocked without double debit.',
  },
  {
    key: 'timeout_escrow',
    title: 'Gateway 504 timeout escrow',
    desc: 'Funds move to escrow pending reconciliation instead of disappearing.',
  },
  {
    key: 'invalid_signature_blocked',
    title: 'Invalid HMAC signature rejection',
    desc: 'Tampered webhook receives HTTP 401 before touching any balance.',
  },
  {
    key: 'insufficient_funds_guarded',
    title: 'Insufficient balance guard',
    desc: 'Over-limit order is declined (HTTP 402) and balance never goes negative.',
  },
  {
    key: 'web3_slippage_guarded',
    title: 'Web3 slippage revert guard',
    desc: 'Quote drift above tolerance reverts cleanly (HTTP 422) with zero loss.',
  },
];

function formatMoney(cents) {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusClass(status) {
  if (status === 'SETTLED' || status === 'REFUNDED') return 'status-ok';
  if (status === 'PENDING' || status === 'DUPLICATE_BLOCKED') return 'status-warn';
  return 'status-err';
}

function render() {
  const inv = computeInvariant(state);
  document.getElementById('metric-user').textContent = formatMoney(state.userAvailableCents);
  document.getElementById('metric-escrow').textContent = formatMoney(state.escrowPendingCents);
  document.getElementById('metric-merchant').textContent = formatMoney(state.merchantSettledCents);
  document.getElementById('metric-fees').textContent = formatMoney(state.feeCollectedCents);

  const invEl = document.getElementById('metric-invariant');
  invEl.textContent = inv.balanced
    ? `Balanced (${formatMoney(inv.deltaCents)} drift)`
    : `Drift detected (${formatMoney(inv.deltaCents)})`;
  invEl.className = `metric-value ${inv.balanced ? 'invariant-ok' : 'invariant-err'}`;

  const filtered =
    activeRail === 'all' ? state.transactions : state.transactions.filter((tx) => tx.rail === activeRail);
  document.getElementById('count-tx').textContent = String(filtered.length);

  const tbody = document.getElementById('tx-tbody');
  if (filtered.length === 0) {
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="5">No transactions yet. Execute a scenario or click "Run all 6 QA checks".</td></tr>';
  } else {
    tbody.innerHTML = filtered
      .map((tx) => {
        let actionHtml = `<button type="button" class="row-action" data-replay="${tx.idempotencyKey}" data-gw="${tx.gatewayId}" data-amt="${tx.amountCents}">Replay</button>`;
        if (tx.status === 'PENDING') {
          actionHtml = `
            <button type="button" class="row-action" data-reconcile="settle" data-tx="${tx.id}">Settle</button>
            <button type="button" class="row-action" data-reconcile="refund" data-tx="${tx.id}">Refund</button>
          `;
        }
        return `
          <tr>
            <td class="mono-cell">${tx.id}</td>
            <td>${tx.gatewayLabel}</td>
            <td>${formatMoney(tx.amountCents)}</td>
            <td><span class="status-pill ${statusClass(tx.status)}">${tx.status}</span></td>
            <td>${actionHtml}</td>
          </tr>
        `;
      })
      .join('');
  }

  const webhookView = document.getElementById('webhook-view');
  if (state.webhooks.length === 0) {
    webhookView.innerHTML =
      '<p class="empty-code">Run any transaction to inspect the signed webhook payload and HTTP status.</p>';
  } else {
    const latest = state.webhooks[0];
    webhookView.innerHTML = `<pre>${JSON.stringify(latest, null, 2)}</pre>`;
  }

  const passedCount = Object.values(state.qaChecks).filter(Boolean).length;
  document.getElementById('count-qa').textContent = `${passedCount}/6`;

  const qaList = document.getElementById('qa-checklist');
  qaList.innerHTML = QA_DEFINITIONS.map((item) => {
    const passed = Boolean(state.qaChecks[item.key]);
    return `
      <li class="qa-item">
        <div>
          <div class="qa-name">${item.title}</div>
          <div class="qa-desc">${item.desc}</div>
        </div>
        <span class="status-pill ${passed ? 'status-ok' : 'status-warn'}">${passed ? 'PASS' : 'PENDING'}</span>
      </li>
    `;
  }).join('');
}

function nextKey() {
  keyCounter += 1;
  return `idemp_order_${keyCounter}`;
}

document.getElementById('regen-key-btn').addEventListener('click', () => {
  document.getElementById('idemp-input').value = nextKey();
});

document.getElementById('checkout-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const amountCents = Math.round(Number(data.get('amount')) * 100);
  const gatewayId = String(data.get('gatewayId'));
  const faultMode = String(data.get('faultMode'));
  const idempotencyKey = String(data.get('idempotencyKey'));

  processPayment(state, { amountCents, gatewayId, faultMode, idempotencyKey });
  if (faultMode !== 'duplicate_webhook') {
    document.getElementById('idemp-input').value = nextKey();
  }
  render();
});

document.getElementById('tx-tbody').addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  const replayKey = target.getAttribute('data-replay');
  if (replayKey) {
    processPayment(state, {
      amountCents: Number(target.getAttribute('data-amt')),
      gatewayId: target.getAttribute('data-gw') || 'card',
      faultMode: 'normal',
      idempotencyKey: replayKey,
    });
    render();
    return;
  }

  const reconcileAction = target.getAttribute('data-reconcile');
  const txId = target.getAttribute('data-tx');
  if (reconcileAction && txId) {
    reconcilePending(state, txId, reconcileAction);
    render();
  }
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-tab');
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      const active = panel.id === `tab-${tab}`;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
  });
});

document.querySelectorAll('.rail-option').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeRail = btn.getAttribute('data-rail') || 'all';
    document.querySelectorAll('.rail-option').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    const select = document.getElementById('gateway-select');
    if (activeRail === 'web2') select.value = 'card';
    if (activeRail === 'web3') select.value = 'usdc_polygon';
    render();
  });
});

function runAllChecks() {
  state = createLedgerState();
  processPayment(state, { amountCents: 14900, gatewayId: 'card', faultMode: 'normal', idempotencyKey: 'suite_01' });
  processPayment(state, { amountCents: 14900, gatewayId: 'card', faultMode: 'normal', idempotencyKey: 'suite_01' });
  processPayment(state, { amountCents: 8900, gatewayId: 'pix', faultMode: 'timeout', idempotencyKey: 'suite_02' });
  processPayment(state, { amountCents: 5000, gatewayId: 'usdc_polygon', faultMode: 'invalid_signature', idempotencyKey: 'suite_03' });
  processPayment(state, { amountCents: 999900, gatewayId: 'card', faultMode: 'insufficient_funds', idempotencyKey: 'suite_04' });
  processPayment(state, { amountCents: 22000, gatewayId: 'usdc_base', faultMode: 'slippage', idempotencyKey: 'suite_05' });
  render();
}

document.getElementById('run-suite-btn').addEventListener('click', runAllChecks);

document.getElementById('reset-btn').addEventListener('click', () => {
  state = createLedgerState();
  keyCounter = 1001;
  document.getElementById('idemp-input').value = `idemp_order_${keyCounter}`;
  render();
});

if (new URLSearchParams(window.location.search).get('demo') === '1') {
  runAllChecks();
} else {
  render();
}
