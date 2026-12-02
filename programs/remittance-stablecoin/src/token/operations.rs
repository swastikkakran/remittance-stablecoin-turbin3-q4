use anchor_lang::{prelude::*, solana_program::program::invoke};
use anchor_spl::token_2022::spl_token_2022;
use spl_token_2022::extension::{
    transfer_fee::TransferFeeConfig,
    BaseStateWithExtensions,
    StateWithExtensions,
};
use spl_token_2022::state::{Account as TokenAccount, Mint};

use crate::{
    errors::RemittanceError,
    instructions::{CloseMint, FreezeAccount, SeizeTransfer, ThawAccount, TransferWithFee},
};

/// Make sure an account really is owned by Token-2022 before parsing it.
fn require_token_2022_owner(account_info: &AccountInfo<'_>) -> Result<()> {
    require_keys_eq!(
        *account_info.owner,
        spl_token_2022::ID,
        RemittanceError::InvalidMintOwner
    );

    Ok(())
}

/// Check that a token account belongs to the mint supplied to the instruction.
/// StateWithExtensions is used because Token-2022 accounts contain TLV data
/// after their base account state.
fn validate_token_account_mint(
    account_info: &AccountInfo<'_>,
    expected_mint: &Pubkey,
) -> Result<()> {
    require_token_2022_owner(account_info)?;

    let account_data = account_info.try_borrow_data()?;
    let account_state = StateWithExtensions::<TokenAccount>::unpack(&account_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;

    require_keys_eq!(
        account_state.base.mint,
        *expected_mint,
        RemittanceError::MintMismatch
    );

    Ok(())
}

/// Confirm that the supplied signer is the mint's freeze authority.
fn validate_freeze_authority(
    mint_info: &AccountInfo<'_>,
    freeze_authority: &Pubkey,
) -> Result<()> {
    require_token_2022_owner(mint_info)?;

    let mint_data = mint_info.try_borrow_data()?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;

    require!(
        mint_state.base.freeze_authority
            == anchor_lang::solana_program::program_option::COption::Some(*freeze_authority),
        RemittanceError::InvalidMintConfiguration
    );

    Ok(())
}

/// Read the active transfer fee from the mint for the current epoch.
/// The fee is deliberately not taken from a client-provided or cached rate.
fn current_transfer_fee(mint_info: &AccountInfo<'_>, amount: u64) -> Result<(u8, u64)> {
    require_token_2022_owner(mint_info)?;

    let mint_data = mint_info.try_borrow_data()?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;

    let fee_config = mint_state
        .get_extension::<TransferFeeConfig>()
        .map_err(|_| error!(RemittanceError::MissingTransferFeeConfig))?;

    let current_epoch = Clock::get()?.epoch;
    let fee = fee_config
        .calculate_epoch_fee(current_epoch, amount)
        .ok_or_else(|| error!(RemittanceError::InvalidTransferFee))?;

    Ok((mint_state.base.decimals, fee))
}

pub fn transfer_with_fee(ctx: Context<TransferWithFee>, amount: u64) -> Result<()> {
    let source_info = ctx.accounts.source.to_account_info();
    let mint_info = ctx.accounts.mint.to_account_info();
    let destination_info = ctx.accounts.destination.to_account_info();
    let authority_info = ctx.accounts.authority.to_account_info();

    validate_token_account_mint(&source_info, mint_info.key)?;
    validate_token_account_mint(&destination_info, mint_info.key)?;

    // A normal transfer must be authorized by the source token-account owner.
    {
        let source_data = source_info.try_borrow_data()?;
        let source_state = StateWithExtensions::<TokenAccount>::unpack(&source_data)
            .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;

        require_keys_eq!(
            source_state.base.owner,
            *authority_info.key,
            RemittanceError::InvalidSourceOwner
        );
    }

    let (decimals, expected_fee) = current_transfer_fee(&mint_info, amount)?;

    let instruction =
        spl_token_2022::extension::transfer_fee::instruction::transfer_checked_with_fee(
            &spl_token_2022::ID,
            source_info.key,
            mint_info.key,
            destination_info.key,
            authority_info.key,
            &[],
            amount,
            decimals,
            expected_fee,
        )?;

    invoke(
        &instruction,
        &[
            source_info,
            mint_info,
            destination_info,
            authority_info,
        ],
    )?;

    Ok(())
}

/// KYC approval thaws one token account. It does not change the mint's
/// DefaultAccountState extension, so newly created accounts remain frozen.
pub fn thaw_account(ctx: Context<ThawAccount>) -> Result<()> {
    let token_account_info = ctx.accounts.token_account.to_account_info();
    let mint_info = ctx.accounts.mint.to_account_info();
    let freeze_authority_info = ctx.accounts.freeze_authority.to_account_info();

    validate_token_account_mint(&token_account_info, mint_info.key)?;
    validate_freeze_authority(&mint_info, freeze_authority_info.key)?;

    let instruction = spl_token_2022::instruction::thaw_account(
        &spl_token_2022::ID,
        token_account_info.key,
        mint_info.key,
        freeze_authority_info.key,
        &[],
    )?;

    invoke(
        &instruction,
        &[
            token_account_info,
            mint_info,
            freeze_authority_info,
        ],
    )?;

    Ok(())
}

pub fn freeze_account(ctx: Context<FreezeAccount>) -> Result<()> {
    let token_account_info = ctx.accounts.token_account.to_account_info();
    let mint_info = ctx.accounts.mint.to_account_info();
    let freeze_authority_info = ctx.accounts.freeze_authority.to_account_info();

    validate_token_account_mint(&token_account_info, mint_info.key)?;
    validate_freeze_authority(&mint_info, freeze_authority_info.key)?;

    let instruction = spl_token_2022::instruction::freeze_account(
        &spl_token_2022::ID,
        token_account_info.key,
        mint_info.key,
        freeze_authority_info.key,
        &[],
    )?;

    invoke(
        &instruction,
        &[
            token_account_info,
            mint_info,
            freeze_authority_info,
        ],
    )?;

    Ok(())
}

/// Move public tokens from a sanctioned account using the mint's permanent
/// delegate. Token-2022 verifies that this signer is the configured delegate.
/// This instruction cannot seize encrypted confidential balances.
pub fn seize_transfer(ctx: Context<SeizeTransfer>, amount: u64) -> Result<()> {
    let source_info = ctx.accounts.source.to_account_info();
    let mint_info = ctx.accounts.mint.to_account_info();
    let destination_info = ctx.accounts.destination.to_account_info();
    let seizure_authority_info = ctx.accounts.seizure_authority.to_account_info();

    validate_token_account_mint(&source_info, mint_info.key)?;
    validate_token_account_mint(&destination_info, mint_info.key)?;

    let (decimals, expected_fee) = current_transfer_fee(&mint_info, amount)?;

    let instruction =
        spl_token_2022::extension::transfer_fee::instruction::transfer_checked_with_fee(
            &spl_token_2022::ID,
            source_info.key,
            mint_info.key,
            destination_info.key,
            seizure_authority_info.key,
            &[],
            amount,
            decimals,
            expected_fee,
        )?;

    invoke(
        &instruction,
        &[
            source_info,
            mint_info,
            destination_info,
            seizure_authority_info,
        ],
    )?;

    Ok(())
}

pub fn close_mint(ctx: Context<CloseMint>) -> Result<()> {
    let mint_info = ctx.accounts.mint.to_account_info();
    let destination_info = ctx.accounts.destination.to_account_info();
    let close_authority_info = ctx.accounts.close_authority.to_account_info();

    require_token_2022_owner(&mint_info)?;

    {
        let mint_data = mint_info.try_borrow_data()?;
        let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
            .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;

        require!(
            mint_state.base.supply == 0,
            RemittanceError::InvalidMintConfiguration
        );
    }

    let instruction = spl_token_2022::instruction::close_account(
        &spl_token_2022::ID,
        mint_info.key,
        destination_info.key,
        close_authority_info.key,
        &[],
    )?;

    invoke(
        &instruction,
        &[
            mint_info,
            destination_info,
            close_authority_info,
        ],
    )?;

    Ok(())
}
