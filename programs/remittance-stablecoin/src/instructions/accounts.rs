use anchor_lang::prelude::*;
use anchor_spl::token_2022::Token2022;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateMintArgs {
    pub decimals: u8,
    pub transfer_fee_basis_points: u16,
    pub maximum_fee: u64,
    pub name: String,
    pub symbol: String,
    pub uri: String,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateV2MintArgs {
    pub decimals: u8,
    pub transfer_fee_basis_points: u16,
    pub maximum_fee: u64,
    pub name: String,
    pub symbol: String,
    pub uri: String,
    /// Confidential transfer mint authority. Must be a normal key, not Token multisig.
    pub confidential_authority: Pubkey,
    /// ElGamal pubkey of the authority allowed to withdraw withheld confidential fees.
    pub withdraw_withheld_elgamal_pubkey: [u8; 32],
}

#[derive(Accounts)]
pub struct CreateV1Mint<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: Created and initialized as a Token-2022 mint in this instruction.
    #[account(mut, signer)]
    pub mint: UncheckedAccount<'info>,
    /// Issuer receives mint/freeze/fee/metadata/close authorities and signs metadata initialization.
    pub issuer: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct CreateV2Mint<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: New replacement mint signer; not the v1 mint.
    #[account(mut, signer)]
    pub mint: UncheckedAccount<'info>,
    /// Issuer receives the preserved v1 authorities and signs metadata initialization.
    pub issuer: Signer<'info>,
    /// CHECK: Permanent delegate / seizure authority.
    pub seizure_authority: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct TransferWithFee<'info> {
    /// CHECK: Parsed with StateWithExtensions<TokenAccount> in the handler.
    #[account(mut)]
    pub source: UncheckedAccount<'info>,
    /// CHECK: Parsed with StateWithExtensions<Mint> in the handler.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Parsed with StateWithExtensions<TokenAccount> in the handler.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    pub authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct ThawAccount<'info> {
    /// CHECK: Parsed with StateWithExtensions<Mint> in the handler.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Parsed with StateWithExtensions<TokenAccount> in the handler.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    pub freeze_authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct FreezeAccount<'info> {
    /// CHECK: Parsed with StateWithExtensions<Mint> in the handler.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Parsed with StateWithExtensions<TokenAccount> in the handler.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    pub freeze_authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}

/// ConfigureAccount and ApplyPendingBalance are account-owner operations.
/// Deposit is also owner-authorized in this example to keep the lifecycle clear.
#[derive(Accounts)]
pub struct ConfidentialAccountOwner<'info> {
    /// CHECK: Token-2022 token account, owner is verified from StateWithExtensions.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    /// CHECK: Token-2022 mint.
    pub mint: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
    /// CHECK: Instructions sysvar or a Token-2022 proof context account is forwarded.
    pub proof_or_instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ConfidentialTransfer<'info> {
    /// CHECK: Source confidential token account; validated in handler.
    #[account(mut)]
    pub source: UncheckedAccount<'info>,
    /// CHECK: Destination confidential token account; validated in handler.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    /// CHECK: Token-2022 mint.
    pub mint: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
    /// CHECK: ZK proof context account / instructions sysvar.
    pub proof_or_instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ConfidentialWithdraw<'info> {
    /// CHECK: Token-2022 confidential token account; owner validated in handler.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    /// CHECK: Mint for the confidential account.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Destination ordinary token account.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
    /// CHECK: ZK proof context account / instructions sysvar.
    pub proof_or_instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ConfidentialApproveAccount<'info> {
    /// CHECK: Token-2022 token account, already configured by its owner.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    /// CHECK: Token-2022 mint with ConfidentialTransferMint extension.
    pub mint: UncheckedAccount<'info>,
    pub confidential_authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct CloseMint<'info> {
    /// CHECK: Token-2022 mint with MintCloseAuthority extension; supply must be zero.
    #[account(mut)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Receives the mint account's rent lamports.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    pub close_authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct SeizeTransfer<'info> {
    /// CHECK: Token-2022 source account for the mint.
    #[account(mut)]
    pub source: UncheckedAccount<'info>,
    /// CHECK: Token-2022 mint with PermanentDelegate extension.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Token-2022 destination account for the same mint.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    pub seizure_authority: Signer<'info>,
    pub token_program: Program<'info, Token2022>,
}
