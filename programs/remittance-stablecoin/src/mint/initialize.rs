use anchor_lang::{prelude::*, solana_program::{program::invoke, system_instruction}};
use anchor_spl::token_interface::{token_metadata_initialize, TokenMetadataInitialize};
use anchor_spl::token_2022::spl_token_2022;
use spl_token_2022::extension::{ExtensionType, StateWithExtensions};
use spl_token_2022::state::Mint;
use crate::{
    constants::*,
    errors::RemittanceError,
    instructions::{CreateMintArgs, CreateV1Mint, CreateV2Mint, CreateV2MintArgs},
};
use spl_token_2022::solana_zk_sdk::encryption::pod::elgamal::PodElGamalPubkey;
const TOKEN_METADATA_FIXED_LEN: usize = 84;

fn validate_metadata(name: &str, symbol: &str, uri: &str) -> Result<()> {
    require!(
        !name.is_empty() && name.len() <= MAX_METADATA_NAME,
        RemittanceError::InvalidMintConfiguration
    );
    require!(
        !symbol.is_empty() && symbol.len() <= MAX_METADATA_SYMBOL,
        RemittanceError::InvalidMintConfiguration
    );
    require!(
        !uri.is_empty() && uri.len() <= MAX_METADATA_URI,
        RemittanceError::InvalidMintConfiguration
    );
    Ok(())
}

fn create_mint_account<'info>(
    payer: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    rent: &Rent,
    space: usize,
) -> Result<()> {
    let lamports = rent.minimum_balance(space);
    let ix = system_instruction::create_account(
        payer.key,
        mint.key,
        lamports,
        space as u64,
        &spl_token_2022::ID,
    );
    invoke(&ix, &[payer.clone(), mint.clone(), system_program.clone()])?;
    Ok(())
}

fn initialize_metadata_pointer<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
) -> Result<()> {
    let ix = spl_token_2022::extension::metadata_pointer::instruction::initialize(
        token_program.key,
        mint.key,
        None,
        Some(*mint.key),
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_default_frozen<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
) -> Result<()> {
    let ix = spl_token_2022::extension::default_account_state::instruction::initialize_default_account_state(
        token_program.key,
        mint.key,
        &spl_token_2022::state::AccountState::Frozen,
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_close_authority<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    authority: &Pubkey,
) -> Result<()> {
    let ix = spl_token_2022::instruction::initialize_mint_close_authority(
        token_program.key,
        mint.key,
        Some(authority),
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_permanent_delegate<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    delegate: &Pubkey,
) -> Result<()> {
    let ix = spl_token_2022::instruction::initialize_permanent_delegate(
        token_program.key,
        mint.key,
        delegate,
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_fee<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    issuer: &Pubkey,
    basis_points: u16,
    maximum_fee: u64,
) -> Result<()> {
    require!(basis_points <= BASIS_POINTS_DENOMINATOR, RemittanceError::InvalidMintConfiguration);
    let ix = spl_token_2022::extension::transfer_fee::instruction::initialize_transfer_fee_config(
        token_program.key,
        mint.key,
        Some(issuer),
        Some(issuer),
        basis_points,
        maximum_fee,
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_confidential_fee<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    authority: &Pubkey,
    withdraw_elgamal: [u8; 32],
) -> Result<()> {
    let ix = spl_token_2022::extension::confidential_transfer_fee::instruction::initialize_confidential_transfer_fee_config(
        token_program.key,
        mint.key,
        Some(*authority),
        &PodElGamalPubkey::from(withdraw_elgamal),
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_mint<'info>(
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    issuer: &Pubkey,
    decimals: u8,
) -> Result<()> {
    let ix = spl_token_2022::instruction::initialize_mint2(
        token_program.key,
        mint.key,
        issuer,
        Some(issuer),
        decimals,
    )?;
    invoke(&ix, &[mint.clone(), token_program.clone()])?;
    Ok(())
}

fn initialize_token_metadata<'info>(
    payer: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    issuer: &AccountInfo<'info>,
    name: String,
    symbol: String,
    uri: String,
) -> Result<()> {
    // TokenMetadata is variable length. Allocate the fixed extension area with
    // try_calculate_account_len, then fund the additional TLV bytes before the
    // Token-2022 metadata interface reallocates the mint.
    let variable_len = TOKEN_METADATA_FIXED_LEN
        .checked_add(name.len()).and_then(|v| v.checked_add(symbol.len()))
        .and_then(|v| v.checked_add(uri.len()))
        .ok_or_else(|| error!(RemittanceError::InvalidMintConfiguration))?;
    let additional_lamports = Rent::get()?.minimum_balance(mint.data_len() + variable_len)
        .saturating_sub(mint.lamports());
    if additional_lamports > 0 {
        let transfer_ix = system_instruction::transfer(payer.key, mint.key, additional_lamports);
        invoke(&transfer_ix, &[payer.clone(), mint.clone(), system_program.clone()])?;
    }
    token_metadata_initialize(
        CpiContext::new(
            *token_program.key,
            TokenMetadataInitialize {
                program_id: token_program.clone(),
                metadata: mint.clone(),
                update_authority: issuer.clone(),
                mint_authority: issuer.clone(),
                mint: mint.clone(),
            },
        ),
        name,
        symbol,
        uri,
    )?;
    Ok(())
}

pub fn create_v1(ctx: Context<CreateV1Mint>, args: CreateMintArgs) -> Result<()> {
    validate_metadata(&args.name, &args.symbol, &args.uri)?;
    require!(
        args.transfer_fee_basis_points <= BASIS_POINTS_DENOMINATOR,
        RemittanceError::InvalidMintConfiguration
    );

    let extension_types = [
        ExtensionType::TransferFeeConfig,
        ExtensionType::MetadataPointer,
        ExtensionType::DefaultAccountState,
        ExtensionType::MintCloseAuthority,
    ];
    let space = ExtensionType::try_calculate_account_len::<Mint>(&extension_types)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    create_mint_account(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.mint.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &ctx.accounts.rent,
        space,
    )?;

    let mint = ctx.accounts.mint.to_account_info();
    let token_program = ctx.accounts.token_program.to_account_info();
    let issuer = ctx.accounts.issuer.key();

    // Every fixed-length extension initialization occurs before InitializeMint.
    initialize_fee(&mint, &token_program, &issuer, args.transfer_fee_basis_points, args.maximum_fee)?;
    initialize_metadata_pointer(&mint, &token_program)?;
    initialize_default_frozen(&mint, &token_program)?;
    initialize_close_authority(&mint, &token_program, &issuer)?;
    initialize_mint(&mint, &token_program, &issuer, args.decimals)?;

    // Variable-length TokenMetadata is initialized after InitializeMint.
    initialize_token_metadata(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &mint,
        &token_program,
        &ctx.accounts.issuer.to_account_info(),
        args.name,
        args.symbol,
        args.uri,
    )?;

    // Enforce extension-aware state parsing; no raw Mint::unpack is used.
    let data = mint.try_borrow_data()?;
    let parsed = StateWithExtensions::<Mint>::unpack(&data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    require!(parsed.base.decimals == args.decimals, RemittanceError::InvalidMintConfiguration);
    Ok(())
}

pub fn create_v2(ctx: Context<CreateV2Mint>, args: CreateV2MintArgs) -> Result<()> {
    validate_metadata(&args.name, &args.symbol, &args.uri)?;
    require!(
        args.transfer_fee_basis_points <= BASIS_POINTS_DENOMINATOR,
        RemittanceError::InvalidMintConfiguration
    );

    // Confidential mint configuration is initialized before InitializeMint.
    // No auditor key is configured in this baseline; this can be added once
    // the issuer has generated and custody-reviewed an ElGamal auditor key.
    let extension_types = [
        ExtensionType::TransferFeeConfig,
        ExtensionType::MetadataPointer,
        ExtensionType::DefaultAccountState,
        ExtensionType::MintCloseAuthority,
        ExtensionType::PermanentDelegate,
        ExtensionType::ConfidentialTransferMint,
        ExtensionType::ConfidentialTransferFeeConfig, 
    ];
    let space = ExtensionType::try_calculate_account_len::<Mint>(&extension_types)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    create_mint_account(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.mint.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &ctx.accounts.rent,
        space,
    )?;

    let mint = ctx.accounts.mint.to_account_info();
    let token_program = ctx.accounts.token_program.to_account_info();
    let issuer = ctx.accounts.issuer.key();

    // The extension init order is deliberate: all pre-InitializeMint TLVs first.
    initialize_fee(&mint, &token_program, &issuer, args.transfer_fee_basis_points, args.maximum_fee)?;
    initialize_metadata_pointer(&mint, &token_program)?;
    initialize_default_frozen(&mint, &token_program)?;
    initialize_close_authority(&mint, &token_program, &issuer)?;
    initialize_permanent_delegate(&mint, &token_program, &ctx.accounts.seizure_authority.key())?;

    // Manual approval means auto_approve_new_accounts = false.
    // This raw builder call is isolated because Token-2022's confidential
    // extension is proof-system versioned; the client must use the exact same
    // interface crate version as this program when preparing the ElGamal key.
    let confidential_ix = spl_token_2022::extension::confidential_transfer::instruction::initialize_mint(
        token_program.key,
        mint.key,
        Some(args.confidential_authority),
        false,
        None,
    )?;
    invoke(&confidential_ix, &[mint.clone(), token_program.clone()])?;

    initialize_confidential_fee(&mint, &token_program, &issuer, args.withdraw_withheld_elgamal_pubkey)?;
        
    initialize_mint(&mint, &token_program, &issuer, args.decimals)?;
    initialize_token_metadata(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &mint,
        &token_program,
        &ctx.accounts.issuer.to_account_info(),
        args.name,
        args.symbol,
        args.uri,
    )?;

    let data = mint.try_borrow_data()?;
    let parsed = StateWithExtensions::<Mint>::unpack(&data)
        .map_err(|_| error!(RemittanceError::InvalidMintConfiguration))?;
    require!(parsed.base.decimals == args.decimals, RemittanceError::InvalidMintConfiguration);
    Ok(())
}
