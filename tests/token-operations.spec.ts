import { BN } from "@anchor-lang/core";
import {
  AccountState,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAccount as createSplTokenAccount,
  createInitializeMint2Instruction,
  createMint as createSplMint,
  getAccount,
  getDefaultAccountState,
  getMint,
  getMintLen,
  getTransferFeeAmount,
} from "@solana/spl-token";
import {
  Keypair,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { expect } from "chai";
import {
  airdrop,
  burnTokens,
  createToken2022Ata,
  defaultV1Args,
  expectAnchorError,
  expectFailure,
  getProgram,
  mintTokens,
} from "./helpers";

describe("remittance-stablecoin: token operations", () => {
  const { program, connection } = getProgram();
  const payer = Keypair.generate();
  const issuer = Keypair.generate();
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const attacker = Keypair.generate();

  before(async () => {
    await Promise.all([
      airdrop(connection, payer.publicKey, 10),
      airdrop(connection, alice.publicKey, 2),
      airdrop(connection, bob.publicKey, 2),
      airdrop(connection, attacker.publicKey, 2),
    ]);
  });

  describe("KYC thaw, freeze, and transfer_with_fee (v1)", () => {
    const v1Mint = Keypair.generate();
    const otherMint = Keypair.generate();
    let aliceAta: ReturnType<typeof Keypair.generate>["publicKey"];
    let bobAta: ReturnType<typeof Keypair.generate>["publicKey"];
    let aliceOtherAta: ReturnType<typeof Keypair.generate>["publicKey"];

    before(async () => {
      // 50 bps (0.5%), max fee = 10_000_000 (10 tokens at 6 decimals)
      await program.methods
        .createV1Mint(
          defaultV1Args({
            decimals: 6,
            transferFeeBasisPoints: 50,
            maximumFee: new BN(10_000_000),
          })
        )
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

      await program.methods
        .createV1Mint(defaultV1Args({ symbol: "OTH" }))
        .accounts({
          payer: payer.publicKey,
          mint: otherMint.publicKey,
          issuer: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([payer, otherMint, issuer])
        .rpc();

      aliceAta = await createToken2022Ata(
        connection,
        payer,
        v1Mint.publicKey,
        alice.publicKey
      );
      aliceOtherAta = await createToken2022Ata(
        connection,
        payer,
        otherMint.publicKey,
        alice.publicKey
      );
    });

    it("creates new ATAs in Frozen state by default and preserves DefaultAccountState after thawing one account", async () => {
      const aliceInfoBefore = await getAccount(
        connection,
        aliceAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(aliceInfoBefore.isFrozen).to.be.true;

      // Thaw Alice's ATA via KYC approval
      await program.methods
        .approveKycAndThaw()
        .accounts({
          mint: v1Mint.publicKey,
          tokenAccount: aliceAta,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();

      const aliceInfoAfter = await getAccount(
        connection,
        aliceAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(aliceInfoAfter.isFrozen).to.be.false;

      // Mint's DefaultAccountState must still be Frozen for newly created ATAs
      const mintInfo = await getMint(
        connection,
        v1Mint.publicKey,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(getDefaultAccountState(mintInfo)!.state).to.equal(
        AccountState.Frozen
      );

      bobAta = await createToken2022Ata(
        connection,
        payer,
        v1Mint.publicKey,
        bob.publicKey
      );
      const bobInfo = await getAccount(
        connection,
        bobAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(bobInfo.isFrozen).to.be.true;

      // Thaw Bob's ATA as well for subsequent transfer tests
      await program.methods
        .approveKycAndThaw()
        .accounts({
          mint: v1Mint.publicKey,
          tokenAccount: bobAta,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();
    });

    it("rejects thaw from unauthorized freeze_authority and mint mismatch", async () => {
      await expectAnchorError(
        program.methods
          .approveKycAndThaw()
          .accounts({
            mint: v1Mint.publicKey,
            tokenAccount: bobAta,
            freezeAuthority: attacker.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([attacker])
          .rpc(),
        "InvalidMintConfiguration"
      );

      await expectAnchorError(
        program.methods
          .approveKycAndThaw()
          .accounts({
            mint: v1Mint.publicKey,
            tokenAccount: aliceOtherAta,
            freezeAuthority: issuer.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([issuer])
          .rpc(),
        "MintMismatch"
      );
    });

    it("calculates and withholds current-epoch transfer fee", async () => {
      await mintTokens(
        connection,
        payer,
        v1Mint.publicKey,
        aliceAta,
        issuer,
        5_000_000n
      );

      // 1_000_000 * 50 / 10_000 = 5_000 fee; Bob receives 995_000
      const transferAmount = new BN(1_000_000);
      await program.methods
        .transferWithFee(transferAmount)
        .accounts({
          source: aliceAta,
          mint: v1Mint.publicKey,
          destination: bobAta,
          authority: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([alice])
        .rpc();

      const aliceAccount = await getAccount(
        connection,
        aliceAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const bobAccount = await getAccount(
        connection,
        bobAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(aliceAccount.amount).to.equal(4_000_000n);
      expect(bobAccount.amount).to.equal(995_000n);

      const feeAmount = getTransferFeeAmount(bobAccount);
      expect(feeAmount).to.not.be.null;
      expect(feeAmount!.withheldAmount).to.equal(5_000n);
    });

    it("caps transfer fee at maximum_fee", async () => {
      // Mint 10_000_000_000 (10,000 tokens); 0.5% would be 50_000_000,
      // but maximum_fee is 10_000_000.
      const largeAmount = 10_000_000_000n;
      await mintTokens(
        connection,
        payer,
        v1Mint.publicKey,
        aliceAta,
        issuer,
        largeAmount
      );

      const bobBefore = await getAccount(
        connection,
        bobAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const withheldBefore = getTransferFeeAmount(bobBefore)!.withheldAmount;

      await program.methods
        .transferWithFee(new BN(largeAmount.toString()))
        .accounts({
          source: aliceAta,
          mint: v1Mint.publicKey,
          destination: bobAta,
          authority: alice.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([alice])
        .rpc();

      const bobAfter = await getAccount(
        connection,
        bobAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const withheldAfter = getTransferFeeAmount(bobAfter)!.withheldAmount;

      expect(bobAfter.amount - bobBefore.amount).to.equal(
        largeAmount - 10_000_000n
      );
      expect(withheldAfter - withheldBefore).to.equal(10_000_000n);
    });

    it("rejects transfer_with_fee from wrong owner or mismatched mint", async () => {
      await expectAnchorError(
        program.methods
          .transferWithFee(new BN(1000))
          .accounts({
            source: aliceAta,
            mint: v1Mint.publicKey,
            destination: bobAta,
            authority: attacker.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([attacker])
          .rpc(),
        "InvalidSourceOwner"
      );

      await expectAnchorError(
        program.methods
          .transferWithFee(new BN(1000))
          .accounts({
            source: aliceAta,
            mint: v1Mint.publicKey,
            destination: aliceOtherAta,
            authority: alice.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([alice])
          .rpc(),
        "MintMismatch"
      );
    });

    it("rejects transfer_with_fee for non-Token-2022 mint and Token-2022 mint without TransferFeeConfig", async () => {
      // Standard SPL Token mint (wrong owner)
      const splMint = await createSplMint(
        connection,
        payer,
        issuer.publicKey,
        null,
        6,
        undefined,
        undefined,
        TOKEN_PROGRAM_ID
      );
      const splSource = await createSplTokenAccount(
        connection,
        payer,
        splMint,
        alice.publicKey,
        Keypair.generate(),
        undefined,
        TOKEN_PROGRAM_ID
      );
      const splDest = await createSplTokenAccount(
        connection,
        payer,
        splMint,
        bob.publicKey,
        Keypair.generate(),
        undefined,
        TOKEN_PROGRAM_ID
      );

      await expectAnchorError(
        program.methods
          .transferWithFee(new BN(100))
          .accounts({
            source: splSource,
            mint: splMint,
            destination: splDest,
            authority: alice.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([alice])
          .rpc(),
        "InvalidMintOwner"
      );

      // Plain Token-2022 mint with no TransferFeeConfig extension
      const plain2022Mint = Keypair.generate();
      const mintLen = getMintLen([]);
      const lamports = await connection.getMinimumBalanceForRentExemption(
        mintLen
      );
      const createPlainTx = new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: payer.publicKey,
          newAccountPubkey: plain2022Mint.publicKey,
          space: mintLen,
          lamports,
          programId: TOKEN_2022_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(
          plain2022Mint.publicKey,
          6,
          issuer.publicKey,
          null,
          TOKEN_2022_PROGRAM_ID
        )
      );
      await sendAndConfirmTransaction(connection, createPlainTx, [
        payer,
        plain2022Mint,
      ]);

      const plainAlice = await createToken2022Ata(
        connection,
        payer,
        plain2022Mint.publicKey,
        alice.publicKey
      );
      const plainBob = await createToken2022Ata(
        connection,
        payer,
        plain2022Mint.publicKey,
        bob.publicKey
      );

      await expectAnchorError(
        program.methods
          .transferWithFee(new BN(100))
          .accounts({
            source: plainAlice,
            mint: plain2022Mint.publicKey,
            destination: plainBob,
            authority: alice.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([alice])
          .rpc(),
        "MissingTransferFeeConfig"
      );
    });

    it("freezes an account and blocks transfers until thawed again", async () => {
      await program.methods
        .freezeAccount()
        .accounts({
          mint: v1Mint.publicKey,
          tokenAccount: aliceAta,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();

      const frozenInfo = await getAccount(
        connection,
        aliceAta,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(frozenInfo.isFrozen).to.be.true;

      await expectFailure(
        program.methods
          .transferWithFee(new BN(1000))
          .accounts({
            source: aliceAta,
            mint: v1Mint.publicKey,
            destination: bobAta,
            authority: alice.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([alice])
          .rpc()
      );
    });
  });

  describe("seize_sanctioned_balance (v2 PermanentDelegate)", () => {
    const v2Mint = Keypair.generate();
    const v1Mint = Keypair.generate();
    const seizureAuthority = Keypair.generate();
    const confidentialAuthority = Keypair.generate();
    const dummyElGamal = Array.from({ length: 32 }, (_, i) => i + 1);

    let aliceV2Ata: ReturnType<typeof Keypair.generate>["publicKey"];
    let treasuryV2Ata: ReturnType<typeof Keypair.generate>["publicKey"];

    before(async () => {
      await program.methods
        .createV2Mint({
          ...defaultV1Args({ transferFeeBasisPoints: 50 }),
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
        .createV1Mint(defaultV1Args({ symbol: "V1S" }))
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

      aliceV2Ata = await createToken2022Ata(
        connection,
        payer,
        v2Mint.publicKey,
        alice.publicKey
      );
      treasuryV2Ata = await createToken2022Ata(
        connection,
        payer,
        v2Mint.publicKey,
        issuer.publicKey
      );

      for (const ata of [aliceV2Ata, treasuryV2Ata]) {
        await program.methods
          .approveKycAndThaw()
          .accounts({
            mint: v2Mint.publicKey,
            tokenAccount: ata,
            freezeAuthority: issuer.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([issuer])
          .rpc();
      }

      await mintTokens(
        connection,
        payer,
        v2Mint.publicKey,
        aliceV2Ata,
        issuer,
        2_000_000n
      );
    });

    it("allows permanent delegate to seize public balance without holder signature", async () => {
      await program.methods
        .seizeSanctionedBalance(new BN(1_000_000))
        .accounts({
          source: aliceV2Ata,
          mint: v2Mint.publicKey,
          destination: treasuryV2Ata,
          seizureAuthority: seizureAuthority.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([seizureAuthority])
        .rpc();

      const aliceAccount = await getAccount(
        connection,
        aliceV2Ata,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const treasuryAccount = await getAccount(
        connection,
        treasuryV2Ata,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(aliceAccount.amount).to.equal(1_000_000n);
      expect(treasuryAccount.amount).to.equal(995_000n);
      expect(getTransferFeeAmount(treasuryAccount)!.withheldAmount).to.equal(
        5_000n
      );
    });

    it("rejects seizure from unauthorized signer and on v1 mint without PermanentDelegate", async () => {
      await expectFailure(
        program.methods
          .seizeSanctionedBalance(new BN(100_000))
          .accounts({
            source: aliceV2Ata,
            mint: v2Mint.publicKey,
            destination: treasuryV2Ata,
            seizureAuthority: attacker.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([attacker])
          .rpc()
      );

      const aliceV1 = await createToken2022Ata(
        connection,
        payer,
        v1Mint.publicKey,
        alice.publicKey
      );
      const bobV1 = await createToken2022Ata(
        connection,
        payer,
        v1Mint.publicKey,
        bob.publicKey
      );
      await program.methods
        .approveKycAndThaw()
        .accounts({
          mint: v1Mint.publicKey,
          tokenAccount: aliceV1,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();
      await program.methods
        .approveKycAndThaw()
        .accounts({
          mint: v1Mint.publicKey,
          tokenAccount: bobV1,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();
      await mintTokens(
        connection,
        payer,
        v1Mint.publicKey,
        aliceV1,
        issuer,
        10_000n
      );

      await expectFailure(
        program.methods
          .seizeSanctionedBalance(new BN(1_000))
          .accounts({
            source: aliceV1,
            mint: v1Mint.publicKey,
            destination: bobV1,
            seizureAuthority: issuer.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([issuer])
          .rpc()
      );
    });
  });

  describe("close_decommissioned_mint", () => {
    const closeMint = Keypair.generate();
    let holderAta: ReturnType<typeof Keypair.generate>["publicKey"];

    before(async () => {
      await program.methods
        .createV1Mint(defaultV1Args({ symbol: "CLOSE" }))
        .accounts({
          payer: payer.publicKey,
          mint: closeMint.publicKey,
          issuer: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([payer, closeMint, issuer])
        .rpc();

      holderAta = await createToken2022Ata(
        connection,
        payer,
        closeMint.publicKey,
        alice.publicKey
      );
      await program.methods
        .approveKycAndThaw()
        .accounts({
          mint: closeMint.publicKey,
          tokenAccount: holderAta,
          freezeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();
      await mintTokens(
        connection,
        payer,
        closeMint.publicKey,
        holderAta,
        issuer,
        500_000n
      );
    });

    it("rejects closing a mint while supply > 0", async () => {
      await expectAnchorError(
        program.methods
          .closeDecommissionedMint()
          .accounts({
            mint: closeMint.publicKey,
            destination: issuer.publicKey,
            closeAuthority: issuer.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([issuer])
          .rpc(),
        "InvalidMintConfiguration"
      );
    });

    it("rejects wrong close_authority and closes mint after supply is burned to 0", async () => {
      await burnTokens(
        connection,
        payer,
        holderAta,
        closeMint.publicKey,
        alice,
        500_000n
      );

      await expectFailure(
        program.methods
          .closeDecommissionedMint()
          .accounts({
            mint: closeMint.publicKey,
            destination: attacker.publicKey,
            closeAuthority: attacker.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([attacker])
          .rpc()
      );

      const destBefore = await connection.getBalance(
        issuer.publicKey,
        "confirmed"
      );
      const mintLamports = (
        await connection.getAccountInfo(closeMint.publicKey, "confirmed")
      )!.lamports;

      await program.methods
        .closeDecommissionedMint()
        .accounts({
          mint: closeMint.publicKey,
          destination: issuer.publicKey,
          closeAuthority: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .signers([issuer])
        .rpc();

      const closedInfo = await connection.getAccountInfo(
        closeMint.publicKey,
        "confirmed"
      );
      expect(closedInfo).to.be.null;

      const destAfter = await connection.getBalance(
        issuer.publicKey,
        "confirmed"
      );
      expect(destAfter - destBefore).to.equal(mintLamports);
    });
  });
});
