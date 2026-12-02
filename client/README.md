# Client integration

The client should use the Token-2022 SDK matching the program's Token-2022 interface version to:

- create and sign for the mint keypair;
- build a v1/v2 mint initialization transaction (including account creation, all extension initializers, then `InitializeMint`, then variable-length TokenMetadata initialization);
- create ATAs for users (any payer may create the ATA);
- construct the confidential ZK proof instructions and context-state accounts;
- call `ConfigureAccount` only with the token-account owner signature;
- request issuer `ApproveAccount` when manual approval is enabled;
- perform deposit → apply pending → confidential transfer → apply pending → withdraw.

Do not build confidential proofs by hand or hardcode proof instruction offsets. Use the Token-2022 confidential-transfer proof builder and test exact instruction ordering on a local validator.
