// Live end-to-end rehearsal of CipherBounty on BSC TESTNET (chain 97) using the UI's own
// flow layer (src/lib/flows.ts) with the SDK's node() relayer transport.
//
// Env (from cipherbounty/wallets.env, sourced by the shell — never commit):
//   OWNER_PRIVATE_KEY, TRIAGER_PRIVATE_KEY, RESEARCHER_PRIVATE_KEY (+ *_ADDRESS)
// Optional: TESTNET_BOUNTY_ADDRESS (defaults to the deployed CipherBounty below).
//
// Run from cipherbounty-ui/:
//   set -a; source ../cipherbounty/wallets.env; set +a; node scripts/rehearse-testnet.ts
import assert from 'node:assert/strict'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import { ZamaSDK, memoryStorage } from '@zama-fhe/sdk'
import { createConfig as createZamaConfig } from '@zama-fhe/sdk/viem'
import { node } from '@zama-fhe/sdk/node'
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains'
import { resolveConfig } from '../src/lib/config.ts'
import { makeBurnerWalletClient, makePublicClient } from '../src/lib/chains.ts'
import {
  closeProgram,
  createProgram,
  decryptOwnBalance,
  decryptReportPayout,
  decryptRewardTable,
  fundProgram,
  probeDecrypt,
  readChainSnapshot,
  readReport,
  triageReport,
  submitReport,
  type FlowContext,
  type FundStepUpdate,
} from '../src/lib/flows.ts'
import { formatCusdc } from '../src/lib/amounts.ts'
import { describeError } from '../src/lib/errors.ts'

const BOUNTY = process.env.TESTNET_BOUNTY_ADDRESS ?? '0xcD68922D229C2222ef872233FED7675F1cf593B3'
const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.binance.org:8545'

const resolved = resolveConfig({
  VITE_CHAIN_MODE: 'testnet',
  VITE_CIPHERBOUNTY_ADDRESS: BOUNTY,
  VITE_CUSDCMOCK_ADDRESS: '0xbD875FBC6048461f703691793049Da082CeF9e78',
  VITE_USDCMOCK_ADDRESS: '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC',
  VITE_RPC_URL: RPC,
})
if (!resolved.config) throw new Error(`Bad testnet config: ${resolved.errors.join(' ')}`)
const config = resolved.config
const publicClient = makePublicClient(config)

const cusdc = (whole: number): bigint => BigInt(whole) * 1_000_000n
const REWARDS = [cusdc(5000), cusdc(2000), cusdc(500), cusdc(100)] as const
const [CRITICAL, HIGH] = [0, 1] as const
const EXPLORER = 'https://testnet.bscscan.com/tx/'

function section(title: string): void {
  console.log(`\n=== ${title} ===`)
}

async function contextFor(account: ReturnType<typeof privateKeyToAccount>): Promise<FlowContext> {
  const walletClient = makeBurnerWalletClient(config, account)
  const chain = { ...zamaBscTestnet, network: config.rpcUrl, relayerUrl: config.relayerUrl }
  const zamaConfig = createZamaConfig({
    chains: [chain],
    publicClient,
    walletClient,
    relayers: { [chain.id]: node() },
    storage: memoryStorage,
  })
  const sdk = new ZamaSDK(zamaConfig)
  return { config, publicClient, walletClient, sdk, account: account.address }
}

async function expectRevert(action: Promise<unknown>, expectedName: string): Promise<void> {
  let caught: unknown
  try {
    await action
  } catch (error) {
    caught = error
  }
  assert.ok(caught, `expected revert ${expectedName}, but the call succeeded`)
  const friendly = describeError(caught)
  const text = `${friendly.title} ${friendly.detail ?? ''} ${caught instanceof Error ? caught.message : String(caught)}`
  assert.ok(text.includes(expectedName), `expected revert ${expectedName}, got: ${friendly.title} | ${friendly.detail ?? ''}`)
  console.log(`  reverted as expected: ${friendly.detail ?? expectedName}`)
}

function keyOf(name: string): Hex {
  const v = process.env[name]
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} missing/invalid in env`)
  return v as Hex
}

async function main(): Promise<void> {
  const chainId = await publicClient.getChainId()
  assert.equal(chainId, 97, 'expected BSC testnet')
  const owner = await contextFor(privateKeyToAccount(keyOf('OWNER_PRIVATE_KEY')))
  const triager = await contextFor(privateKeyToAccount(keyOf('TRIAGER_PRIVATE_KEY')))
  const researcher = await contextFor(privateKeyToAccount(keyOf('RESEARCHER_PRIVATE_KEY')))
  const observer = await contextFor(privateKeyToAccount(generatePrivateKey()))

  section('Roles (BSC testnet burner wallets)')
  console.log('owner     ', owner.account)
  console.log('triager   ', triager.account)
  console.log('researcher', researcher.account)
  console.log('observer  ', observer.account, '(throwaway, unfunded)')
  console.log('bounty    ', config.bountyAddress)
  console.log('cUSDCMock ', config.cusdcAddress)
  const start = await readChainSnapshot(publicClient, config)
  console.log(`start snapshot: programs=${start.programCount} reports=${start.reportCount}`)
  assert.equal(Number(start.programCount), 0, 'expected fresh deployment (programCount = 0); rerun would double-create — aborting')

  section('1) Owner creates program with encrypted rewards [5000, 2000, 500, 100] cUSDC')
  const p1 = await createProgram(owner, { scope: 'acme-protocol/scope-v1', triager: triager.account, rewards: REWARDS })
  console.log('  createProgram tx', p1.hash, EXPLORER + p1.hash)
  console.log('  programId', p1.programId.toString(), 'scopeHash', p1.scopeHash)
  const program1 = (await readChainSnapshot(publicClient, config)).programs[0]!
  const table1 = await decryptRewardTable(owner, program1)
  console.log('  owner decrypts reward table:', [table1.critical, table1.high, table1.medium, table1.low].map((v) => formatCusdc(v)).join(' / '))
  assert.deepEqual([table1.critical, table1.high, table1.medium, table1.low], [...REWARDS])
  for (const [label, ctx] of [['observer', observer], ['triager', triager], ['researcher', researcher]] as const) {
    const probe = await probeDecrypt(ctx, { encryptedValue: program1.rewardCritical, contractAddress: config.bountyAddress })
    assert.equal(probe.allowed, false, `${label} must not decrypt reward table`)
    console.log(`  ${label} probe of reward handle: denied by ACL`)
  }

  section('2) Owner funds program 1 with 8,000 cUSDC (USDCMock mint -> approve -> wrap -> transferAndCall)')
  const steps1: FundStepUpdate[] = []
  const fund1 = await fundProgram(owner, { programId: p1.programId, amountBase: cusdc(8000) }, (u) => {
    const i = steps1.findIndex((s) => s.key === u.key)
    if (i >= 0) steps1[i] = u
    else steps1.push(u)
  })
  for (const s of steps1) console.log(`  [${s.status}] ${s.label}${s.hash ? ` (${s.hash})` : ''}`)
  console.log('  all hashes:', fund1.hashes.join(', '))
  assert.ok(steps1.every((s) => s.status === 'done'), 'all funding steps should finish')
  assert.ok(!fund1.escrowUnchanged, 'escrow handle should change after funding')
  assert.equal((await probeDecrypt(owner, { encryptedValue: fund1.escrowAfter, contractAddress: config.bountyAddress })).allowed, false)
  console.log('  owner probe of escrow handle: denied by ACL (escrow is contract-only)')

  section('3) Researcher submits report commitment')
  const r1 = await submitReport(researcher, { programId: p1.programId, reportUri: 'ipfs://cipherbounty/report-high.md' })
  console.log('  submitReport tx', r1.hash, EXPLORER + r1.hash)
  console.log('  reportId', r1.reportId.toString(), 'commitment', r1.draft.commitment)

  section('4) Only the triager can triage: owner attempt is rejected')
  await expectRevert(triageReport(owner, { reportId: r1.reportId, severity: HIGH }), 'NotTriager')

  section('5) Triager submits encrypted severity HIGH -> settlement')
  const triageHash = await triageReport(triager, { reportId: r1.reportId, severity: HIGH })
  console.log('  triage tx', triageHash, EXPLORER + triageHash)
  const report1 = await readReport(publicClient, config, r1.reportId)
  assert.equal(report1.status, 1, 'report should be Settled')
  console.log('  report status Settled | payout handle', `${report1.payout.slice(0, 14)}…`)

  section('6) Researcher decrypts payout + balance; others denied')
  const payout1 = await decryptReportPayout(researcher, report1)
  const payout1Value = payout1[report1.payout.toLowerCase()]!
  console.log('  payout  =', formatCusdc(payout1Value), 'cUSDC (expected HIGH = 2,000)')
  assert.equal(payout1Value, cusdc(2000))
  const bal1 = await decryptOwnBalance(researcher)
  console.log('  researcher cUSDC balance =', formatCusdc(bal1.value))
  assert.equal(bal1.value, cusdc(2000))
  for (const [label, ctx] of [['observer', observer], ['owner', owner], ['triager', triager]] as const) {
    const probe = await probeDecrypt(ctx, { encryptedValue: report1.payout, contractAddress: config.bountyAddress })
    assert.equal(probe.allowed, false, `${label} must not decrypt the payout`)
    console.log(`  ${label} probe: denied by ACL`)
  }

  section('7) Double-settle reverts')
  await expectRevert(triageReport(triager, { reportId: r1.reportId, severity: CRITICAL }), 'ReportNotPending')

  section('8) Escrow cap: program 2 funded 1,500, Critical report pays 1,500')
  const p2 = await createProgram(owner, { scope: 'acme-protocol/scope-cap-v1', triager: triager.account, rewards: REWARDS })
  console.log('  createProgram2 tx', p2.hash, 'programId', p2.programId.toString())
  const fund2 = await fundProgram(owner, { programId: p2.programId, amountBase: cusdc(1500) })
  console.log('  fund2 hashes:', fund2.hashes.join(', '))
  assert.ok(!fund2.escrowUnchanged)
  const r2 = await submitReport(researcher, { programId: p2.programId, reportUri: 'ipfs://cipherbounty/report-critical.md' })
  console.log('  submitReport2 tx', r2.hash, 'reportId', r2.reportId.toString())
  const triage2 = await triageReport(triager, { reportId: r2.reportId, severity: CRITICAL })
  console.log('  triage2 tx', triage2, EXPLORER + triage2)
  const report2 = await readReport(publicClient, config, r2.reportId)
  const payout2 = await decryptReportPayout(researcher, report2)
  const payout2Value = payout2[report2.payout.toLowerCase()]!
  console.log('  payout2 =', formatCusdc(payout2Value), 'cUSDC (expected capped 1,500)')
  assert.equal(payout2Value, cusdc(1500))

  section('9) Close both programs; owner decrypts refund balance')
  const close1 = await closeProgram(owner, { programId: p1.programId })
  console.log('  close1 tx', close1, EXPLORER + close1)
  const close2 = await closeProgram(owner, { programId: p2.programId })
  console.log('  close2 tx', close2, EXPLORER + close2)
  const ownerBal = await decryptOwnBalance(owner)
  console.log('  owner cUSDC balance after closes =', formatCusdc(ownerBal.value), '(expected 6,000 = 9,500 funded - 3,500 paid)')
  assert.equal(ownerBal.value, cusdc(6000))

  section('Summary')
  console.log(`programs: 2 | reports: 2 (both Settled) | payouts: 2,000 + 1,500 (capped) | refund: 6,000 | bounty: ${config.bountyAddress}`)
  console.log('LIVE TESTNET E2E PASSED')
}

main().catch((error) => {
  console.error('REHEARSAL FAILED:', error instanceof Error ? error.message : error)
  if (error instanceof Error && error.stack) console.error(error.stack.split('\n').slice(0, 6).join('\n'))
  process.exitCode = 1
})
