// End-to-end rehearsal of the CipherBounty UI's own chain layer (src/lib/flows.ts) against a LOCAL
// Hardhat node with the mock token + cleartext FHEVM stack. No real wallet, no testnet, no faucet.
//
// Prerequisites (from the contract repo, see README):
//   npx hardhat node --network hardhatMainnet
//   npx hardhat ignition deploy --network localhost ignition/modules/CipherBounty.ts
// Then, from cipherbounty-ui/:
//   node scripts/rehearse-local.ts
//
// Uses the well-known Hardhat development mnemonic accounts 0..4 (public test keys, local chain only):
//   #0 owner/deployer, #1 triager, #2 researcher, #3 outsider, #4 observer.
import assert from 'node:assert/strict'
import { mnemonicToAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import { resolveConfig } from '../src/lib/config.ts'
import { makeBurnerWalletClient, makePublicClient, buildZamaSdk } from '../src/lib/chains.ts'
import {
  closeProgram,
  createProgram,
  decryptOwnBalance,
  decryptReportPayout,
  decryptRewardTable,
  faucetCusdc,
  fundProgram,
  probeDecrypt,
  readChainSnapshot,
  readReport,
  revealReport,
  setPaused,
  setTriager,
  submitReport,
  triageReport,
  type FlowContext,
  type FundStepUpdate,
} from '../src/lib/flows.ts'
import { formatCusdc } from '../src/lib/amounts.ts'
import { commitmentOf } from '../src/lib/commitment.ts'
import { describeError } from '../src/lib/errors.ts'

// Deterministic addresses produced by a fresh `hardhat node` + the local Ignition module
// (host contracts deploy from account #5, so Ignition's account #0 starts at nonce 0 again).
const LOCAL_BOUNTY = process.env.REHEARSE_BOUNTY ?? '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512'
const LOCAL_CUSDC = process.env.REHEARSE_CUSDC ?? '0x5FbDB2315678afecb367f032d93F642f64180aa3'
const HARDHAT_MNEMONIC = 'test test test test test test test test test test test junk'

const resolved = resolveConfig({
  VITE_CHAIN_MODE: 'local',
  VITE_CIPHERBOUNTY_ADDRESS: LOCAL_BOUNTY,
  VITE_CUSDCMOCK_ADDRESS: LOCAL_CUSDC,
})
if (!resolved.config) throw new Error(`Bad rehearsal config: ${resolved.errors.join(' ')}`)
const config = resolved.config
const publicClient = makePublicClient(config)

const cusdc = (whole: number): bigint => BigInt(whole) * 1_000_000n
const REWARDS = [cusdc(5000), cusdc(2000), cusdc(500), cusdc(100)] as const
const [CRITICAL, HIGH, LOW] = [0, 1, 3] as const

const headings: string[] = []
function section(title: string): void {
  headings.push(title)
  console.log(`\n=== ${title} ===`)
}

async function contextFor(index: number): Promise<FlowContext> {
  const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index })
  const walletClient = makeBurnerWalletClient(config, account)
  const sdk = await buildZamaSdk({ config, publicClient, walletClient })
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

async function main(): Promise<void> {
  const chainId = await publicClient.getChainId()
  assert.equal(chainId, 31337, 'expected a local Hardhat node on chain 31337')
  const owner = await contextFor(0)
  const triager = await contextFor(1)
  const researcher = await contextFor(2)
  const outsider = await contextFor(3)
  const observer = await contextFor(4)
  const all = [owner, triager, researcher, outsider, observer]

  section('Roles (Hardhat development accounts)')
  console.log('owner     ', owner.account)
  console.log('triager   ', triager.account)
  console.log('researcher', researcher.account)
  console.log('outsider  ', outsider.account)
  console.log('observer  ', observer.account)
  console.log('bounty    ', config.bountyAddress)
  console.log('cUSDCMock ', config.cusdcAddress)
  const start = await readChainSnapshot(publicClient, config)
  assert.equal(start.programCount, 0, 'expected a fresh deployment (programCount = 0). Restart the node + redeploy.')
  assert.equal(start.reportCount, 0)

  // -------------------------------------------------------------------------------------------
  section('1) Owner creates "Acme Protocol" with encrypted rewards [5000, 2000, 500, 100] cUSDC')
  const p1 = await createProgram(owner, { scope: 'acme-protocol/scope-v1', triager: triager.account, rewards: REWARDS })
  assert.equal(p1.programId, 1n)
  console.log('  createProgram tx', p1.hash)
  console.log('  scopeHash', p1.scopeHash)
  const program1 = (await readChainSnapshot(publicClient, config)).programs[0]!
  console.log('  reward handles', [program1.rewardCritical, program1.rewardHigh, program1.rewardMedium, program1.rewardLow].map((h) => `${h.slice(0, 12)}…`).join(', '))
  assert.ok(!/^0x0+$/.test(program1.rewardCritical) && program1.owner === owner.account && program1.triager === triager.account)

  const table1 = await decryptRewardTable(owner, program1)
  console.log('  owner decrypts reward table:', [table1.critical, table1.high, table1.medium, table1.low].map((v) => formatCusdc(v)).join(' / '))
  assert.deepEqual([table1.critical, table1.high, table1.medium, table1.low], [...REWARDS])
  assert.equal((await probeDecrypt(observer, { encryptedValue: program1.rewardCritical, contractAddress: config.bountyAddress })).allowed, false)
  assert.equal((await probeDecrypt(triager, { encryptedValue: program1.rewardCritical, contractAddress: config.bountyAddress })).allowed, false)
  assert.equal((await probeDecrypt(researcher, { encryptedValue: program1.rewardHigh, contractAddress: config.bountyAddress })).allowed, false)
  console.log('  observer / triager / researcher probes of reward handles: denied by ACL')

  // -------------------------------------------------------------------------------------------
  section('2) Owner funds program 1 with 8,000 cUSDC (mint → encrypt → confidentialTransferAndCall)')
  const fundingSteps: FundStepUpdate[] = []
  const fund1 = await fundProgram(
    owner,
    { programId: 1n, amountBase: cusdc(8000) },
    (update) => {
      const idx = fundingSteps.findIndex((s) => s.key === update.key)
      if (idx >= 0) fundingSteps[idx] = update
      else fundingSteps.push(update)
    },
  )
  for (const s of fundingSteps) console.log(`  [${s.status}] ${s.label}${s.hash ? ` (${s.hash.slice(0, 12)}…)` : ''}`)
  assert.ok(fundingSteps.every((s) => s.status === 'done'), 'all funding steps should finish')
  assert.ok(!fund1.escrowUnchanged, 'escrow handle should change after funding')
  console.log('  escrow handle', `${fund1.escrowBefore.slice(0, 12)}… → ${fund1.escrowAfter.slice(0, 12)}…`)
  const escrowProbe = await probeDecrypt(owner, { encryptedValue: fund1.escrowAfter, contractAddress: config.bountyAddress })
  assert.equal(escrowProbe.allowed, false)
  console.log('  owner probe of escrow handle: denied by ACL (escrow is contract-only)')

  // -------------------------------------------------------------------------------------------
  section('3) Researcher submits report commitment (content stays off-chain)')
  const r1 = await submitReport(researcher, { programId: 1n, reportUri: 'ipfs://cipherbounty/report-high.md' })
  assert.equal(r1.reportId, 1n)
  assert.equal(commitmentOf(r1.draft.reportHash, r1.draft.salt), r1.draft.commitment)
  console.log('  reportId 1 | commitment', r1.draft.commitment)
  const report1Pending = await readReport(publicClient, config, 1n)
  assert.equal(report1Pending.status, 0)
  assert.ok(/^0x0+$/.test(report1Pending.payout), 'pending report has no payout handle')

  section('4) Only the triager can triage: owner attempt is rejected')
  await expectRevert(triageReport(owner, { reportId: 1n, severity: HIGH }), 'NotTriager')

  section('5) Triager submits encrypted severity HIGH (index 1) → settlement')
  const triageHash = await triageReport(triager, { reportId: 1n, severity: HIGH })
  console.log('  triage tx', triageHash)
  const report1 = await readReport(publicClient, config, 1n)
  assert.equal(report1.status, 1)
  assert.ok(report1.settledAt > 0n)
  console.log('  report 1 status Settled | payout handle', `${report1.payout.slice(0, 14)}…`)

  section('6) Researcher decrypts own payout (contractAddress = CipherBounty) and balance (contractAddress = cUSDC)')
  const payout1 = await decryptReportPayout(researcher, report1)
  const payout1Value = payout1[report1.payout.toLowerCase()]!
  console.log('  payout  =', formatCusdc(payout1Value), 'cUSDC (expected HIGH = 2,000)')
  assert.equal(payout1Value, cusdc(2000))
  const balanceAfter1 = await decryptOwnBalance(researcher)
  console.log('  balance =', formatCusdc(balanceAfter1.value), 'cUSDC')
  assert.equal(balanceAfter1.value, cusdc(2000))

  section('7) Observer, owner and triager probes of the same payout handle are denied')
  for (const [label, ctx] of [['observer', observer], ['owner', owner], ['triager', triager], ['outsider', outsider]] as const) {
    const probe = await probeDecrypt(ctx, { encryptedValue: report1.payout, contractAddress: config.bountyAddress })
    assert.equal(probe.allowed, false, `${label} must not decrypt the payout`)
    console.log(`  ${label} probe: denied by ACL`)
  }

  // -------------------------------------------------------------------------------------------
  section('8) Escrow cap: program 2 funded with 1,500; Critical report (5,000 reward) pays 1,500')
  const p2 = await createProgram(owner, { scope: 'acme-protocol/scope-v2', triager: triager.account, rewards: REWARDS })
  assert.equal(p2.programId, 2n)
  const fund2 = await fundProgram(owner, { programId: 2n, amountBase: cusdc(1500) })
  assert.ok(!fund2.escrowUnchanged)
  const r2 = await submitReport(researcher, { programId: 2n, reportUri: 'ipfs://cipherbounty/report-critical.md' })
  assert.equal(r2.reportId, 2n)
  await triageReport(triager, { reportId: 2n, severity: CRITICAL })
  const report2 = await readReport(publicClient, config, 2n)
  assert.equal(report2.status, 1)
  const payout2 = await decryptReportPayout(researcher, report2)
  const payout2Value = payout2[report2.payout.toLowerCase()]!
  console.log('  Critical payout on 1,500 escrow =', formatCusdc(payout2Value), 'cUSDC (capped, no revert)')
  assert.equal(payout2Value, cusdc(1500))
  const balanceAfter2 = await decryptOwnBalance(researcher)
  assert.equal(balanceAfter2.value, cusdc(3500))

  section('9) Double-settle attempt on report 1 reverts ReportNotPending')
  await expectRevert(triageReport(triager, { reportId: 1n, severity: HIGH }), 'ReportNotPending')

  // -------------------------------------------------------------------------------------------
  section('10) Low severity + optional revealReport on program 1')
  const r3 = await submitReport(researcher, { programId: 1n, reportUri: 'ipfs://cipherbounty/report-low.md' })
  assert.equal(r3.reportId, 3n)
  await triageReport(triager, { reportId: 3n, severity: LOW })
  const report3 = await readReport(publicClient, config, 3n)
  const payout3 = await decryptReportPayout(researcher, report3)
  assert.equal(payout3[report3.payout.toLowerCase()], cusdc(100))
  console.log('  Low payout =', formatCusdc(payout3[report3.payout.toLowerCase()]!), 'cUSDC')
  await expectRevert(revealReport(researcher, { reportId: 3n, reportHash: r3.draft.reportHash, salt: `0x${'11'.repeat(32)}` as Hex }), 'InvalidReveal')
  await revealReport(researcher, { reportId: 3n, reportHash: r3.draft.reportHash, salt: r3.draft.salt })
  const revealed = await readReport(publicClient, config, 3n)
  assert.equal(revealed.revealedReportHash.toLowerCase(), r3.draft.reportHash.toLowerCase())
  await expectRevert(revealReport(researcher, { reportId: 3n, reportHash: r3.draft.reportHash, salt: r3.draft.salt }), 'AlreadyRevealed')
  console.log('  revealReport stored reportHash; second reveal rejected')

  // -------------------------------------------------------------------------------------------
  section('11) Owner administration on program 3: setTriager, setPaused, closeProgram')
  const p3 = await createProgram(owner, { scope: 'acme-protocol/scope-v3', triager: triager.account, rewards: REWARDS })
  assert.equal(p3.programId, 3n)
  await expectRevert(setTriager(researcher, { programId: 3n, newTriager: outsider.account }), 'NotProgramOwner')
  await setTriager(owner, { programId: 3n, newTriager: outsider.account })
  let program3 = (await readChainSnapshot(publicClient, config)).programs[2]!
  assert.equal(program3.triager, outsider.account)
  await setPaused(owner, { programId: 3n, paused: true })
  await expectRevert(submitReport(researcher, { programId: 3n, reportUri: 'ipfs://cipherbounty/paused.md' }), 'ProgramIsPaused')
  await setPaused(owner, { programId: 3n, paused: false })
  console.log('  triager rotated to outsider; pause blocks submitReport; unpaused again')
  const close3 = await closeProgram(owner, { programId: 3n })
  console.log('  closeProgram(3) tx', close3)
  program3 = (await readChainSnapshot(publicClient, config)).programs[2]!
  assert.equal(program3.closed, true)

  section('12) Close programs 1 & 2; owner decrypts the refunded cUSDC balance')
  const beforeCloseBalance = await decryptOwnBalance(owner)
  assert.equal(beforeCloseBalance.value, 0n, 'owner only held wrapped cUSDC transiently during funding')
  await closeProgram(owner, { programId: 1n })
  await closeProgram(owner, { programId: 2n })
  const ownerBalance = await decryptOwnBalance(owner)
  const expectedRefund = cusdc(8000) - cusdc(2000) - cusdc(100) // program 1: funded minus paid
  console.log('  refunds: program 1 =', formatCusdc(expectedRefund), 'cUSDC; program 2 = 0 cUSDC (fully paid)')
  console.log('  owner balance after closing =', formatCusdc(ownerBalance.value), 'cUSDC')
  assert.equal(ownerBalance.value, expectedRefund)
  const finalBalance = await decryptOwnBalance(researcher)
  assert.equal(finalBalance.value, cusdc(3600))

  section('13) Faucet helper (local mock mint) credits cUSDC without wrapping')
  const faucet = await faucetCusdc(outsider, cusdc(250))
  assert.equal(faucet.hashes.length, 1)
  const outsiderBalance = await decryptOwnBalance(outsider)
  console.log('  outsider faucet mint 250 cUSDC → decrypted balance', formatCusdc(outsiderBalance.value), 'cUSDC')
  assert.equal(outsiderBalance.value, cusdc(250))

  // -------------------------------------------------------------------------------------------
  section('Summary')
  const snapshot = await readChainSnapshot(publicClient, config)
  assert.equal(snapshot.programCount, 3)
  assert.equal(snapshot.reportCount, 3)
  assert.ok(snapshot.reports.every((r) => r.status === 1))
  console.log('  programs:', snapshot.programCount, '| reports:', snapshot.reportCount, '(all Settled)')
  console.log('  researcher payouts: 2,000 + 1,500 + 100 = 3,600 cUSDC; owner refund 5,900 cUSDC; funded 9,500 cUSDC')
  assert.equal(cusdc(3600) + expectedRefund, cusdc(9500))
  console.log('  observer could decrypt nothing; double-settle reverted; escrow cap held. OK')

  for (const ctx of all) ctx.sdk.terminate()
}

main().catch((error) => {
  console.error('\nREHEARSAL FAILED:', error)
  process.exitCode = 1
})
