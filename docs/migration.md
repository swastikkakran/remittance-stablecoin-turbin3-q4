# V1 → V2 Migration Gap

The confidential-transfer extension cannot be added to an already initialized v1 mint. V2 must be a new mint address with the desired complete extension set initialized before its `InitializeMint` instruction.

A safe migration is an economic/protocol operation, not just a mint deployment:

1. Freeze or pause new v1 issuance according to the governance decision.
2. Publish the v2 mint address and signed migration policy.
3. Decide whether v1 holders burn/redeem v1 for v2, use a migration escrow, or receive v2 through a controlled snapshot/claim. Avoid silently minting a duplicate supply.
4. Reconcile outstanding v1 supply, withheld transfer fees, mint-level withheld fees, and any off-chain liabilities.
5. Configure and manually approve v2 confidential accounts. The KYC freeze/thaw gate remains a separate control.
6. Convert balances under a fixed, auditable conversion ratio and record each conversion exactly once.
7. Keep v1 redemption available for a clearly stated window or explicitly decommission it under the published terms.
8. Close v1 only when supply is zero and all Token-2022 close preconditions are satisfied. A mint close authority alone does not make a non-zero-supply mint closable.

## Security and governance choices

- Permanent delegate key should be held by a threshold multisig or a governed PDA, not a single hot wallet.
- Define sanctions evidence, approval quorum, notice/appeal process, and operational logging.
- The confidential-transfer auditor key, if enabled, is separate from the permanent delegate. Decide who can decrypt and under what controls.
- Document that confidentiality hides amounts, not all metadata or account relationships.
