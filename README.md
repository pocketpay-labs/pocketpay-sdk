# PocketPay SDK

[![CI](https://github.com/pocketpay-labs/pocketpay-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/pocketpay-labs/pocketpay-sdk/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/typescript-5.8-blue)
![Node](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

Reusable TypeScript SDK for the **PocketPay** ecosystem — providing wallet management, account abstraction, XLM and issued-asset payments, exact stroop arithmetic, QR payment payload parsing, transaction history, offline signing/submission pipelines, and Soroban `SavingsVault` contract interactions on Stellar.

> **Note:** This SDK is Testnet-focused and has not undergone an external security audit. Review thoroughly before using in production/Mainnet environments.

---

## Ecosystem

| Repository | Purpose |
|---|---|
| **[pocketpay-sdk](https://github.com/pocketpay-labs/pocketpay-sdk)** | TypeScript SDK for Stellar payments, accounts, and Soroban vault calls |
| **[pocketpay-mobile](https://github.com/pocketpay-labs/pocketpay-mobile)** | React Native / Expo mobile wallet |
| **[pocketpay-contracts](https://github.com/pocketpay-labs/pocketpay-contracts)** | Soroban smart contracts (`SavingsVault`) |

---

## Key Features

- **Wallet & Account Abstraction**: `createWallet`, `importWallet`, `LocalSigner` (with `toJSON`/`util.inspect` secret-redaction guards), `SigningAccount`, `ReadOnlyAccount`, and `SequenceProvider`.
- **Payments & Preflight Validation**: `sendXLM`, `sendAsset`, `previewPayment`, `validateSendXLMParams`, destination & trustline capacity checks (including `buying_liabilities`), and `parseQRPayload` (`pocketpay://` / `web+stellar:` URI parsing with prototype-pollution protection).
- **Exact `BigInt` Stroop Math**: `SafeAmount`, `parseAmount`, `toStroops`, and `formatStroops` eliminate IEEE-754 floating-point rounding errors across balances, reserves, and fees.
- **Resilient Transaction Submission**: 5-stage offline preparation pipeline (`prepare -> sign -> inspect -> submit -> poll`), idempotent submission (`submitWithGuard`), and explicit `TX_STATUS_UNKNOWN` handling to prevent double-spend retries on timeouts.
- **Soroban Vault Integration**: `depositToVault`, `withdrawFromVault`, `getVaultBalance`, `ContractClient`, `VaultClient`, simulation/restore handling, bounded confirmation polling, and numeric contract error mapping aligned with `pocketpay-contracts`.
- **Structured Errors & Redaction**: Typed `PocketPayError` with `ErrorCode` taxonomy, `redactSensitive()` / `redactError()`, and opt-in diagnostics hooks.

---

## Installation & Quick Start

```bash
npm install stellar-pocketpay-sdk
```

### Wallet & Balance

```ts
import {
  createWallet,
  fundTestnetAccount,
  getBalanceOrUnfunded,
} from 'stellar-pocketpay-sdk';

const wallet = createWallet();
await fundTestnetAccount(wallet.publicKey);

const balance = await getBalanceOrUnfunded(wallet.publicKey);
console.log('XLM Balance:', balance.nativeBalance);
```

### Send XLM & Parse QR Payloads

```ts
import { sendXLM, parseQRPayload } from 'stellar-pocketpay-sdk';

const parsed = parseQRPayload(
  'pocketpay://pay?address=G...&amount=10.5&memo=coffee'
);

if (parsed.ok) {
  const receipt = await sendXLM({
    sourceSecret: 'S...',
    destination: parsed.payload.address,
    amount: parsed.payload.amount,
    memo: parsed.payload.memo,
  });
  console.log('Submitted tx:', receipt.hash);
}
```

### Soroban Savings Vault

```ts
import { depositToVault, getVaultBalance } from 'stellar-pocketpay-sdk';

const result = await depositToVault({
  sourceSecret: 'S...',
  amount: '25',
  contractId: 'C...',
});

const vaultBalance = await getVaultBalance({
  publicKey: 'G...',
  contractId: 'C...',
});
```

---

## Configuration & Environment Variables

All functions accept an optional `config?: Partial<SDKConfig>` override, falling back to environment variables via `resolveConfig()`:

| Variable | Description | Default |
|---|---|---|
| `STELLAR_NETWORK` | `'testnet'` or `'mainnet'` | `'testnet'` |
| `STELLAR_HORIZON_URL` | Horizon API URL | Network default (`https://horizon-testnet.stellar.org`) |
| `STELLAR_SOROBAN_RPC_URL` | Soroban RPC URL | Network default (`https://soroban-testnet.stellar.org`) |
| `STELLAR_TIMEOUT` | Request timeout in milliseconds | `30000` |
| `STELLAR_CONTRACT_ID` / `VAULT_CONTRACT_ID` | Deployed `SavingsVault` contract ID (`C...`, 56-char base32) | `undefined` |

Use `validatePocketPayConfig()` at startup to verify endpoint URLs, timeouts, and contract ID format.

---

## Module Overview

| Module | Path | Responsibilities |
|---|---|---|
| **Wallet** | `src/wallet/` | Keypair creation/import, balance & multi-asset queries, Friendbot funding |
| **Account** | `src/account/` | `LocalSigner` (with `networkPassphrase` verification), `AccountAbstraction`, sequence provider |
| **Payments** | `src/payments/` | `sendXLM`, `sendAsset`, `previewPayment`, trustline & destination checks, `parseQRPayload`, receipts |
| **Transactions** | `src/transactions/` | Horizon history (`getTransactions`, `getPayments`), offline preparation, guarded submission, inspection |
| **Soroban & Vault** | `src/soroban/`, `src/vault/` | `ContractClient`, `VaultClient`, `depositToVault`, `withdrawFromVault`, `getVaultBalance`, simulation & error mapping |
| **Network** | `src/network/` | `NetworkClient`, timeouts, retry policy, idempotent submission, fee estimation |
| **Config & Errors** | `src/config/`, `src/errors/` | `resolveConfig`, feature flags, `ErrorCode` taxonomy, `redactError` |
| **Utils & Diagnostics** | `src/utils/`, `src/diagnostics/` | `SafeAmount`, key/amount/memo validators, `redactSensitive`, explorer links, opt-in diagnostics |

---

## Project Structure

```text
pocketpay-sdk/
├── src/                      # TypeScript SDK source modules
├── tests/                    # Vitest unit & integration test suites
├── examples/                 # Runnable usage examples
├── scripts/
│   ├── check-circular-deps.ts
│   ├── presubmit.ts
│   └── verify-acceptance.ts
├── docs/                     # ADRs, React Native guide, Soroban vault notes, support policy
└── .github/workflows/ci.yml  # CI: typecheck, circular deps, Vitest, tsc build
```

---

## Development & Testing

```bash
# Install dependencies
npm ci

# Typecheck
npm run lint

# Check for circular imports across src/
npm run check:circular

# Run unit tests
npm run test

# Run coverage report
npm run test:coverage

# Build CommonJS output to dist/
npm run build

# Run full local gate (lint + check:circular + test + coverage + build)
npm run verify
```

---

## Security Considerations

- **No Secret Persistence**: Secret keys are held in memory only for the lifetime of a `LocalSigner` or call and are never persisted by the SDK.
- **Secret Redaction**: Validation errors, wrapped errors, and `LocalSigner` serialization (`toJSON` / `util.inspect`) scrub Stellar `S...` keys and URL credentials.
- **Cross-Network Signing Protection**: `LocalSigner.sign()` and offline signing helpers assert `transaction.networkPassphrase === networkPassphrase` before signing.
- **Double-Spend & Hang Prevention**: Horizon and Soroban confirmation polling are bounded and surface `TX_STATUS_UNKNOWN` on timeout rather than blindly resubmitting.

---

## Contributing & License

- See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for contributor guidelines.
- Release notes are in [CHANGELOG.md](CHANGELOG.md).
- Licensed under the **MIT** license (see `package.json`).
