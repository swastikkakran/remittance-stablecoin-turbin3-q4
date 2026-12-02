use anchor_lang::prelude::*;

/// Optional project-level record. Token balances and extension state remain
/// authoritative in Token-2022 accounts, not duplicated here.
#[account]
pub struct MintRegistry {
    pub mint: Pubkey,
    pub issuer: Pubkey,
    pub version: u8,
    pub bump: u8,
}

impl MintRegistry {
    pub const LEN: usize = 32 + 32 + 1 + 1;
}
