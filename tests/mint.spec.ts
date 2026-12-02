import {
  AccountState,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  getDefaultAccountState,
  getExtensionTypes,
  getMetadataPointerState,
  getMint,
  getMintCloseAuthority,
  getPermanentDelegate,
  getTokenMetadata,
  getTransferFeeConfig,
} from "@solana/spl-token";
import { Keypair, SYSVAR_RENT_PUBKEY, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import {
  airdrop,
  defaultV1Args,
  expectAnchorError,
  getProgram,
} from "./helpers";

// @solana/spl-token 0.4.14 does not export ConfidentialTransferFeeConfig (16) in ExtensionType.
const CONFIDENTIAL_TRANSFER_FEE_CONFIG_EXT = (ExtensionType.ConfidentialTransferFeeConfig ??
  16) as ExtensionType;

describe("remittance-stablecoin: mint initialization", () => {
  const { program, connection } = getProgram();
  const payer = Keypair.generate();
  const issuer = Keypair.generate();

  before(async () => {
    await airdrop(connection, payer.publicKey, 5);
  });

  describe("create_v1_mint", () => {
    it("initializes v1 mint with TransferFeeConfig, MetadataPointer, DefaultAccountState(Frozen), MintCloseAuthority, and TokenMetadata", async () => {
      const mint = Keypair.generate();
      const args = defaultV1Args();

      await program.methods
        .createV1Mint(args)
        .accounts({
          payer: payer.publicKey,
          mint: mint.publicKey,
          issuer: issuer.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([payer, mint, issuer])
        .rpc();

      const rawInfo = await connection.getAccountInfo(
        mint.publicKey,
        "confirmed"
      );
      expect(rawInfo).to.not.be.null;
      expect(rawInfo!.owner.toBase58()).to.equal(
        TOKEN_2022_PROGRAM_ID.toBase58()
      );

      const mintInfo = await getMint(
        connection,
        mint.publicKey,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(mintInfo.decimals).to.equal(args.decimals);
      expect(mintInfo.mintAuthority?.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );
      expect(mintInfo.freezeAuthority?.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );
      expect(mintInfo.supply).to.equal(0n);

      const extensionTypes = getExtensionTypes(mintInfo.tlvData);
      expect(extensionTypes).to.include.members([
        ExtensionType.TransferFeeConfig,
        ExtensionType.MetadataPointer,
        ExtensionType.DefaultAccountState,
        ExtensionType.MintCloseAuthority,
        ExtensionType.TokenMetadata,
      ]);
      expect(extensionTypes).to.not.include(ExtensionType.PermanentDelegate);
      expect(extensionTypes).to.not.include(
        ExtensionType.ConfidentialTransferMint
      );

      const feeConfig = getTransferFeeConfig(mintInfo);
      expect(feeConfig).to.not.be.null;
      expect(feeConfig!.transferFeeConfigAuthority.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );
      expect(feeConfig!.withdrawWithheldAuthority.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );
      expect(feeConfig!.newerTransferFee.transferFeeBasisPoints).to.equal(
        args.transferFeeBasisPoints
      );
      expect(feeConfig!.newerTransferFee.maximumFee.toString()).to.equal(
        args.maximumFee.toString()
      );

      const metadataPointer = getMetadataPointerState(mintInfo);
      expect(metadataPointer).to.not.be.null;
      expect(metadataPointer!.metadataAddress?.toBase58()).to.equal(
        mint.publicKey.toBase58()
      );

      const defaultState = getDefaultAccountState(mintInfo);
      expect(defaultState).to.not.be.null;
      expect(defaultState!.state).to.equal(AccountState.Frozen);

      const closeAuthority = getMintCloseAuthority(mintInfo);
      expect(closeAuthority).to.not.be.null;
      expect(closeAuthority!.closeAuthority.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );

      const metadata = await getTokenMetadata(
        connection,
        mint.publicKey,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(metadata).to.not.be.null;
      expect(metadata!.name).to.equal(args.name);
      expect(metadata!.symbol).to.equal(args.symbol);
      expect(metadata!.uri).to.equal(args.uri);
      expect(metadata!.updateAuthority?.toBase58()).to.equal(
        issuer.publicKey.toBase58()
      );
      expect(metadata!.mint.toBase58()).to.equal(mint.publicKey.toBase58());
    });

    it("rejects empty or oversized metadata fields", async () => {
      const badCases = [
        defaultV1Args({ name: "" }),
        defaultV1Args({ name: "A".repeat(33) }),
        defaultV1Args({ symbol: "" }),
        defaultV1Args({ symbol: "S".repeat(11) }),
        defaultV1Args({ uri: "" }),
        defaultV1Args({ uri: "https://example.com/" + "a".repeat(200) }),
      ];

      for (const args of badCases) {
        const mint = Keypair.generate();
        await expectAnchorError(
          program.methods
            .createV1Mint(args)
            .accounts({
              payer: payer.publicKey,
              mint: mint.publicKey,
              issuer: issuer.publicKey,
              tokenProgram: TOKEN_2022_PROGRAM_ID,
              systemProgram: SystemProgram.programId,
              rent: SYSVAR_RENT_PUBKEY,
            })
            .signers([payer, mint, issuer])
            .rpc(),
          "InvalidMintConfiguration"
        );
      }
    });

    it("rejects transfer_fee_basis_points > 10000", async () => {
      const mint = Keypair.generate();
      const args = defaultV1Args({ transferFeeBasisPoints: 10_001 });

      await expectAnchorError(
        program.methods
          .createV1Mint(args)
          .accounts({
            payer: payer.publicKey,
            mint: mint.publicKey,
            issuer: issuer.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            rent: SYSVAR_RENT_PUBKEY,
          })
          .signers([payer, mint, issuer])
          .rpc(),
        "InvalidMintConfiguration"
      );
    });
  });

  describe("create_v2_mint", () => {
    const seizureAuthority = Keypair.generate();
    const confidentialAuthority = Keypair.generate();
    const dummyElGamalPubkey = Array.from({ length: 32 }, (_, i) => i + 1);

    it("initializes v2 mint with PermanentDelegate, ConfidentialTransferMint, ConfidentialTransferFeeConfig, and v1 extensions", async () => {
      const mint = Keypair.generate();
      const args = {
        ...defaultV1Args({
          name: "Remittance USD v2",
          symbol: "RUSD2",
          uri: "https://example.com/rusd-v2.json",
        }),
        confidentialAuthority: confidentialAuthority.publicKey,
        withdrawWithheldElgamalPubkey: dummyElGamalPubkey,
      };

      await program.methods
        .createV2Mint(args)
        .accounts({
          payer: payer.publicKey,
          mint: mint.publicKey,
          issuer: issuer.publicKey,
          seizureAuthority: seizureAuthority.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([payer, mint, issuer])
        .rpc();

      const mintInfo = await getMint(
        connection,
        mint.publicKey,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );

      const extensionTypes = getExtensionTypes(mintInfo.tlvData);
      expect(extensionTypes).to.include.members([
        ExtensionType.TransferFeeConfig,
        ExtensionType.MetadataPointer,
        ExtensionType.DefaultAccountState,
        ExtensionType.MintCloseAuthority,
        ExtensionType.PermanentDelegate,
        ExtensionType.ConfidentialTransferMint,
        CONFIDENTIAL_TRANSFER_FEE_CONFIG_EXT,
        ExtensionType.TokenMetadata,
      ]);

      const permDelegate = getPermanentDelegate(mintInfo);
      expect(permDelegate).to.not.be.null;
      expect(permDelegate!.delegate.toBase58()).to.equal(
        seizureAuthority.publicKey.toBase58()
      );

      const defaultState = getDefaultAccountState(mintInfo);
      expect(defaultState!.state).to.equal(AccountState.Frozen);

      const metadata = await getTokenMetadata(
        connection,
        mint.publicKey,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      expect(metadata!.name).to.equal("Remittance USD v2");
      expect(metadata!.symbol).to.equal("RUSD2");
    });

    it("rejects invalid v2 mint configuration (basis points > 10000)", async () => {
      const mint = Keypair.generate();
      const args = {
        ...defaultV1Args({ transferFeeBasisPoints: 15_000 }),
        confidentialAuthority: confidentialAuthority.publicKey,
        withdrawWithheldElgamalPubkey: dummyElGamalPubkey,
      };

      await expectAnchorError(
        program.methods
          .createV2Mint(args)
          .accounts({
            payer: payer.publicKey,
            mint: mint.publicKey,
            issuer: issuer.publicKey,
            seizureAuthority: seizureAuthority.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            rent: SYSVAR_RENT_PUBKEY,
          })
          .signers([payer, mint, issuer])
          .rpc(),
        "InvalidMintConfiguration"
      );
    });
  });
});
