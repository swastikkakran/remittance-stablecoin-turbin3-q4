use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod instructions;
pub mod state;
pub mod mint;
pub mod token;
pub mod confidential;

declare_id!("Fg6PaFpoGXkYsidMpWxTWqkZ5zZ8v8kKQ8s8q3uJ4f1");

#[program]
pub mod remittance_stablecoin {
    use super::*;

    /// Create the v1 Token-2022 mint. The mint account is supplied as a signer
    /// keypair; extension initialization instructions are executed before
    /// InitializeMint, as required by Token-2022.
    pub fn create_v1_mint(ctx: Context<CreateV1Mint>, args: CreateMintArgs) -> Result<()> {
        mint::create_v1(ctx, args)
    }

    /// Create the v2 replacement mint. This is a new mint, not an in-place
    /// upgrade of v1. Confidential transfer support is initialized with manual
    /// account approval.
    pub fn create_v2_mint(ctx: Context<CreateV2Mint>, args: CreateV2MintArgs) -> Result<()> {
        mint::create_v2(ctx, args)
    }

    /// Token-2022 transfer-fee-aware transfer. Fee is derived for the current
    /// epoch from the on-chain TransferFeeConfig, never from a cached rate.
    pub fn transfer_with_fee(ctx: Context<TransferWithFee>, amount: u64) -> Result<()> {
        token::transfer_with_fee(ctx, amount)
    }

    /// KYC approval is an individual-account thaw. This does not modify the
    /// mint's DefaultAccountState extension.
    pub fn approve_kyc_and_thaw(ctx: Context<ThawAccount>) -> Result<()> {
        token::thaw_account(ctx)
    }

    pub fn freeze_account(ctx: Context<FreezeAccount>) -> Result<()> {
        token::freeze_account(ctx)
    }

    pub fn close_decommissioned_mint(ctx: Context<CloseMint>) -> Result<()> {
        token::close_mint(ctx)
    }

    pub fn seize_sanctioned_balance(ctx: Context<SeizeTransfer>, amount: u64) -> Result<()> {
        token::seize_transfer(ctx, amount)
    }

    /// Confidential operations are CPI-forwarded to Token-2022. The caller
    /// must include the corresponding ZK proof verification instruction or
    /// proof context account in the same transaction. See docs/confidential.md.
    pub fn approve_confidential_account(ctx: Context<ConfidentialApproveAccount>) -> Result<()> {
        confidential::approve_account(ctx)
    }

    pub fn confidential_configure_account(
        ctx: Context<ConfidentialAccountOwner>,
        instruction_data: Vec<u8>,
    ) -> Result<()> {
        confidential::configure_account(ctx, instruction_data)
    }

    pub fn confidential_deposit(
        ctx: Context<ConfidentialAccountOwner>,
        instruction_data: Vec<u8>,
    ) -> Result<()> {
        confidential::deposit(ctx, instruction_data)
    }

    pub fn confidential_apply_pending(
        ctx: Context<ConfidentialAccountOwner>,
        instruction_data: Vec<u8>,
    ) -> Result<()> {
        confidential::apply_pending(ctx, instruction_data)
    }

    pub fn confidential_transfer(
        ctx: Context<ConfidentialTransfer>,
        instruction_data: Vec<u8>,
    ) -> Result<()> {
        confidential::transfer(ctx, instruction_data)
    }

    pub fn confidential_withdraw(
        ctx: Context<ConfidentialWithdraw>,
        instruction_data: Vec<u8>,
    ) -> Result<()> {
        confidential::withdraw(ctx, instruction_data)
    }
}

pub use instructions::*;
