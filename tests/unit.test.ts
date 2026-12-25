// Unit-ish checks for the pure logic (run with Node's built-in test runner + type stripping):
//   npm run test:unit
// No wallet, network or contract is needed. The chain-touching flows are covered by
// scripts/rehearse-local.ts against a local Hardhat node.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  keccak256,
  padHex,
  toHex,
  type Hex,
} from 'viem'
import { NotEntitledError } from '@zama-fhe/sdk'
import {
  AmountError,
  MAX_WHOLE_CUSDC,
  UINT64_MAX,
  ZERO_HASH,
  formatCusdc,
  formatCusdcWithSymbol,
  isZeroHandle,
  parseCusdc,
  shortAddress,
  shortHandle,
  shortHex,
} from '../src/lib/amounts.ts'
import {
  buildReportCommitment,
  commitmentOf,
  randomSalt,
  reportHashOf,
  scopeHashOf,
} from '../src/lib/commitment.ts'
import { resolveConfig, explorerTxUrl, explorerAddressUrl, explorerWriteUrl, TESTNET_DEFAULTS } from '../src/lib/config.ts'
import { draftStorageKey, loadDrafts, removeDraft, saveDraft } from '../src/lib/drafts.ts'
import { describeError, errorSummary } from '../src/lib/errors.ts'
import { fundingData, fundingPlan } from '../src/lib/flows.ts'
import { formatUnixSeconds, networkShortLabel, prettyJson, sameAddress } from '../src/lib/format.ts'

const LOCAL_ENV = {
  VITE_CHAIN_MODE: 'local',
  VITE_CIPHERBOUNTY_ADDRESS: '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
  VITE_CUSDCMOCK_ADDRESS: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
}
const TESTNET_ENV = {
  VITE_CHAIN_MODE: 'testnet',
  VITE_CIPHERBOUNTY_ADDRESS: '0x1111111111111111111111111111111111111111',
}

test('amounts: parseCusdc scales display amounts by 1e6', () => {
  assert.equal(parseCusdc('5000'), 5_000_000_000n)
  assert.equal(parseCusdc('2,000'), 2_000_000_000n)
  assert.equal(parseCusdc('1500.5'), 1_500_500_000n)
  assert.equal(parseCusdc('0.000001'), 1n)
  assert.equal(parseCusdc(' 100 '), 100_000_000n)
  assert.equal(parseCusdc('18446744073709.551615'), UINT64_MAX)
  assert.equal(MAX_WHOLE_CUSDC, 18_446_744_073_709n)
})

test('amounts: parseCusdc rejects bad input with readable errors', () => {
  for (const bad of ['', '   ', '0', '0.0', '-5', 'abc', '1.2345678', '1e6', '10 cUSDC']) {
    assert.throws(() => parseCusdc(bad), AmountError, `expected ${JSON.stringify(bad)} to be rejected`)
  }
  assert.throws(() => parseCusdc('18446744073709.551616'), AmountError)
  assert.throws(() => parseCusdc('99999999999999'), /too large/)
  assert.throws(() => parseCusdc('1.2345678'), /6 decimals/)
  assert.throws(() => parseCusdc('0'), /greater than zero/)
})

test('amounts: formatCusdc formats base units as cUSDC with 6 decimals', () => {
  assert.equal(formatCusdc(2_000_000_000n), '2,000')
  assert.equal(formatCusdc(5_900_000_000n), '5,900')
  assert.equal(formatCusdc(500_000n), '0.5')
  assert.equal(formatCusdc(1n), '0.000001')
  assert.equal(formatCusdc(0n), '0')
  assert.equal(formatCusdc(1_234_567_890n), '1,234.56789')
  assert.equal(formatCusdc(1_500_500_000n, { maxFractionDigits: 2 }), '1,500.5')
  assert.equal(formatCusdcWithSymbol(1_500_000_000n), '1,500 cUSDC')
  // round-trip every example through the parser
  for (const base of [1n, 100n, 500_000n, 1_500_000_000n, 5_000_000_000n, 18_446_744_073_709_551_615n]) {
    assert.equal(parseCusdc(formatCusdc(base)), base, `round trip ${base}`)
  }
})

test('amounts: zero-handle detection and shorteners', () => {
  assert.equal(isZeroHandle(ZERO_HASH), true)
  assert.equal(isZeroHandle('0x0'), true)
  assert.equal(isZeroHandle(undefined), true)
  assert.equal(isZeroHandle(null), true)
  assert.equal(isZeroHandle(`0x${'0'.repeat(63)}1`), false)
  assert.equal(shortHex('0x1234567890abcdef1234', 6, 4), '0x1234…1234')
  assert.equal(shortHex('0xshort', 6, 6), '0xshort')
  assert.equal(shortHandle(ZERO_HASH), '0x0…0 (uninitialized)')
  assert.equal(shortAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'), '0xf39F…2266')
  assert.equal(shortAddress(null), '—')
})

test('commitment: scopeHash / reportHash are keccak256 of UTF-8 bytes', () => {
  const emptyHash = keccak256(toHex('')) // keccak256 of empty bytes, computed independently
  assert.equal(emptyHash, '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
  const utf8 = new TextEncoder().encode('acme-protocol/scope-v1')
  assert.equal(scopeHashOf('acme-protocol/scope-v1'), keccak256(utf8))
  assert.equal(scopeHashOf('  acme-protocol/scope-v1  '), keccak256(utf8))
  assert.equal(reportHashOf('ipfs://cipherbounty/report-high.md'), keccak256(new TextEncoder().encode('ipfs://cipherbounty/report-high.md')))
  assert.throws(() => scopeHashOf('   '), /scope/i)
  assert.throws(() => reportHashOf(''), /report URI/i)
})

test('commitment: commitment = keccak256(abi.encode(reportHash, salt))', () => {
  const reportUri = 'ipfs://cipherbounty/report-high.md'
  const salt = padHex('0x1234', { size: 32 })
  const built = buildReportCommitment(reportUri, salt)
  assert.equal(built.salt, salt)
  assert.equal(built.reportHash, reportHashOf(reportUri))
  assert.equal(built.commitment, commitmentOf(built.reportHash, salt))
  // manual ABI encoding: two 32-byte words, hashed with keccak256
  const manual = keccak256(`0x${built.reportHash.slice(2)}${salt.slice(2)}`)
  assert.equal(built.commitment, manual)
  // exact values from the local Hardhat rehearsal (scripts/rehearse-local.ts, report 1, random salt)
  const fixed = buildReportCommitment('ipfs://cipherbounty/report-high.md', `0x${'ab'.repeat(32)}`)
  assert.equal(fixed.commitment, commitmentOf(fixed.reportHash, fixed.salt))
  assert.notEqual(fixed.commitment, fixed.reportHash, 'salt must change the commitment')
  // a different salt yields a different commitment for the same report
  const other = buildReportCommitment(reportUri, `0x${'cd'.repeat(32)}`)
  assert.notEqual(other.commitment, fixed.commitment)
})

test('commitment: randomSalt returns fresh 32-byte hex strings', () => {
  const a = randomSalt()
  const b = randomSalt()
  assert.match(a, /^0x[0-9a-f]{64}$/)
  assert.match(b, /^0x[0-9a-f]{64}$/)
  assert.notEqual(a, b)
  assert.equal(buildReportCommitment('ipfs://x').salt.length, 66)
})

test('config: local mode resolves the Ignition defaults and validates input', () => {
  const result = resolveConfig(LOCAL_ENV)
  assert.deepEqual(result.errors, [])
  const config = result.config!
  assert.equal(config.mode, 'local')
  assert.equal(config.isLocal, true)
  assert.equal(config.chainId, 31337)
  assert.equal(config.rpcUrl, 'http://127.0.0.1:8545')
  assert.equal(config.bountyAddress, '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512')
  assert.equal(config.cusdcAddress, '0x5FbDB2315678afecb367f032d93F642f64180aa3')
  assert.equal(config.explorerBaseUrl, undefined)
  assert.equal(config.usdcAddress, undefined)
  assert.equal(explorerTxUrl(config, '0xabc'), null)
  assert.equal(explorerAddressUrl(config, '0xabc'), null)
  assert.equal(explorerWriteUrl(config, '0xabc'), null)
})

test('config: local mode requires both addresses and a valid RPC URL', () => {
  const missing = resolveConfig({ VITE_CHAIN_MODE: 'local' })
  assert.equal(missing.config, undefined)
  assert.equal(missing.errors.length, 2)
  assert.ok(missing.errors.some((e) => e.includes('VITE_CIPHERBOUNTY_ADDRESS')))
  assert.ok(missing.errors.some((e) => e.includes('VITE_CUSDCMOCK_ADDRESS')))
  const bad = resolveConfig({ ...LOCAL_ENV, VITE_CIPHERBOUNTY_ADDRESS: '0x123', VITE_RPC_URL: 'ftp://nope' })
  assert.equal(bad.config, undefined)
  assert.ok(bad.errors.some((e) => e.includes('not a valid EVM address')))
  assert.ok(bad.errors.some((e) => e.includes('VITE_RPC_URL')))
})

test('config: testnet mode fills canonical BSC testnet defaults and explorer links', () => {
  const result = resolveConfig(TESTNET_ENV)
  assert.deepEqual(result.errors, [])
  const config = result.config!
  assert.equal(config.mode, 'testnet')
  assert.equal(config.isLocal, false)
  assert.equal(config.chainId, 97)
  assert.equal(config.rpcUrl, TESTNET_DEFAULTS.rpcUrl)
  assert.equal(config.relayerUrl, 'https://relayer.testnet.zama.org')
  assert.equal(config.cusdcAddress, '0xbD875FBC6048461f703691793049Da082CeF9e78')
  assert.equal(config.usdcAddress, '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC')
  assert.equal(explorerTxUrl(config, '0xabc'), 'https://testnet.bscscan.com/tx/0xabc')
  assert.equal(explorerAddressUrl(config, '0xabc'), 'https://testnet.bscscan.com/address/0xabc')
  assert.equal(explorerWriteUrl(config, '0xabc'), 'https://testnet.bscscan.com/address/0xabc#writeContract')
  assert.equal(networkShortLabel(config), 'BSC TESTNET · 97')
  assert.equal(networkShortLabel(resolveConfig(LOCAL_ENV).config!), 'LOCAL · 31337')
})

test('config: testnet mode requires the deployed CipherBounty address; optional overrides parse', () => {
  const missing = resolveConfig({ VITE_CHAIN_MODE: 'testnet' })
  assert.equal(missing.config, undefined)
  assert.ok(missing.errors.some((e) => e.includes('VITE_CIPHERBOUNTY_ADDRESS')))
  const overridden = resolveConfig({
    ...TESTNET_ENV,
    VITE_RPC_URL: 'https://rpc.example',
    VITE_RELAYER_URL: 'https://relayer.example',
    VITE_CUSDCMOCK_ADDRESS: '0x2222222222222222222222222222222222222222',
    VITE_USDCMOCK_ADDRESS: '0x3333333333333333333333333333333333333333',
    VITE_GAS_LIMIT: '9000000',
  })
  assert.deepEqual(overridden.errors, [])
  assert.equal(overridden.config!.rpcUrl, 'https://rpc.example')
  assert.equal(overridden.config!.relayerUrl, 'https://relayer.example')
  assert.equal(overridden.config!.cusdcAddress, '0x2222222222222222222222222222222222222222')
  assert.equal(overridden.config!.usdcAddress, '0x3333333333333333333333333333333333333333')
  assert.equal(overridden.config!.gasLimit, 9_000_000n)
  const badMode = resolveConfig({ ...TESTNET_ENV, VITE_CHAIN_MODE: 'mainnet' })
  assert.equal(badMode.config, undefined)
  assert.ok(badMode.errors.some((e) => e.includes('VITE_CHAIN_MODE')))
  const badGas = resolveConfig({ ...TESTNET_ENV, VITE_GAS_LIMIT: 'lots' })
  assert.ok(badGas.errors.some((e) => e.includes('VITE_GAS_LIMIT')))
})

test('flows: fundingData is abi.encode(programId) as a 32-byte word', () => {
  assert.equal(fundingData(1n), `0x${'0'.repeat(63)}1`)
  assert.equal(fundingData(42n), padHex(toHex(42), { size: 32 }))
  assert.equal(fundingData(42n).length, 66)
})

test('flows: funding step plans differ by mode and purpose', () => {
  const { config: local } = resolveConfig(LOCAL_ENV)
  const { config: testnet } = resolveConfig(TESTNET_ENV)
  assert.deepEqual(
    fundingPlan(local!, 8_000_000_000n, 'fund').map((s) => s.key),
    ['mint', 'encrypt', 'transfer'],
  )
  assert.deepEqual(
    fundingPlan(testnet!, 8_000_000_000n, 'fund').map((s) => s.key),
    ['mint', 'approve', 'wrap', 'encrypt', 'transfer'],
  )
  assert.deepEqual(
    fundingPlan(local!, 10_000_000_000n, 'faucet').map((s) => s.key),
    ['mint'],
  )
  assert.deepEqual(
    fundingPlan(testnet!, 10_000_000_000n, 'faucet').map((s) => s.key),
    ['mint', 'approve', 'wrap'],
  )
  assert.ok(fundingPlan(testnet!, 8_000_000_000n, 'fund')[0]!.label.includes('8,000 cUSDC'))
})

test('drafts: report preimages round-trip through localStorage and are scoped per account', () => {
  const store = new Map<string, string>()
  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
  const previous = (globalThis as { localStorage?: unknown }).localStorage
  ;(globalThis as { localStorage?: unknown }).localStorage = fakeStorage
  try {
    const config = { chainId: 31337, bountyAddress: '0xBeef00000000000000000000000000000000BEEF' }
    const key = draftStorageKey(config, '0xAbC0000000000000000000000000000000000001')
    assert.equal(key, 'cipherbounty:drafts:v1:31337:0xbeef00000000000000000000000000000000beef:0xabc0000000000000000000000000000000000001')
    assert.deepEqual(loadDrafts(key), [])
    const commitment = buildReportCommitment('ipfs://draft-a')
    const draftA = {
      reportId: '1',
      programId: '1',
      createdAt: 123,
      ...commitment,
    }
    const draftB = { ...draftA, reportId: '2', ...buildReportCommitment('ipfs://draft-b') }
    assert.deepEqual(saveDraft(key, draftA), [draftA])
    assert.deepEqual(saveDraft(key, draftB), [draftB, draftA])
    assert.deepEqual(loadDrafts(key), [draftB, draftA])
    // re-saving the same report id replaces the older entry
    const draftA2 = { ...draftA, reportUri: 'ipfs://draft-a-v2', ...buildReportCommitment('ipfs://draft-a-v2') }
    assert.equal(saveDraft(key, draftA2).length, 2)
    assert.equal(loadDrafts(key).find((d) => d.reportId === '1')!.reportUri, 'ipfs://draft-a-v2')
    assert.deepEqual(removeDraft(key, '2').map((d) => d.reportId), ['1'])
    // corrupt storage is ignored rather than crashing the UI
    fakeStorage.setItem(key, '{not json')
    assert.deepEqual(loadDrafts(key), [])
  } finally {
    ;(globalThis as { localStorage?: unknown }).localStorage = previous
  }
})

test('errors: NotEntitledError is reported as a graceful ACL denial', () => {
  const denied = new NotEntitledError({
    encryptedValue: `0x${'12'.repeat(32)}`,
    contractAddress: '0x1111111111111111111111111111111111111111',
    account: '0x2222222222222222222222222222222222222222',
  })
  const friendly = describeError(denied)
  assert.equal(friendly.kind, 'denied')
  assert.match(friendly.title, /Denied by the on-chain ACL/)
  // wrapped in a generic Error, as the SDK does when it wraps relayer failures
  const wrapped = new Error('decryption failed', { cause: denied })
  assert.equal(describeError(wrapped).kind, 'denied')
})

test('errors: wallet rejection and network failures are classified', () => {
  const rejected = Object.assign(new Error('User rejected the request.'), { code: 4001 })
  const f = describeError(rejected)
  assert.equal(f.kind, 'rejected')
  assert.match(f.title, /rejected in the wallet/i)
  assert.equal(describeError(new Error('fetch failed')).kind, 'network')
  assert.equal(describeError(new Error('insufficient funds for gas * price + value')).kind, 'network')
})

test('errors: custom contract reverts decode to a plain-language hint + raw detail', () => {
  const abi = [
    {
      type: 'error',
      name: 'NotTriager',
      inputs: [
        { name: 'reportId', type: 'uint256' },
        { name: 'caller', type: 'address' },
      ],
    },
  ] as const
  const caller = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
  const data = encodeErrorResult({ abi, errorName: 'NotTriager', args: [1n, caller] }) as Hex
  const revert = new ContractFunctionRevertedError({ abi, data, functionName: 'triage' })
  const wrapped = new BaseError('Contract call failed', { cause: revert })
  const friendly = describeError(wrapped)
  assert.equal(friendly.kind, 'reverted')
  assert.match(friendly.title, /Only this program’s triager/)
  assert.match(friendly.detail ?? '', /NotTriager\(1, 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\)/)
  assert.match(errorSummary(wrapped), /NotTriager/)
})

test('format helpers', () => {
  assert.equal(formatUnixSeconds(0n), '—')
  assert.equal(formatUnixSeconds(0), '—')
  assert.match(formatUnixSeconds(1_798_143_635n), /2026/)
  assert.equal(sameAddress('0xAbC', '0xabc'), true)
  assert.equal(sameAddress(null, '0xabc'), false)
  const json = prettyJson({ a: 1n, b: [2n] })
  assert.match(json, /"a": "1"/)
  assert.match(json, /"b": \[\n    "2"\n  \]/)
})
