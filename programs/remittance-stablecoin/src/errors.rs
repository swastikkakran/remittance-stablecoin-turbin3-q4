use anchor_lang::prelude::*;

#[error_code]
pub enum RemittanceError {
    #[msg("The supplied token program is not Token-2022")]
    InvalidTokenProgram,
    #[msg("The supplied mint does not belong to Token-2022")]
    InvalidMintOwner,
    #[msg("The source token account does not belong to the signer")]
    InvalidSourceOwner,
    #[msg("The source or destination token account is for a different mint")]
    MintMismatch,
    #[msg("The mint is missing its transfer-fee configuration")]
    MissingTransferFeeConfig,
    #[msg("The calculated transfer fee is invalid")]
    InvalidTransferFee,
    #[msg("The confidential instruction data does not match the expected Token-2022 instruction")]
    InvalidConfidentialInstruction,
    #[msg("Confidential proof verification must be supplied by the transaction client")]
    MissingConfidentialProof,
    #[msg("The supplied confidential token account is not owned by the signer")]
    ConfidentialOwnerMismatch,
    #[msg("Invalid mint configuration")]
    InvalidMintConfiguration,
}
