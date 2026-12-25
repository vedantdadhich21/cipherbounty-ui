// Chain-reading + transaction flows used by the UI (and by scripts/rehearse-local.ts).
// Everything here is React-free so the exact same code paths can be exercised headlessly against
// a local Hardhat node.
import {
  encodeAbiParameters,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import type { ZamaSDK } from '@zama-fhe/sdk'
import { cipherBountyAbi } from '../abi/CipherBounty.ts'
import { mockConfidentialTokenAbi } from '../abi/MockConfidentialToken.ts'
import { cusdcWrapperAbi, usdcMockAbi } from '../abi/external.ts'
import type { AppConfig } from './config.ts'
import { describeError } from './errors.ts'
import { buildReportCommitment, scopeHashOf } from './commitment.ts'
import {
  CUSDC_SCALE,
  UINT64_MAX,
  formatCusdc,
  isZeroHandle,
  type Severity,
} from './amounts.ts'
import type {
  ChainSnapshot,
  ProgramRecord,
  ReportDraft,
  ReportRecord,
  ReportStatus,
} from './types.ts'

/** Everything a flow needs: the deployment config, a read client, a signer-backed wallet client and the SDK. */
export interface FlowContext {
  config: AppConfig
  publicClient: PublicClient
  walletClient: WalletClient
  sdk: ZamaSDK
  account: Address
}

function gasOverride(ctx: FlowContext): { gas?: bigint } {
  return ctx.config.gasLimit !== undefined ? { gas: ctx.config.gasLimit } : {}
}

async function waitOk(ctx: FlowContext, hash: Hex): Promise<void> {
  const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`Transaction ${hash} was mined but reverted.`)
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += limit) {
    const chunk = items.slice(i, i + limit)
    const results = await Promise.all(chunk.map(fn))
    out.push(...results)
  }
  return out
}

export async function readProgram(publicClient: PublicClient, config: AppConfig, programId: bigint): Promise<ProgramRecord> {
  const raw = await publicClient.readContract({
    address: config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'getProgram',
    args: [programId],
  })
  return {
    id: programId,
    owner: raw.owner,
    triager: raw.triager,
    scopeHash: raw.scopeHash,
    createdAt: raw.createdAt,
    reportCount: Number(raw.reportCount),
    pendingCount: Number(raw.pendingCount),
    paused: raw.paused,
    closed: raw.closed,
    escrow: raw.escrow,
    rewardCritical: raw.rewardCritical,
    rewardHigh: raw.rewardHigh,
    rewardMedium: raw.rewardMedium,
    rewardLow: raw.rewardLow,
  }
}

export async function readReport(publicClient: PublicClient, config: AppConfig, reportId: bigint): Promise<ReportRecord> {
  const raw = await publicClient.readContract({
    address: config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'getReport',
    args: [reportId],
  })
  const status: ReportStatus = Number(raw.status) === 1 ? 1 : 0
  return {
    id: reportId,
    programId: raw.programId,
    researcher: raw.researcher,
    commitment: raw.commitment,
    revealedReportHash: raw.revealedReportHash,
    submittedAt: raw.submittedAt,
    settledAt: raw.settledAt,
    status,
    payout: raw.payout,
  }
}

/** Reads programCount/reportCount and every program + report (public metadata and ciphertext handles only). */
export async function readChainSnapshot(publicClient: PublicClient, config: AppConfig): Promise<ChainSnapshot> {
  const [programCountRaw, reportCountRaw] = await Promise.all([
    publicClient.readContract({ address: config.bountyAddress, abi: cipherBountyAbi, functionName: 'programCount' }),
    publicClient.readContract({ address: config.bountyAddress, abi: cipherBountyAbi, functionName: 'reportCount' }),
  ])
  const programCount = Number(programCountRaw)
  const reportCount = Number(reportCountRaw)
  const programIds = Array.from({ length: programCount }, (_, i) => BigInt(i + 1))
  const reportIds = Array.from({ length: reportCount }, (_, i) => BigInt(i + 1))
  const [programs, reports] = await Promise.all([
    mapLimit(programIds, 8, (id) => readProgram(publicClient, config, id)),
    mapLimit(reportIds, 8, (id) => readReport(publicClient, config, id)),
  ])
  return { programs, reports, programCount, reportCount }
}

export function fundingData(programId: bigint): Hex {
  return encodeAbiParameters([{ type: 'uint256' }], [programId])
}

// ---------------------------------------------------------------------------------------------
// Funding steps: local mock mint OR (testnet) USDCMock.mint -> approve -> cUSDCMock.wrap
// ---------------------------------------------------------------------------------------------

export type FundStepKey = 'mint' | 'approve' | 'wrap' | 'encrypt' | 'transfer'

export interface FundStepPlan {
  key: FundStepKey
  label: string
}

export interface FundStepUpdate extends FundStepPlan {
  status: 'active' | 'done' | 'error'
  hash?: Hex
}

export type StepReporter = (update: FundStepUpdate) => void

function stepPlan(config: AppConfig, amountBase: bigint, purpose: 'faucet' | 'fund'): FundStepPlan[] {
  const amount = `${formatCusdc(amountBase)} cUSDC`
  const suffix = purpose === 'fund' ? ' and send it to the program' : ''
  if (config.isLocal) {
    return [
      { key: 'mint', label: `Mint ${amount} from the local mock token (encrypted mint)${purpose === 'faucet' ? ' into your balance' : ''}` },
      ...(purpose === 'fund'
        ? ([
            { key: 'encrypt', label: 'Encrypt the funding amount for cUSDCMock (contractAddress = cUSDCMock)' },
            { key: 'transfer', label: 'confidentialTransferAndCall → CipherBounty escrow' },
          ] satisfies FundStepPlan[])
        : []),
    ]
  }
  return [
    { key: 'mint', label: `Mint ${amount} of test USDCMock (underlying faucet)` },
    { key: 'approve', label: 'Approve cUSDCMock to pull your USDCMock' },
    { key: 'wrap', label: `Wrap USDCMock → encrypted cUSDCMock balance${suffix}` },
    ...(purpose === 'fund'
      ? ([
          { key: 'encrypt', label: 'Encrypt the funding amount for cUSDCMock (contractAddress = cUSDCMock)' },
          { key: 'transfer', label: 'confidentialTransferAndCall → CipherBounty escrow' },
        ] satisfies FundStepPlan[])
      : []),
  ]
}

/** The step list shown by the UI before a faucet/fund action starts. */
export function fundingPlan(config: AppConfig, amountBase: bigint, purpose: 'faucet' | 'fund' = 'fund'): FundStepPlan[] {
  return stepPlan(config, amountBase, purpose)
}

function validateAmount(amountBase: bigint): void {
  if (amountBase <= 0n) throw new Error('Amount must be greater than zero.')
  if (amountBase > UINT64_MAX) throw new Error('Amount does not fit in uint64.')
}

async function step<T>(
  reporter: StepReporter | undefined,
  plan: FundStepPlan,
  fn: () => Promise<T>,
): Promise<T> {
  reporter?.({ ...plan, status: 'active' })
  try {
    const result = await fn()
    return result
  } catch (error) {
    reporter?.({ ...plan, status: 'error' })
    throw error
  }
}

async function localEncryptedMint(
  ctx: FlowContext,
  amountBase: bigint,
  plan: FundStepPlan,
  reporter?: StepReporter,
): Promise<Hex> {
  return step(reporter, plan, async () => {
    const enc = await ctx.sdk.encrypt({
      values: [{ type: 'euint64', value: amountBase }],
      contractAddress: ctx.config.cusdcAddress,
      userAddress: ctx.account,
    })
    const [encryptedAmount] = enc.encryptedValues
    if (!encryptedAmount) throw new Error('Encryption returned no ciphertext.')
    const hash = await ctx.walletClient.writeContract({
      address: ctx.config.cusdcAddress,
      abi: mockConfidentialTokenAbi,
      functionName: 'mint',
      args: [ctx.account, encryptedAmount, enc.inputProof],
      chain: ctx.walletClient.chain,
      account: ctx.walletClient.account ?? ctx.account,
      ...gasOverride(ctx),
    })
    await waitOk(ctx, hash)
    reporter?.({ ...plan, status: 'done', hash })
    return hash
  })
}

async function testnetMintApproveWrap(
  ctx: FlowContext,
  amountBase: bigint,
  plans: FundStepPlan[],
  reporter?: StepReporter,
): Promise<Hex[]> {
  const usdc = ctx.config.usdcAddress
  if (!usdc) throw new Error('USDCMock address is not configured for testnet mode.')
  const byKey = new Map(plans.map((p) => [p.key, p]))
  const hashes: Hex[] = []

  // 1) USDCMock.mint(owner, amount) — open mock faucet on BSC testnet.
  const mint = byKey.get('mint')
  if (!mint) throw new Error('Missing mint step')
  hashes.push(
    await step(reporter, mint, async () => {
      const hash = await ctx.walletClient.writeContract({
        address: usdc,
        abi: usdcMockAbi,
        functionName: 'mint',
        args: [ctx.account, amountBase],
        chain: ctx.walletClient.chain,
        account: ctx.walletClient.account ?? ctx.account,
        ...gasOverride(ctx),
      })
      await waitOk(ctx, hash)
      reporter?.({ ...mint, status: 'done', hash })
      return hash
    }),
  )

  // 2) USDCMock.approve(cUSDCMock, amount).
  const approve = byKey.get('approve')
  if (!approve) throw new Error('Missing approve step')
  hashes.push(
    await step(reporter, approve, async () => {
      const hash = await ctx.walletClient.writeContract({
        address: usdc,
        abi: usdcMockAbi,
        functionName: 'approve',
        args: [ctx.config.cusdcAddress, amountBase],
        chain: ctx.walletClient.chain,
        account: ctx.walletClient.account ?? ctx.account,
        ...gasOverride(ctx),
      })
      await waitOk(ctx, hash)
      reporter?.({ ...approve, status: 'done', hash })
      return hash
    }),
  )

  // 3) cUSDCMock.wrap(owner, amount) → encrypted cUSDCMock balance for the connected wallet.
  const wrap = byKey.get('wrap')
  if (!wrap) throw new Error('Missing wrap step')
  hashes.push(
    await step(reporter, wrap, async () => {
      const hash = await ctx.walletClient.writeContract({
        address: ctx.config.cusdcAddress,
        abi: cusdcWrapperAbi,
        functionName: 'wrap',
        args: [ctx.account, amountBase],
        chain: ctx.walletClient.chain,
        account: ctx.walletClient.account ?? ctx.account,
        ...gasOverride(ctx),
      })
      await waitOk(ctx, hash)
      reporter?.({ ...wrap, status: 'done', hash })
      return hash
    }),
  )
  return hashes
}

async function finalConfidentialTransferAndCall(
  ctx: FlowContext,
  plan: FundStepPlan,
  encryptPlan: FundStepPlan | undefined,
  programId: bigint,
  amountBase: bigint,
  reporter?: StepReporter,
): Promise<Hex> {
  const encryptStep = async () => {
    const run = async () => {
      const enc = await ctx.sdk.encrypt({
        values: [{ type: 'euint64', value: amountBase }],
        contractAddress: ctx.config.cusdcAddress,
        userAddress: ctx.account,
      })
      const [encryptedAmount] = enc.encryptedValues
      if (!encryptedAmount) throw new Error('Encryption returned no ciphertext.')
      return { encryptedAmount, inputProof: enc.inputProof }
    }
    if (!encryptPlan) return run()
    return step(reporter, encryptPlan, async () => {
      const out = await run()
      reporter?.({ ...encryptPlan, status: 'done' })
      return out
    })
  }

  return step(reporter, plan, async () => {
    const { encryptedAmount, inputProof } = await encryptStep()
    const data = fundingData(programId)
    const hash = ctx.config.isLocal
      ? await ctx.walletClient.writeContract({
          address: ctx.config.cusdcAddress,
          abi: mockConfidentialTokenAbi,
          functionName: 'confidentialTransferAndCall',
          args: [ctx.config.bountyAddress, encryptedAmount, inputProof, data],
          chain: ctx.walletClient.chain,
          account: ctx.walletClient.account ?? ctx.account,
          ...gasOverride(ctx),
        })
      : await ctx.walletClient.writeContract({
          address: ctx.config.cusdcAddress,
          abi: cusdcWrapperAbi,
          functionName: 'confidentialTransferAndCall',
          args: [ctx.config.bountyAddress, encryptedAmount, inputProof, data],
          chain: ctx.walletClient.chain,
          account: ctx.walletClient.account ?? ctx.account,
          ...gasOverride(ctx),
        })
    await waitOk(ctx, hash)
    reporter?.({ ...plan, status: 'done', hash })
    return hash
  })
}

/**
 * Faucet helper: gives the connected wallet spendable cUSDC.
 *  local  : MockConfidentialToken.mint(owner, enc(amount), proof)
 *  testnet: USDCMock.mint → approve → cUSDCMock.wrap
 */
export async function faucetCusdc(
  ctx: FlowContext,
  amountBase: bigint,
  reporter?: StepReporter,
): Promise<{ hashes: Hex[]; steps: FundStepPlan[] }> {
  validateAmount(amountBase)
  const plans = stepPlan(ctx.config, amountBase, 'faucet')
  if (ctx.config.isLocal) {
    const hash = await localEncryptedMint(ctx, amountBase, plans[0]!, reporter)
    return { hashes: [hash], steps: plans }
  }
  const hashes = await testnetMintApproveWrap(ctx, amountBase, plans, reporter)
  return { hashes, steps: plans }
}

export interface FundProgramResult {
  hash: Hex
  hashes: Hex[]
  steps: FundStepPlan[]
  escrowBefore: Hex
  escrowAfter: Hex
  /** True when the escrow handle did not change (the confidential transfer may have moved 0). */
  escrowUnchanged: boolean
}

/**
 * Funds a program's escrow.
 *  local  : MockConfidentialToken.mint(enc) → cUSDCMock.confidentialTransferAndCall(bounty, enc, proof, abi.encode(programId))
 *  testnet: USDCMock.mint → approve → cUSDCMock.wrap → encrypt for cUSDCMock → confidentialTransferAndCall
 * The amount is always encrypted with contractAddress = cUSDCMock and userAddress = the connected owner.
 */
export async function fundProgram(
  ctx: FlowContext,
  input: { programId: bigint; amountBase: bigint },
  reporter?: StepReporter,
): Promise<FundProgramResult> {
  validateAmount(input.amountBase)
  if (input.programId <= 0n) throw new Error('Select a program to fund.')
  const plans = stepPlan(ctx.config, input.amountBase, 'fund')
  const before = await readProgram(ctx.publicClient, ctx.config, input.programId)

  const hashes: Hex[] = []
  const byKey = new Map(plans.map((p) => [p.key, p]))

  if (ctx.config.isLocal) {
    hashes.push(await localEncryptedMint(ctx, input.amountBase, byKey.get('mint')!, reporter))
  } else {
    hashes.push(...(await testnetMintApproveWrap(ctx, input.amountBase, plans, reporter)))
  }
  const transferHash = await finalConfidentialTransferAndCall(
    ctx,
    byKey.get('transfer')!,
    byKey.get('encrypt'),
    input.programId,
    input.amountBase,
    reporter,
  )
  hashes.push(transferHash)

  const after = await readProgram(ctx.publicClient, ctx.config, input.programId)
  return {
    hash: transferHash,
    hashes,
    steps: plans,
    escrowBefore: before.escrow,
    escrowAfter: after.escrow,
    escrowUnchanged: before.escrow.toLowerCase() === after.escrow.toLowerCase(),
  }
}

// ---------------------------------------------------------------------------------------------
// Programs (owner)
// ---------------------------------------------------------------------------------------------

export interface CreateProgramInput {
  /** Human scope name/description; hashed on-chain as keccak256(scope bytes). */
  scope: string
  triager: Address
  /** Reward table in raw base units [Critical, High, Medium, Low] (display amount × 1e6). */
  rewards: readonly [bigint, bigint, bigint, bigint]
}

export async function createProgram(
  ctx: FlowContext,
  input: CreateProgramInput,
): Promise<{ hash: Hex; programId: bigint; scopeHash: Hex }> {
  const scopeHash = scopeHashOf(input.scope)
  for (const reward of input.rewards) validateAmount(reward)
  const enc = await ctx.sdk.encrypt({
    values: input.rewards.map((value) => ({ type: 'euint64' as const, value })),
    contractAddress: ctx.config.bountyAddress,
    userAddress: ctx.account,
  })
  const [critical, high, medium, low] = enc.encryptedValues
  if (!critical || !high || !medium || !low) throw new Error('Encryption returned fewer than four ciphertexts.')
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'createProgram',
    args: [scopeHash, input.triager, critical, high, medium, low, enc.inputProof],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  const programId = await ctx.publicClient.readContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'programCount',
  })
  return { hash, programId, scopeHash }
}

export async function setTriager(
  ctx: FlowContext,
  input: { programId: bigint; newTriager: Address },
): Promise<Hex> {
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'setTriager',
    args: [input.programId, input.newTriager],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  return hash
}

export async function setPaused(ctx: FlowContext, input: { programId: bigint; paused: boolean }): Promise<Hex> {
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'setPaused',
    args: [input.programId, input.paused],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  return hash
}

export async function closeProgram(ctx: FlowContext, input: { programId: bigint }): Promise<Hex> {
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'closeProgram',
    args: [input.programId],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  return hash
}

// ---------------------------------------------------------------------------------------------
// Reports (researcher) & triage (triager)
// ---------------------------------------------------------------------------------------------

export async function submitReport(
  ctx: FlowContext,
  input: { programId: bigint; reportUri: string },
): Promise<{ hash: Hex; reportId: bigint; draft: ReportDraft }> {
  const { reportUri, reportHash, salt, commitment } = buildReportCommitment(input.reportUri)
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'submitReport',
    args: [input.programId, commitment],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  const reportId = await ctx.publicClient.readContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'reportCount',
  })
  const draft: ReportDraft = {
    reportId: reportId.toString(),
    programId: input.programId.toString(),
    reportUri,
    reportHash,
    salt,
    commitment,
    createdAt: Date.now(),
  }
  return { hash, reportId, draft }
}

export async function triageReport(
  ctx: FlowContext,
  input: { reportId: bigint; severity: Severity },
): Promise<Hex> {
  const enc = await ctx.sdk.encrypt({
    values: [{ type: 'euint8', value: BigInt(input.severity) }],
    contractAddress: ctx.config.bountyAddress,
    userAddress: ctx.account,
  })
  const [encryptedSeverity] = enc.encryptedValues
  if (!encryptedSeverity) throw new Error('Encryption returned no ciphertext.')
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'triage',
    args: [input.reportId, encryptedSeverity, enc.inputProof],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  return hash
}

export async function revealReport(
  ctx: FlowContext,
  input: { reportId: bigint; reportHash: Hex; salt: Hex },
): Promise<Hex> {
  const hash = await ctx.walletClient.writeContract({
    address: ctx.config.bountyAddress,
    abi: cipherBountyAbi,
    functionName: 'revealReport',
    args: [input.reportId, input.reportHash, input.salt],
    chain: ctx.walletClient.chain,
    account: ctx.walletClient.account ?? ctx.account,
    ...gasOverride(ctx),
  })
  await waitOk(ctx, hash)
  return hash
}

// ---------------------------------------------------------------------------------------------
// Decryption & ACL probes
// ---------------------------------------------------------------------------------------------

export interface DecryptInput {
  encryptedValue: Hex
  contractAddress: Address
}

function toBigIntValue(value: unknown): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'boolean') return value ? 1n : 0n
  if (typeof value === 'number') return BigInt(Math.trunc(value))
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value)
  throw new Error(`Unexpected decrypted value type: ${typeof value}`)
}

/**
 * Decrypt one or more handles via `sdk.decryption.decryptValues([{ encryptedValue, contractAddress }])`.
 * Returns values keyed by lower-cased handle. Zero (uninitialized) handles resolve to 0n locally.
 */
export async function decryptHandles(
  ctx: FlowContext,
  inputs: readonly DecryptInput[],
): Promise<Record<string, bigint>> {
  const result: Record<string, bigint> = {}
  const pending: DecryptInput[] = []
  for (const input of inputs) {
    const key = input.encryptedValue.toLowerCase()
    if (isZeroHandle(input.encryptedValue)) result[key] = 0n
    else if (!pending.some((p) => p.encryptedValue.toLowerCase() === key && p.contractAddress === input.contractAddress)) {
      pending.push(input)
    }
  }
  if (pending.length === 0) return result
  const clear = await ctx.sdk.decryption.decryptValues(
    pending.map((p) => ({ encryptedValue: p.encryptedValue, contractAddress: p.contractAddress })),
  )
  for (const input of pending) {
    const key = input.encryptedValue.toLowerCase()
    const match =
      clear[input.encryptedValue] ??
      Object.entries(clear).find(([h]) => h.toLowerCase() === key)?.[1]
    if (match === undefined) throw new Error(`Decryption returned no value for ${input.encryptedValue}.`)
    result[key] = toBigIntValue(match)
  }
  return result
}

/** Reads cUSDCMock (or the local mock token).confidentialBalanceOf(owner) → ciphertext handle. */
export async function readConfidentialBalanceHandle(
  publicClient: PublicClient,
  config: AppConfig,
  owner: Address,
): Promise<Hex> {
  if (config.isLocal) {
    return publicClient.readContract({
      address: config.cusdcAddress,
      abi: mockConfidentialTokenAbi,
      functionName: 'confidentialBalanceOf',
      args: [owner],
    })
  }
  return publicClient.readContract({
    address: config.cusdcAddress,
    abi: cusdcWrapperAbi,
    functionName: 'confidentialBalanceOf',
    args: [owner],
  })
}

/** Decrypt the connected wallet's own cUSDC balance (contractAddress = cUSDCMock). */
export async function decryptOwnBalance(ctx: FlowContext): Promise<{ handle: Hex; value: bigint }> {
  const handle = await readConfidentialBalanceHandle(ctx.publicClient, ctx.config, ctx.account)
  if (isZeroHandle(handle)) return { handle: zeroHash, value: 0n }
  const values = await decryptHandles(ctx, [{ encryptedValue: handle, contractAddress: ctx.config.cusdcAddress }])
  return { handle, value: values[handle.toLowerCase()] ?? 0n }
}

/** Decrypt the reward table handles of a program (only the program owner is ACL-allowed). */
export async function decryptRewardTable(
  ctx: FlowContext,
  program: Pick<ProgramRecord, 'rewardCritical' | 'rewardHigh' | 'rewardMedium' | 'rewardLow'>,
): Promise<{ critical: bigint; high: bigint; medium: bigint; low: bigint; raw: Record<string, bigint> }> {
  const handles = [program.rewardCritical, program.rewardHigh, program.rewardMedium, program.rewardLow]
  const raw = await decryptHandles(
    ctx,
    handles.map((encryptedValue) => ({ encryptedValue, contractAddress: ctx.config.bountyAddress })),
  )
  return {
    critical: raw[handles[0]!.toLowerCase()] ?? 0n,
    high: raw[handles[1]!.toLowerCase()] ?? 0n,
    medium: raw[handles[2]!.toLowerCase()] ?? 0n,
    low: raw[handles[3]!.toLowerCase()] ?? 0n,
    raw,
  }
}

/** Decrypt the payout handle of a settled report (only that report's researcher is ACL-allowed). */
export async function decryptReportPayout(
  ctx: FlowContext,
  report: Pick<ReportRecord, 'payout'>,
): Promise<Record<string, bigint>> {
  return decryptHandles(ctx, [{ encryptedValue: report.payout, contractAddress: ctx.config.bountyAddress }])
}

export type ProbeResult = { allowed: true; value: bigint } | { allowed: false }

/**
 * Attempts a user decryption and reports only whether the ACL allowed it. Used by the Observer
 * panel: plaintext never leaves this function when the caller is probing as an observer.
 */
export async function probeDecrypt(
  ctx: FlowContext,
  input: { encryptedValue: Hex; contractAddress: Address },
): Promise<ProbeResult> {
  if (isZeroHandle(input.encryptedValue)) return { allowed: false }
  try {
    const raw = await ctx.sdk.decryption.decryptValues([
      { encryptedValue: input.encryptedValue, contractAddress: input.contractAddress },
    ])
    const match =
      raw[input.encryptedValue] ??
      Object.entries(raw).find(([h]) => h.toLowerCase() === input.encryptedValue.toLowerCase())?.[1]
    if (match === undefined) return { allowed: false }
    return { allowed: true, value: toBigIntValue(match) }
  } catch (error) {
    // An ACL denial is the expected "observer" outcome; anything else (wrong chain, RPC down,
    // relayer unreachable) must surface instead of masquerading as a denial.
    if (describeError(error).kind === 'denied') return { allowed: false }
    throw error
  }
}

/** Convenience helpers shared by UI + tests. Display unit = 1 cUSDC = 1_000_000 base units. */
export const ONE_CUSDC = CUSDC_SCALE
