use anchor_lang::{prelude::*, solana_program::{instruction::{AccountMeta, Instruction}, program::invoke}};
use anchor_spl::token_2022::spl_token_2022;
use spl_token_2022::extension::{BaseStateWithExtensions, StateWithExtensions};
use spl_token_2022::state::{Account as TokenState, Mint};
use crate::{errors::RemittanceError, instructions::{ConfidentialAccountOwner, ConfidentialApproveAccount, ConfidentialTransfer, ConfidentialWithdraw}};

// Token-2022 top-level instruction discriminator for the confidential-transfer
// extension is stable in the packed instruction format. Sub-instruction tags:
// ConfigureAccount=2, Deposit=5, Withdraw=6, Transfer=7, ApplyPendingBalance=8.
const CONFIDENTIAL_EXTENSION_TAG: u8 = 27;
const CONFIGURE_ACCOUNT_TAG: u8 = 2;
const DEPOSIT_TAG: u8 = 5;
const WITHDRAW_TAG: u8 = 6;
const TRANSFER_TAG: u8 = 7;
const APPLY_PENDING_TAG: u8 = 8;

fn validate_ix(data: &[u8], expected_subtag: u8) -> Result<()> {
    require!(data.len() >= 2, RemittanceError::InvalidConfidentialInstruction);
    require!(data[0] == CONFIDENTIAL_EXTENSION_TAG && data[1] == expected_subtag, RemittanceError::InvalidConfidentialInstruction);
    Ok(())
}

fn validate_mint_and_owner(token_account: &AccountInfo, mint: &AccountInfo, owner: &Pubkey) -> Result<()> {
    require_keys_eq!(*token_account.owner, spl_token_2022::ID, RemittanceError::InvalidMintOwner);
    require_keys_eq!(*mint.owner, spl_token_2022::ID, RemittanceError::InvalidMintOwner);
    let account_data = token_account.try_borrow_data()?;
    let account_state = StateWithExtensions::<TokenState>::unpack(&account_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    require_keys_eq!(account_state.base.owner, *owner, RemittanceError::ConfidentialOwnerMismatch);
    require_keys_eq!(account_state.base.mint, *mint.key, RemittanceError::MintMismatch);
    drop(account_data);
    let mint_data = mint.try_borrow_data()?;
    let _mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    Ok(())
}

fn invoke_confidential<'info>(
    token_program: &AccountInfo<'info>,
    data: Vec<u8>,
    accounts: Vec<AccountInfo<'info>>,
    metas: Vec<AccountMeta>,
) -> Result<()> {
    let ix = Instruction { program_id: *token_program.key, accounts: metas, data };
    let mut infos = accounts;
    infos.push(token_program.clone());
    invoke(&ix, &infos)?;
    Ok(())
}


pub fn approve_account(ctx: Context<ConfidentialApproveAccount>) -> Result<()> {
    require_keys_eq!(*ctx.accounts.token_account.to_account_info().owner, spl_token_2022::ID, RemittanceError::InvalidMintOwner);
    require_keys_eq!(*ctx.accounts.mint.to_account_info().owner, spl_token_2022::ID, RemittanceError::InvalidMintOwner);
    let mint_data = ctx.accounts.mint.try_borrow_data()?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    let _confidential_extension = mint_state.get_extension::<spl_token_2022::extension::confidential_transfer::ConfidentialTransferMint>()
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    // Token-2022 remains authoritative for the configured confidential authority;
    // its processor validates the signer on the ApproveAccount CPI.
    drop(mint_data);
    let ix = spl_token_2022::extension::confidential_transfer::instruction::approve_account(
        &spl_token_2022::ID,
        &ctx.accounts.token_account.key(),
        &ctx.accounts.mint.key(),
        &ctx.accounts.confidential_authority.key(),
        &[],
    )?;
    invoke(&ix, &[
        ctx.accounts.token_account.to_account_info(),
        ctx.accounts.mint.to_account_info(),
        ctx.accounts.confidential_authority.to_account_info(),
    ])?;
    Ok(())
}

pub fn configure_account(ctx: Context<ConfidentialAccountOwner>, instruction_data: Vec<u8>) -> Result<()> {
    validate_ix(&instruction_data, CONFIGURE_ACCOUNT_TAG)?;
    validate_mint_and_owner(&ctx.accounts.token_account.to_account_info(), &ctx.accounts.mint.to_account_info(), &ctx.accounts.owner.key())?;
    invoke_confidential(
        &ctx.accounts.token_program.to_account_info(),
        instruction_data,
        vec![ctx.accounts.token_account.to_account_info(), ctx.accounts.mint.to_account_info(), ctx.accounts.proof_or_instructions.to_account_info(), ctx.accounts.owner.to_account_info()],
        vec![
            AccountMeta::new(ctx.accounts.token_account.key(), false),
            AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            AccountMeta::new_readonly(ctx.accounts.proof_or_instructions.key(), false),
            AccountMeta::new_readonly(ctx.accounts.owner.key(), true),
        ],
    )
}

pub fn deposit(ctx: Context<ConfidentialAccountOwner>, instruction_data: Vec<u8>) -> Result<()> {
    validate_ix(&instruction_data, DEPOSIT_TAG)?;
    validate_mint_and_owner(&ctx.accounts.token_account.to_account_info(), &ctx.accounts.mint.to_account_info(), &ctx.accounts.owner.key())?;
    invoke_confidential(
        &ctx.accounts.token_program.to_account_info(), instruction_data,
        vec![ctx.accounts.token_account.to_account_info(), ctx.accounts.mint.to_account_info(), ctx.accounts.owner.to_account_info()],
        vec![AccountMeta::new(ctx.accounts.token_account.key(), false), AccountMeta::new_readonly(ctx.accounts.mint.key(), false), AccountMeta::new_readonly(ctx.accounts.owner.key(), true)],
    )
}

pub fn apply_pending(ctx: Context<ConfidentialAccountOwner>, instruction_data: Vec<u8>) -> Result<()> {
    validate_ix(&instruction_data, APPLY_PENDING_TAG)?;
    validate_mint_and_owner(&ctx.accounts.token_account.to_account_info(), &ctx.accounts.mint.to_account_info(), &ctx.accounts.owner.key())?;
    invoke_confidential(
        &ctx.accounts.token_program.to_account_info(), instruction_data,
        vec![ctx.accounts.token_account.to_account_info(), ctx.accounts.owner.to_account_info()],
        vec![AccountMeta::new(ctx.accounts.token_account.key(), false), AccountMeta::new_readonly(ctx.accounts.owner.key(), true)],
    )
}

pub fn transfer(ctx: Context<ConfidentialTransfer>, instruction_data: Vec<u8>) -> Result<()> {
    validate_ix(&instruction_data, TRANSFER_TAG)?;
    validate_mint_and_owner(&ctx.accounts.source.to_account_info(), &ctx.accounts.mint.to_account_info(), &ctx.accounts.owner.key())?;
    // Destination must be a confidential account for this mint. Its base owner
    // may differ from the sender, so validate mint but not owner.
    require_keys_eq!(*ctx.accounts.destination.to_account_info().owner, spl_token_2022::ID, RemittanceError::InvalidMintOwner);
    let destination_data = ctx.accounts.destination.try_borrow_data()?;
    let destination_state = StateWithExtensions::<TokenState>::unpack(&destination_data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    require_keys_eq!(destination_state.base.mint, ctx.accounts.mint.key(), RemittanceError::MintMismatch);
    drop(destination_data);

    invoke_confidential(
        &ctx.accounts.token_program.to_account_info(), instruction_data,
        vec![ctx.accounts.source.to_account_info(), ctx.accounts.mint.to_account_info(), ctx.accounts.destination.to_account_info(), ctx.accounts.proof_or_instructions.to_account_info(), ctx.accounts.owner.to_account_info()],
        vec![
            AccountMeta::new(ctx.accounts.source.key(), false),
            AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            AccountMeta::new(ctx.accounts.destination.key(), false),
            AccountMeta::new_readonly(ctx.accounts.proof_or_instructions.key(), false),
            AccountMeta::new_readonly(ctx.accounts.owner.key(), true),
        ],
    )
}

pub fn withdraw(ctx: Context<ConfidentialWithdraw>, instruction_data: Vec<u8>) -> Result<()> {
    validate_ix(&instruction_data, WITHDRAW_TAG)?;
    validate_mint_and_owner(&ctx.accounts.token_account.to_account_info(), &ctx.accounts.mint.to_account_info(), &ctx.accounts.owner.key())?;
    // Caller must first submit ApplyPendingBalance. Token-2022 validates the
    // confidential available balance and the withdrawal ZK proof itself.
    invoke_confidential(
        &ctx.accounts.token_program.to_account_info(), instruction_data,
        vec![ctx.accounts.token_account.to_account_info(), ctx.accounts.mint.to_account_info(), ctx.accounts.destination.to_account_info(), ctx.accounts.proof_or_instructions.to_account_info(), ctx.accounts.owner.to_account_info()],
        vec![
            AccountMeta::new(ctx.accounts.token_account.key(), false),
            AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            AccountMeta::new(ctx.accounts.destination.key(), false),
            AccountMeta::new_readonly(ctx.accounts.proof_or_instructions.key(), false),
            AccountMeta::new_readonly(ctx.accounts.owner.key(), true),
        ],
    )
}
