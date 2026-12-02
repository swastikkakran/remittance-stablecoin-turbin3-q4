import * as anchor from "@anchor-lang/core";
import { Program, BN } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createBurnInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SendOptions,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { expect } from "chai";
import { RemittanceStablecoin } from "../target/types/remittance_stablecoin";

export function getProgram(): {
  provider: anchor.AnchorProvider;
  program: Program<RemittanceStablecoin>;
  connection: Connection;
} {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace
    .RemittanceStablecoin as Program<RemittanceStablecoin>;
  return { provider, program, connection: provider.connection };
}

export async function airdrop(
  connection: Connection,
  pubkey: PublicKey,
  sol = 2
): Promise<void> {
  const sig = await connection.requestAirdrop(pubkey, sol * LAMPORTS_PER_SOL);
  const latest = await connection.getLatestBlockhash("confirmed");
  await connection.confirmTransaction(
    {
      signature: sig,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
    },
    "confirmed"
  );
}

export async function createToken2022Ata(
  connection: Connection,
  payer: Keypair,
  mint: PublicKey,
  owner: PublicKey
): Promise<PublicKey> {
  const ata = getAssociatedTokenAddressSync(
    mint,
    owner,
    false,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const tx = new Transaction().add(
    createAssociatedTokenAccountInstruction(
      payer.publicKey,
      ata,
      owner,
      mint,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    )
  );

  await sendAndConfirmTransaction(connection, tx, [payer], {
    commitment: "confirmed",
  });

  return ata;
}

export async function mintTokens(
  connection: Connection,
  payer: Keypair,
  mint: PublicKey,
  destination: PublicKey,
  mintAuthority: Keypair,
  amount: bigint | number
): Promise<void> {
  const tx = new Transaction().add(
    createMintToInstruction(
      mint,
      destination,
      mintAuthority.publicKey,
      amount,
      [],
      TOKEN_2022_PROGRAM_ID
    )
  );
  await sendAndConfirmTransaction(connection, tx, [payer, mintAuthority], {
    commitment: "confirmed",
  });
}

export async function burnTokens(
  connection: Connection,
  payer: Keypair,
  account: PublicKey,
  mint: PublicKey,
  owner: Keypair,
  amount: bigint | number,
  options: SendOptions = {}
): Promise<void> {
  const tx = new Transaction().add(
    createBurnInstruction(
      account,
      mint,
      owner.publicKey,
      amount,
      [],
      TOKEN_2022_PROGRAM_ID
    )
  );
  await sendAndConfirmTransaction(connection, tx, [payer, owner], {
    commitment: "confirmed",
    ...options,
  });
}

export async function expectAnchorError(
  promise: Promise<unknown>,
  expectedCodeOrMessage: string
): Promise<void> {
  let failed = false;
  try {
    await promise;
  } catch (err: unknown) {
    failed = true;
    const text =
      err instanceof Error
        ? `${err.message} ${JSON.stringify(err)}`
        : String(err);
    expect(text).to.include(expectedCodeOrMessage);
  }
  expect(failed, `Expected error containing "${expectedCodeOrMessage}"`).to.be
    .true;
}

export async function expectFailure(promise: Promise<unknown>): Promise<void> {
  let failed = false;
  try {
    await promise;
  } catch {
    failed = true;
  }
  expect(failed, "Expected transaction to fail").to.be.true;
}

export function defaultV1Args(overrides: Partial<{
  decimals: number;
  transferFeeBasisPoints: number;
  maximumFee: BN;
  name: string;
  symbol: string;
  uri: string;
}> = {}) {
  return {
    decimals: 6,
    transferFeeBasisPoints: 50, // 0.50%
    maximumFee: new BN(10_000_000), // 10 tokens (6 decimals)
    name: "Remittance USD",
    symbol: "RUSD",
    uri: "https://example.com/rusd.json",
    ...overrides,
  };
}
