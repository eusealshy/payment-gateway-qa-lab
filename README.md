<div align="center">
  <img src="./docs/hero-banner.svg" alt="payment-gateway-qa-lab — Web2 &amp; Web3 Payment QA Sandbox" width="100%" />

  <br /><br />

  <p>
    <a href="https://github.com/eusealshy/payment-gateway-qa-lab/actions/workflows/ci.yml"><img src="https://github.com/eusealshy/payment-gateway-qa-lab/actions/workflows/ci.yml/badge.svg" alt="Payment Gateway QA Lab CI" /></a>
    <img src="https://img.shields.io/badge/Node.js-22_Native-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22" />
    <img src="https://img.shields.io/badge/Tests-13%2F13_Passing-059669?style=for-the-badge" alt="13/13 Tests" />
    <img src="https://img.shields.io/badge/Rails-Web2_+_Web3_USDC-0F4C81?style=for-the-badge" alt="Web2 + Web3" />
    <img src="https://img.shields.io/badge/Dependencies-Zero_External-0F172A?style=for-the-badge" alt="Zero Dependencies" />
  </p>

  <p>
    <strong>Interactive Web2 &amp; Web3 payment gateway QA sandbox built to test ledger invariants, HMAC authentication order, idempotency keys, timeout escrow, and slippage guards.</strong><br />
    <em>Inspired by real-money financial QA workflows across payment gateways and prediction markets.</em>
  </p>
</div>

---

## Table of Contents

- [1. Problem](#1-problem)
- [2. Workspace Preview](#2-workspace-preview)
- [3. Run Locally in 2 Commands](#3-run-locally-in-2-commands)
- [4. Financial Architecture & Security Order](#4-financial-architecture--security-order)
- [5. Engineering Choices & Trade-offs](#5-engineering-choices--trade-offs)
- [6. Automated Test Coverage (13 Scenarios)](#6-automated-test-coverage-13-scenarios)
- [7. Troubleshooting (2 Real Bugs Prevented) & Limits](#7-troubleshooting-2-real-bugs-prevented--limits)

---

## 1. Problem

In real-money products (Web2 gateways like Card/Pix and Web3 rails like USDC), the costliest bugs are rarely cosmetic: they are **double-charges from webhook replays**, **missing funds after a 504 gateway timeout**, **unauthenticated webhooks accepted without valid HMAC**, or **cent-level floating-point drift**. This sandbox lets QA engineers inject all of these failures interactively and verify accounting invariants automatically.

---

## 2. Workspace Preview

<p align="center">
  <img src="./docs/screenshot-workspace.png" alt="Payment Gateway QA Lab — Checkout, Ledger &amp; Fault Injection UI" width="100%" />
</p>

- **Live Ledger & Accounting Invariant:** verifies after every single event that `User Available + Escrow Pending + Merchant Settled + Gateway Fees === Initial Balance ($0.00 drift)`.
- **6 Real Financial Fault Modes:** normal settlement, duplicate webhook replay, `504` timeout escrow with `Settle` / `Refund` reconciliation, invalid HMAC signature (`401`), insufficient funds (`402`), and Web3 slippage revert (`422`).
- **Webhook Inspector & QA Report:** displays the signed webhook JSON payload (including reconciliation events) and tracks `PASS / PENDING` status across all 6 critical QA checks.

---

## 3. Run Locally in 2 Commands

Zero external packages required (runs on native Node.js 20/22):

```bash
npm test      # runs all 13 automated tests (node:test)
npm start     # starts the UI at http://127.0.0.1:4173
```

---

## 4. Financial Architecture & Security Order

```mermaid
flowchart LR
    UI["Checkout & Fault Injection UI (public/)"] --> ENG["Ledger Engine (src/engine.mjs)"]
    ENG --> HMAC{"1. HMAC Signature Check"}
    HMAC -->|Invalid| R401["REJECTED_AUTH (HTTP 401 · no state leaked)"]
    HMAC -->|Valid| IDEMP{"2. Idempotency Guard"}
    IDEMP -->|Repeated key| DUP["DUPLICATE_BLOCKED (HTTP 200 · $0 moved)"]
    IDEMP -->|New key| RULES{"3. Balance / Slippage / Timeout"}
    RULES -->|Insufficient / Slippage| ERR["FAILED / REVERTED (402 / 422)"]
    RULES -->|Timeout 504| ESC["PENDING in Escrow -> Settle / Refund + Webhook"]
    RULES -->|OK| SET["SETTLED (User -> Merchant Net + Fee)"]
    SET --> INV["Accounting Invariant Check ($0.00 drift)"]
```

---

## 5. Engineering Choices & Trade-offs

- **HMAC verification runs BEFORE idempotency lookup:** real gateways reject tampered webhooks (`401`) before revealing whether an `idempotencyKey` was already processed.
- **Integer-only arithmetic (cents):** eliminates JavaScript floating-point rounding bugs (`0.1 + 0.2 !== 0.3`).
- **Shared engine (`src/engine.mjs`) across UI and tests:** the 13 automated CI tests exercise the exact same code running in the browser.
- **Strict directory confinement in `server.mjs`:** serves only files strictly inside `public/` and `src/`, blocking path-traversal attempts (`403 Forbidden`).
- **Deliberately out of scope:** no live Stripe/Pix keys or mainnet wallets so every fault mode stays 100% deterministic, safe, and reproducible offline.

---

## 6. Automated Test Coverage (13 Scenarios)

<details>
<summary><strong>Click to expand all 13 tests in tests/engine.test.mjs</strong></summary>

| # | Scenario | Expected Result |
| :---: | :--- | :--- |
| 01 | Normal Web2 Card settlement (`2.90%` fee) | `SETTLED`, exact net/fee split, `$0.00` drift |
| 02 | Normal Web3 USDC Polygon settlement (`0.15%` fee) | `SETTLED`, exact fee, `$0.00` drift |
| 03 | Duplicate webhook with repeated `idempotencyKey` | `DUPLICATE_BLOCKED`, zero double debit |
| 04 | Auto `duplicate_webhook` fault mode | Settles once and blocks immediate replay |
| 05 | Gateway `504` timeout | `PENDING`, funds reserved in escrow |
| 06 | Late reconciliation as `Settle` | Moves escrow to merchant + fee, logs `payment.settled` webhook |
| 07 | Late reconciliation as `Refund` | Returns 100% of escrow to user, logs `payment.refunded` webhook |
| 08 | Tampered HMAC signature | `REJECTED_AUTH` (`HTTP 401`), balance untouched |
| 09 | Order above available balance | `FAILED` (`HTTP 402`), balance never goes negative |
| 10 | Web3 slippage above tolerance | `REVERTED` (`HTTP 422`), zero loss |
| 11 | Zero or negative order amount | Throws explicit validation error |
| 12 | Full mixed Web2 + Web3 6-fault sequence | All 6 QA checks `PASS`, `$0.00` drift |
| 13 | Replay of existing key with invalid HMAC | Returns `401` before revealing idempotency state |

</details>

---

## 7. Troubleshooting (2 Real Bugs Prevented) & Limits

### Real bugs prevented during development
1. **Idempotency state leak on unauthenticated webhook:** checking `processedIdempotencyKeys` before validating HMAC allows an unauthenticated caller to probe processed order keys. **Fix:** moved HMAC validation (`401`) strictly ahead of the idempotency check and locked it with test `#13`.
2. **Path traversal on local static server:** a naive `startsWith(__dirname)` check could allow `/src/../package.json` reads. **Fix:** enforced strict `path.relative()` confinement to `PUBLIC_DIR` and `SRC_DIR` in `server.mjs`.

### Current limits
- Ledger state lives in browser memory during the session (`Reset ledger` restores the `$2,500.00` starting balance).
- HMAC signatures are deterministically simulated for QA education rather than signed with a server-side secret key.

---

<div align="center">
  <sub>Built by <a href="https://github.com/eusealshy">Gabriel Amorim (@eusealshy)</a> · MIT License</sub>
</div>
