# Cola de Entrevista (1 Página Simples) — `payment-gateway-qa-lab`

> Leia antes da entrevista. Sem jargão difícil: explica um projeto que mostra exatamente o tipo de QA financeiro que você fazia na Triadmarkets e em reuniões de gateway de pagamento!

---

## 1. Explicação de 30 segundos ("O que é esse Payment Gateway QA Lab?")

> "Eu trabalhei 2 anos na Triadmarkets testando fluxos com dinheiro real e também participei de reuniões Web2 com gateways de pagamento. Então construí um laboratório interativo onde dá para simular falhas reais de pagamento — tanto Web2 (Cartão e Pix) quanto Web3 (USDC) — como webhook duplicado, timeout 504, assinatura inválida e saldo insuficiente, provando com 12 testes automatizados que nenhum centavo some nem cobra duas vezes."

---

## 2. Perguntas que recrutador ou Tech Lead mais faz (e resposta curta)

- **"O que é essa tal de `idempotency key` que aparece na tela?"**
  > "É o código único de cada tentativa de pagamento. Se a internet piscar e o gateway mandar o mesmo aviso de pagamento duas vezes, o sistema vê que aquela chave já foi processada e bloqueia a segunda cobrança na hora."

- **"Por que você colocou um saldo de `Escrow pending` no timeout 504?"**
  > "Porque quando o gateway demora e dá erro 504, o dinheiro não pode sumir nem ser cobrado duas vezes. Ele fica reservado em pendência até o sistema confirmar se o pagamento passou (`Settle`) ou se devolve pro cliente (`Refund`)."

- **"O que é o `Ledger invariant ($0.00 drift)` no topo da tela?"**
  > "É a prova real de contabilidade: o saldo do cliente + o que está pendente + o que foi pro lojista + a taxa do gateway tem que bater centavo por centavo com o dinheiro inicial. Se der 1 centavo de diferença, é bug financeiro crítico."

- **"Por que você usou centavos inteiros em vez de número com vírgula?"**
  > "Porque no JavaScript somar número quebrado com vírgula dá erro de arredondamento. Trabalhar tudo em centavos inteiros evita erro de 1 centavo no fechamento."

---

## 3. Pontos de atenção (transparência total — zero Zona Vermelha)

- **Se perguntarem se conecta na Stripe ou blockchain real:** diga direto — *"Não, é um sandbox determinístico offline de propósito, para conseguir reproduzir falhas difíceis (como 504, assinatura adulterada 401 e replay de webhook) em segundos sem precisar gastar dinheiro real nem depender de API externa."*
- **Números exatos:** **6 cenários críticos de falha** na interface, **4 gateways** (Cartão, Pix, USDC Polygon, USDC Base) e **12 testes automatizados** passando 100% com Node.js nativo.
