# Remittance Stablecoin — Anchor + Token-2022

An Anchor workspace for a Token-2022 remittance mint with issuer transfer-fee revenue, frozen-by-default token accounts, on-chain metadata, a mint close authority, and a v2 replacement mint with permanent delegation and confidential-transfer support.

> **Status:** implementation workspace / development baseline. It has not been built or audited in this environment. Do not deploy or use with real funds until the compile, integration, proof-flow, migration, and security checklist below is complete.

## Toolchain

- Anchor CLI / crates: `1.2.2`
- Recommended Solana toolchain: `4.1.2`
- Rust: `1.89+` (use the Rust version selected by the Anchor toolchain resolver)
- `anchor-lang = 1.2.2`
- `anchor-spl = 1.2.2`

Anchor 1.2.2 is the stable 1.x line. The project uses Anchor's Token-2022 integration and Token-2022 extension interfaces. Keep all Anchor crates on the same exact version.

## Workspace layout

```text
programs/remittance-stablecoin/src/
├── lib.rs
├── constants.rs
├── errors.rs
├── state.rs
├── instructions/accounts.rs
├── mint/initialize.rs
├── token/operations.rs
└── confidential/lifecycle.rs
client/src/                 # client-side transaction/proof integration goes here
 docs/                       # protocol notes and deployment checklist
 tests/                      # integration tests
```

## What is implemented in this baseline

| Requirement | Location | Notes |
|---|---|---|
| v1 extension sizing | `mint/initialize.rs` | Uses `ExtensionType::try_calculate_account_len::<Mint>` for fixed-size extensions. |
| Extension init before `InitializeMint` | `mint/initialize.rs` | Fee, metadata pointer, frozen default state, and close authority are initialized first. |
| Metadata pointer points to mint | `mint/initialize.rs` | `MetadataPointer` address is the mint itself. Variable-length `TokenMetadata` is initialized after `InitializeMint`. |
| Fee-aware transfer | `token/operations.rs` | Reads `TransferFeeConfig` through `StateWithExtensions` and calculates fee for `Clock::get()?.epoch`. Calls `transfer_checked_with_fee`. |
| Extension-aware reads | `token/operations.rs`, `confidential/lifecycle.rs` | Uses `StateWithExtensions`; no raw `Mint::unpack` / `Account::unpack`. |
| KYC thaw | `token/operations.rs` | Thaws an individual token account using freeze authority. Does not change mint default state. |
| Mint decommission | `token/operations.rs` | Closes a zero-supply mint using its close authority. |
| Seizure transfer | `token/operations.rs` | Calls `TransferCheckedWithFee` with the permanent delegate as authority; Token-2022 validates the delegate. |
| v2 replacement mint | `mint/initialize.rs` | New mint; preserves v1 extension family and adds permanent delegate + confidential transfer mint. |
| Confidential lifecycle wrappers | `confidential/lifecycle.rs` | Development CPI forwarding shell with per-operation tags and ownership checks. It is not a complete proof-account router. See `docs/confidential.md`. |
| Manual confidential approval | `confidential/lifecycle.rs` | Separate issuer-authorized `ApproveAccount` wrapper after owner configuration. |
| Confidential fee collection | Not complete | V2 still needs `ConfidentialTransferFeeConfig`, account-side confidential fee state, `TransferWithFee`, and encrypted fee harvest/withdraw. |
| Full sanctions seizure of encrypted balances | Not possible with PermanentDelegate | PermanentDelegate reaches public balances only. Confidential balances can be frozen, not unilaterally transferred by the issuer. See `docs/authority-and-fee-gap.md`. |


## Revision: Rust lifetime and import cleanup

The current source revision also addresses the compiler output reported during the first local build:

- `AccountInfo` values are bound to named variables before calling `try_borrow_data`, so the account-info temporary outlives the data borrow.
- Token account and mint data are parsed only through `StateWithExtensions`.
- Unused `instructions::*` and `token_2022::{self, ...}` imports were removed.
- The transfer, freeze/thaw, seizure, and mint-close handlers were rewritten with named intermediate values and short scopes so account-data borrows end before CPI calls.

This environment does not have Cargo, Rust, or rustfmt installed, so this revision has **not** been verified with `anchor build`. Run the build locally and share any remaining diagnostics before treating it as compiling.

## Important protocol design notes

### 1. V1 and V2 are distinct mints

Token-2022 extension sets are selected at mint initialization. Confidential transfer support cannot be retrofitted onto the already initialized v1 mint. V2 is a new mint address. A migration plan must explicitly define conversion/redemption, supply accounting, exchange ratio, freeze/blacklist policy, withheld transfer-fee handling, and what happens to old token accounts.

### 2. Metadata pointer is not metadata by itself

`MetadataPointer` points wallets to metadata. To make the metadata self-hosted on the mint, the `TokenMetadata` variable-length extension must also be initialized. This baseline does that after `InitializeMint`, because TokenMetadata is variable-length and its initialization reallocates the mint account. Fixed extension space is calculated with `try_calculate_account_len`.

### 3. Default frozen state and KYC

`DefaultAccountState(Frozen)` applies to newly initialized token accounts. KYC approval is a `ThawAccount` operation against a particular account. Changing the mint's default state is a separate administrative action and is intentionally not part of the KYC handler.

### 4. Seizure authority

`PermanentDelegate` authorizes the configured delegate to transfer or burn public balances from token accounts for that mint. It cannot seize encrypted confidential balances. Those can be frozen in place, but the permanent delegate cannot authorize confidential transfer/withdrawal proofs bound to the holder's keys. See `docs/authority-and-fee-gap.md`.

### 5. Confidentiality is not anonymity

Confidential transfers hide token amounts in supported token-account state and transaction flows, but do not hide every piece of metadata. Wallet addresses, timing, transaction graph, mint identity, account creation, and public transfer/deposit/withdrawal events can still reveal information. The configured auditor ElGamal key, if any, is a separate disclosure authority.

## Build and test

Install the Rust/Anchor toolchain and the TypeScript test dependencies:

```bash
avm install 1.2.2
avm use 1.2.2
npm install
anchor build
anchor test
```

The TypeScript integration suite imports the IDL and generated program type from
`target/`, so `anchor build` must run before `npm test`. See `tests/README.md`
for the active coverage and the confidential-proof tests that remain blocked.

The confidential lifecycle requires client-generated zero-knowledge proof
instructions or proof context state accounts. The current Anchor handlers are
guarded CPI forwarding seams, not a fully generalized proof-account router:
transfer and withdraw may require several separate proof context accounts. A
normal Anchor test cannot manufacture these proofs by passing arbitrary bytes;
use the official Token-2022 confidential-transfer client/proof APIs and run the
full proof-backed integration tests on an environment with the ZK proof program.

## Important incompleteness

This is a development baseline, not a complete or audited implementation of all six tasks. In particular, confidential fee collection and unilateral seizure of encrypted balances are not implemented; the latter is a Token-2022 authority limitation, not just missing code. The build could not be run in the file-generation environment because Cargo/Rust tooling was unavailable.

## Before deployment

- [ ] Run `anchor build` and fix any toolchain/API drift against the pinned Anchor release.
- [x] Add integration tests for extension presence, metadata pointer, default frozen state, and mint sizing.
- [x] Add tests for current-epoch fee calculation, transfer-fee withholding, and maximum-fee cap.
- [x] Test ATA creation by a third-party payer while preserving the owner-only `ConfigureAccount` requirement.
- [ ] Add an epoch-boundary fee update test after adding an instruction for scheduling transfer-fee changes.
- [ ] Test manual confidential-account approval after the owner ConfigureAccount proof flow is implemented.
- [ ] Verify proof instruction/context account positions for every confidential operation.
- [ ] Add the missing multi-proof context-account support for confidential transfer and withdraw (see `docs/confidential.md`).
- [ ] Add explicit `ApproveAccount` instruction for the manual confidential-account approval flow.
- [ ] Add v1→v2 migration, redemption, and supply reconciliation implementation.
- [ ] Add mint-close flow and verify supply/withheld-fee preconditions.
- [ ] Run local-validator, LiteSVM, fuzz, and adversarial authority tests.
- [ ] Obtain an independent security audit.
