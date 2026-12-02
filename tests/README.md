# Integration Tests

## Running

```bash
anchor build
npm install
anchor test
```

`anchor build` must run first so `target/types/remittance_stablecoin.ts` and the IDL are generated before `ts-mocha` executes.

## Coverage

- `tests/mint.spec.ts`: `create_v1_mint` and `create_v2_mint` extension presence, self-hosted `MetadataPointer` + `TokenMetadata`, `DefaultAccountState(Frozen)`, `MintCloseAuthority`, `PermanentDelegate`, `ConfidentialTransferMint`, `ConfidentialTransferFeeConfig`, and invalid metadata / fee basis-point rejection.
- `tests/token-operations.spec.ts`: `approve_kyc_and_thaw`, `freeze_account`, `transfer_with_fee` (current-epoch fee withholding and `maximum_fee` cap), `seize_sanctioned_balance` (v2 permanent delegate seizure and v1/unauthorized rejection), and `close_decommissioned_mint` (non-zero supply guard and rent reclamation).
- `tests/confidential.spec.ts`: Third-party ATA creation with owner-only `confidential_configure_account`, extension/sub-instruction tag validation, owner/mint mismatch guards, and `approve_confidential_account` negative cases.

## Blocked / Skipped Tests

- The end-to-end ZK-proof-backed confidential lifecycle (`configure -> approve -> deposit -> apply_pending -> transfer -> withdraw`) in `tests/confidential.spec.ts` is marked `it.skip` because `@solana/spl-token` does not bundle ElGamal keypair/ZK proof generation; wire in the Token-2022 confidential-transfer Rust/WASM proof client on a validator with the ZK ElGamal Proof program enabled.
