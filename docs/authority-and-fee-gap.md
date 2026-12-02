# Critical V2 Design Gap: Seizure vs Confidential Balances

The requirements conflict at the encrypted-balance layer.

## PermanentDelegate cannot seize encrypted balances

`PermanentDelegate` is a mint-level authority that can transfer or burn a holder's **public token balance**. It does not extend to the encrypted confidential balance. A confidential transfer is authorized by the token-account owner and its zero-knowledge proofs are bound to the owner's ElGamal key and current encrypted balance. The permanent delegate cannot sign those instructions or generate the required proofs.

Issuer controls that still work:

- Freeze/thaw the token account (including a default-frozen KYC gate).
- Stop the account from depositing, transferring, or withdrawing while frozen.
- Use `PermanentDelegate` to move/burn any remaining public balance.

Issuer controls that do not work:

- Unilaterally transfer the holder's encrypted confidential balance.
- Unilaterally withdraw the encrypted balance to a public account.
- Use the optional auditor ElGamal key as a seizure key. It decrypts transfer amounts, not the account's full balance, and grants no spending authority.

This means a sanctioned holder's confidential balance can be frozen in place, but cannot be forcibly transferred by the issuer using `PermanentDelegate`. To recover that value, the holder must cooperate and withdraw it, or the product must use a different custody/compliance model. A custodial wallet can retain the relevant owner keys, but that changes the trust and custody model substantially. Do not claim that PermanentDelegate provides full seizure over confidential funds.

## Transfer fees also need a confidential companion extension

A mint with `TransferFeeConfig` and confidential transfers must also initialize `ConfidentialTransferFeeConfig` at mint creation if fees are to apply to confidential transfers without leaking the amount through a plaintext withheld fee. Confidential transfers then use the confidential `TransferWithFee` instruction and proof set, not the plain confidential `Transfer` instruction. Account creation/reallocation must also include the account-side `ConfidentialTransferFeeAmount` extension.

The withheld confidential fee remains encrypted on recipient accounts, is harvested to the mint, and is withdrawn using the fee authority plus the required proof. This has a separate ElGamal public key and secret-key custody requirement from the optional auditor key.

## Consequence for this workspace

The current source is a development baseline, not a complete implementation of the combined regulatory/privacy requirement:

- V2 currently initializes `TransferFeeConfig` and `ConfidentialTransferMint`, but it does **not yet initialize `ConfidentialTransferFeeConfig`**.
- The current confidential transfer wrapper accepts the `Transfer` subinstruction, not the `TransferWithFee` subinstruction.
- The proof router currently exposes one proof/context account, while fee-bearing confidential transfers need multiple proof/context accounts.
- The current seizure wrapper operates on public balances only. It cannot seize encrypted confidential balances by design.

Before claiming that v2 supports fee-bearing confidential transfers, add the confidential fee config initialization, the ElGamal fee-withholding key, account-side confidential fee extension sizing/reallocation, confidential `TransferWithFee` proof handling, and encrypted fee harvest/withdraw lifecycle. Before claiming full sanctions seizure, change the custody/product model or accept that encrypted balances can only be frozen, not seized unilaterally.
