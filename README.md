<div align="center">
  <img src="./docs/hero-banner.svg" alt="payment-gateway-qa-lab — Web2 &amp; Web3 Payment QA Sandbox" width="100%" />

  <br /><br />

  <p>
    <a href="https://github.com/eusealshy/payment-gateway-qa-lab/actions/workflows/ci.yml"><img src="https://github.com/eusealshy/payment-gateway-qa-lab/actions/workflows/ci.yml/badge.svg" alt="Payment Gateway QA Lab CI" /></a>
    <img src="https://img.shields.io/badge/Node.js-22_Native-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22" />
    <img src="https://img.shields.io/badge/Tests-12%2F12_Passing-059669?style=for-the-badge" alt="12/12 Tests" />
    <img src="https://img.shields.io/badge/Rails-Web2_+_Web3_USDC-0F4C81?style=for-the-badge" alt="Web2 + Web3" />
    <img src="https://img.shields.io/badge/Dependencies-Zero_External-0F172A?style=for-the-badge" alt="Zero Dependencies" />
  </p>

  <p>
    <strong>Interactive Web2 &amp; Web3 payment gateway QA sandbox built to test ledger invariants, idempotency keys, HMAC webhook rejection, timeout escrow, and slippage guards.</strong><br />
    <em>Inspired by real-money financial QA workflows across payment gateways and prediction markets.</em>
  </p>
</div>

---

## Sumário

- [1. Problema](#1-problema)
- [2. Preview da Interface](#2-preview-da-interface)
- [3. Como Rodar em 2 Comandos](#3-como-rodar-em-2-comandos)
- [4. Arquitetura e Fluxo Financeiro](#4-arquitetura-e-fluxo-financeiro)
- [5. Escolhas Técnicas e Trade-offs](#5-escolhas-técnicas-e-trade-offs)
- [6. Cobertura dos 12 Testes Automatizados](#6-cobertura-dos-12-testes-automatizados)
- [7. Troubleshooting (2 Erros Reais) & Limites](#7-troubleshooting-2-erros-reais--limites)

---

## 1. Problema

Em produtos com dinheiro real (gateways Web2 como Cartão/Pix e rails Web3 como USDC), os bugs mais caros não são visuais: são **cobrança duplicada por replay de webhook**, **saldo perdido em timeout 504**, **webhook sem assinatura HMAC válida** ou **arredondamento em centavos**. Este laboratório permite simular todas essas falhas na interface e validar as invariantes contábeis automaticamente.

---

## 2. Preview da Interface

<p align="center">
  <img src="./docs/screenshot-workspace.png" alt="Payment Gateway QA Lab — Checkout, Ledger &amp; Fault Injection UI" width="100%" />
</p>

- **Barra de saldos e invariante contábil ao vivo:** confere a cada operação que `User Available + Escrow Pending + Merchant Settled + Gateway Fees === Initial Balance ($0.00 drift)`.
- **Injeção de 6 falhas reais de QA:** liquidação normal, replay duplicado de webhook, timeout `504` com escrow e reconciliação (`Settle` / `Refund`), assinatura HMAC inválida (`401`), saldo insuficiente (`402`) e slippage Web3 (`422`).
- **Webhook Inspector + Relatório de QA:** exibe o payload JSON completo e acompanha o status `PASS / PENDING` dos 6 cenários críticos.

---

## 3. Como Rodar em 2 Comandos

Zero instalação pesada (usa apenas Node.js 20/22 nativo):

```bash
npm test      # roda os 12 testes automatizados (node:test)
npm start     # sobe a interface em http://127.0.0.1:4173
```

---

## 4. Arquitetura e Fluxo Financeiro

```mermaid
flowchart LR
    UI["Checkout & Fault Injection UI (public/)"] --> ENG["Ledger Engine (src/engine.mjs)"]
    ENG --> IDEMP{"Idempotency Guard"}
    IDEMP -->|Chave repetida| DUP["DUPLICATE_BLOCKED (HTTP 200 · $0 moved)"]
    IDEMP -->|Nova chave| AUTH{"HMAC & Balance Check"}
    AUTH -->|Assinatura inválida| R401["REJECTED_AUTH (HTTP 401)"]
    AUTH -->|Saldo / Slippage| R402["FAILED / REVERTED (402 / 422)"]
    AUTH -->|Timeout 504| ESC["PENDING in Escrow -> Settle / Refund"]
    AUTH -->|OK| SET["SETTLED (User -> Merchant Net + Fee)"]
    SET --> INV["Accounting Invariant Check ($0.00 drift)"]
```

---

## 5. Escolhas Técnicas e Trade-offs

- **Cálculos 100% em inteiros (centavos):** evita erros clássicos de ponto flutuante em JavaScript (`0.1 + 0.2 !== 0.3`).
- **Mesmo motor (`src/engine.mjs`) na UI e nos testes:** o que os 12 testes validam no CI é exatamente o mesmo código que roda no navegador.
- **Zero dependências externas:** abre e testa em menos de 1 segundo em qualquer máquina com Node.js 22.
- **O que ficou de fora de propósito:** não conecta em chaves reais de Stripe/Pix nem carteiras mainnet para manter o sandbox 100% determinístico, seguro e offline-friendly.

---

## 6. Cobertura dos 12 Testes Automatizados

<details>
<summary><strong>Clique para expandir os 12 cenários cobertos em tests/engine.test.mjs</strong></summary>

| # | Cenário validado | Resultado esperado |
| :---: | :--- | :--- |
| 01 | Liquidação normal Web2 Cartão (`2.90%`) | `SETTLED`, split exato e drift `$0.00` |
| 02 | Liquidação normal Web3 USDC Polygon (`0.15%`) | `SETTLED`, taxa exata e drift `$0.00` |
| 03 | Replay de webhook com mesma `idempotencyKey` | `DUPLICATE_BLOCKED`, zero débito duplo |
| 04 | Modo automático `duplicate_webhook` | Liquida 1× e bloqueia 2ª chamada |
| 05 | Timeout `504` no gateway | `PENDING`, valor reservado em escrow |
| 06 | Reconciliação tardia do escrow como `Settle` | Sai do escrow para merchant + taxa |
| 07 | Reconciliação tardia do escrow como `Refund` | 100% devolvido ao saldo do usuário |
| 08 | Webhook com assinatura HMAC adulterada | `REJECTED_AUTH` (`HTTP 401`), saldo intacto |
| 09 | Valor acima do saldo disponível | `FAILED` (`HTTP 402`), nunca fica negativo |
| 10 | Slippage Web3 acima do limite | `REVERTED` (`HTTP 422`), saldo intacto |
| 11 | Valor zero ou negativo | Exceção explícita antes de tocar no ledger |
| 12 | Sequência mista Web2 + Web3 com todas as 6 falhas | 6/6 QA checks `PASS` e drift `$0.00` |

</details>

---

## 7. Troubleshooting (2 Erros Reais) & Limites

### Erros prevenidos na construção
1. **Erro de centavos por `float`:** somar taxas percentuais em `number` decimal gera divergência de `$0.01` em reconciliação. **Solução:** toda a contabilidade roda em inteiros (`cents`) com `Math.round` aplicado somente na taxa em basis points (`feeBps`).
2. **Double-charge por retry de webhook após timeout:** gateways reenviam webhooks quando há lentidão na rede. **Solução:** registro explícito de `processedIdempotencyKeys` verificado antes de qualquer débito ou crédito.

### Limites atuais
- Os dados ficam em memória durante a sessão do navegador (botão `Reset ledger` restaura o saldo inicial de `$2,500.00`).
- A assinatura HMAC é simulada de forma determinística para fins didáticos de QA, não usando segredo criptográfico em servidor.

---

<div align="center">
  <sub>Built by <a href="https://github.com/eusealshy">Gabriel Amorim (@eusealshy)</a> · MIT License</sub>
</div>
