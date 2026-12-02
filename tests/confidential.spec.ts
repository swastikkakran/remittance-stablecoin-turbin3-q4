import { TOKEN_2022_PROGRAM_ID, getAccount } from "@solana/spl-token";
import {
  Keypair,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
} from "@solana/web3.js";
import { expect } from "chai";
import {
  airdrop,
  createToken2022Ata,
  defaultV1Args,
  expectAnchorError,
  expectFailure,
  getProgram,
} from "./helpers";

const CONFIDENTIAL_EXTENSION_TAG = 27;
const CONFIGURE_ACCOUNT_TAG = 2;
const DEPOSIT_TAG = 5;
const WITHDRAW_TAG = 6;
const TRANSFER_TAG = 7;
const APPLY_PENDING_TAG = 8;

describe("remittance-stablecoin: confidential wrappers & guardrails", () => {
  const { program, connection } = getProgram();
  const payer = Keypair.generate();
  const issuer = Keypair.generate();
  const seizureAuthority = Keypair.generate();
  const confidentialAuthority = Keypair.generate();
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const attacker = Keypair.generate();

  const v2Mint = Keypair.generate();
  const v1Mint = Keypair.generate();
  const dummyElGamal = Array.from({ length: 32 }, (_, i) => i + 1);

  let aliceV2Ata: ReturnType<typeof Keypair.generate>["publicKey"];
  let bobV2Ata: ReturnType<typeof Keypair.generate>["publicKey"];
  let aliceV1Ata: ReturnType<typeof Keypair.generate>["publicKey"];

  before(async () => {
    await Promise.all([
      airdrop(connection, payer.publicKey, 5),
      airdrop(connection, alice.publicKey, 2),
      airdrop(connection, bob.publicKey, 2),
      airdrop(connection, attacker.publicKey, 2),
    ]);

    await program.methods
      .createV2Mint({
        ...defaultV1Args({ symbol: "RUSD2" }),
        confidentialAuthority: confidentialAuthority.publicKey,
        withdrawWithheldElgamalPubkey: dummyElGamal,
      })
      .accounts({
        payer: payer.publicKey,
        mint: v2Mint.publicKey,
        issuer: issuer.publicKey,
        seizureAuthority: seizureAuthority.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([payer, v2Mint, issuer])
      .rpc();

    await program.methods
      .createV1Mint(defaultV1Args({ symbol: "RUSD1" }))
      .accounts({
        payer: payer.publicKey,
        mint: v1Mint.publicKey,
        issuer: issuer.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([payer, v1Mint, issuer])
      .rpc();

    // Third-party payer creates ATAs for Alice and Bob
    aliceV2Ata = await createToken2022Ata(
      connection,
      payer,
      v2Mint.publicKey,
      alice.publicKey
    );
    bobV2Ata = await createToken2022Ata(
      connection,
      payer,
      v2Mint.publicKey,
      bob.publicKey
    );
    aliceV1Ata = await createToken2022Ata(
      connection,
      payer,
      v1Mint.publicKey,
      alice.publicKey
    );
  });

  it("allows third-party ATA creation while enforcing owner-only confidential_configure_account", async () => {
    const ataInfo = await getAccount(
      connection,
      aliceV2Ata,
      "confirmed",
      TOKEN_2022_PROGRAM_ID
    );
    expect(ataInfo.owner.toBase58()).to.equal(alice.publicKey.toBase58());

    // Third-party payer cannot configure Alice's confidential account
    await expectAnchorError(
      program.methods
        .confidentialConfigureAccount(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, CONFIGURE_ACCOUNT_TAG, 0])
        )
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          owner: payer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([payer])
        .rpc(),
      "ConfidentialOwnerMismatch"
    );
  });

  it("rejects invalid instruction tags across all confidential wrappers", async () => {
    // Empty & short buffers
    await expectAnchorError(
      program.methods
        .confidentialConfigureAccount(Buffer.from([CONFIDENTIAL_EXTENSION_TAG]))
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "InvalidConfidentialInstruction"
    );

    // Wrong extension tag
    await expectAnchorError(
      program.methods
        .confidentialDeposit(Buffer.from([0, DEPOSIT_TAG, 0]))
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "InvalidConfidentialInstruction"
    );

    // Mismatched sub-instruction tags
    await expectAnchorError(
      program.methods
        .confidentialApplyPending(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, DEPOSIT_TAG, 0])
        )
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "InvalidConfidentialInstruction"
    );

    await expectAnchorError(
      program.methods
        .confidentialTransfer(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, APPLY_PENDING_TAG, 0])
        )
        .accounts({
          source: aliceV2Ata,
          destination: bobV2Ata,
          mint: v2Mint.publicKey,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "InvalidConfidentialInstruction"
    );

    await expectAnchorError(
      program.methods
        .confidentialWithdraw(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, TRANSFER_TAG, 0])
        )
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          destination: bobV2Ata,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "InvalidConfidentialInstruction"
    );
  });

  it("rejects mint mismatch and non-owner signers on confidential transfer and withdraw", async () => {
    await expectAnchorError(
      program.methods
        .confidentialTransfer(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, TRANSFER_TAG, 0])
        )
        .accounts({
          source: aliceV2Ata,
          destination: bobV2Ata,
          mint: v2Mint.publicKey,
          owner: attacker.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([attacker])
        .rpc(),
      "ConfidentialOwnerMismatch"
    );

    // Destination belongs to v1Mint instead of v2Mint
    await expectAnchorError(
      program.methods
        .confidentialTransfer(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, TRANSFER_TAG, 0])
        )
        .accounts({
          source: aliceV2Ata,
          destination: aliceV1Ata,
          mint: v2Mint.publicKey,
          owner: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([alice])
        .rpc(),
      "MintMismatch"
    );

    await expectAnchorError(
      program.methods
        .confidentialWithdraw(
          Buffer.from([CONFIDENTIAL_EXTENSION_TAG, WITHDRAW_TAG, 0])
        )
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          destination: bobV2Ata,
          owner: attacker.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          proofOrInstructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        })
        .signers([attacker])
        .rpc(),
      "ConfidentialOwnerMismatch"
    );
  });

  it("rejects approve_confidential_account on v1 mint and from unauthorized signer", async () => {
    await expectAnchorError(
      program.methods
        .approveConfidentialAccount()
        .accounts({
          tokenAccount: aliceV1Ata,
          mint: v1Mint.publicKey,
          confidentialAuthority: confidentialAuthority.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([confidentialAuthority])
        .rpc(),
      "InvalidMintConfiguration"
    );

    await expectFailure(
      program.methods
        .approveConfidentialAccount()
        .accounts({
          tokenAccount: aliceV2Ata,
          mint: v2Mint.publicKey,
          confidentialAuthority: attacker.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([attacker])
        .rpc()
    );
  });

  // Full ZK-proof-backed E2E confidential lifecycle requires client-generated
  // ElGamal keys and ZK proof instructions/context accounts (see docs/confidential.md).
  it.skip("runs full proof-backed confidential lifecycle: configure -> approve -> deposit -> apply_pending -> transfer -> withdraw", async () => {
    // Requires spl-token-2022 / solana-zk-sdk proof generation on a validator
    // with the ZK ElGamal Proof program enabled.
  });
});
