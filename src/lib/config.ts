// Chain/deployment configuration, resolved from Vite env vars (VITE_*). Pure function so it can be
// unit-tested and reused by scripts outside Vite.
import { getAddress, isAddress, type Address } from 'viem'

export type ChainMode = 'local' | 'testnet'

export interface AppConfig {
  mode: ChainMode
  isLocal: boolean
  chainId: 31337 | 97
  chainName: string
  rpcUrl: string
  /** Zama relayer URL (testnet only; local mode uses the SDK's cleartext transport). */
  relayerUrl: string
  /** Block explorer base URL without trailing slash; undefined on the local node. */
  explorerBaseUrl?: string
  bountyAddress: Address
  cusdcAddress: Address
  /** Underlying USDCMock (testnet only; used for the mint → approve → wrap faucet pipeline). */
  usdcAddress?: Address
  /** Optional explicit gas limit for FHE transactions (some RPCs underestimate them). */
  gasLimit?: bigint
}

export interface ConfigResult {
  config?: AppConfig
  errors: string[]
}

/** Canonical Zama / BSC testnet addresses (checked 2026-12-25; see contract repo README "BSC testnet reference"). */
export const TESTNET_DEFAULTS = {
  chainId: 97,
  chainName: 'BNB Smart Chain Testnet',
  rpcUrl: 'https://bsc-testnet.bnbchain.org',
  relayerUrl: 'https://relayer.testnet.zama.org',
  explorerBaseUrl: 'https://testnet.bscscan.com',
  cusdcAddress: '0xbD875FBC6048461f703691793049Da082CeF9e78',
  usdcAddress: '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC',
} as const

export const LOCAL_DEFAULTS = {
  chainId: 31337,
  chainName: 'Hardhat Local',
  rpcUrl: 'http://127.0.0.1:8545',
} as const

/** Faucet / reference links shown in the network banner (external, informational). */
export const FAUCET_LINKS = [
  { label: 'BNB testnet faucet', url: 'https://www.bnbchain.org/en/testnet-faucet' },
  { label: 'QuickNode BSC faucet', url: 'https://faucet.quicknode.com/binance-smart-chain/bnb-testnet' },
] as const

export const CUSDCMOCK_DOCS_URL = 'https://docs.zama.org/protocol/addresses/testnet/apps'

function readEnv(env: Record<string, string | undefined>, key: string): string {
  const value = env[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Resolve the app configuration from env vars:
 *   VITE_CHAIN_MODE              "testnet" (default) | "local"
 *   VITE_CIPHERBOUNTY_ADDRESS    required — deployed CipherBounty address
 *   VITE_CUSDCMOCK_ADDRESS       cUSDCMock address (defaults to canonical testnet cUSDCMock in testnet mode; required in local mode)
 *   VITE_USDCMOCK_ADDRESS        underlying USDCMock (testnet; defaults to canonical mock)
 *   VITE_RPC_URL                 optional RPC override
 *   VITE_RELAYER_URL             optional Zama relayer override (testnet)
 *   VITE_GAS_LIMIT               optional explicit gas limit (decimal) for FHE transactions
 */
export function resolveConfig(env: Record<string, string | undefined>): ConfigResult {
  const errors: string[] = []

  const modeRaw = (readEnv(env, 'VITE_CHAIN_MODE') || 'testnet').toLowerCase()
  let mode: ChainMode
  if (['local', 'localhost', 'hardhat'].includes(modeRaw)) mode = 'local'
  else if (['testnet', 'bsc', 'bsctestnet'].includes(modeRaw)) mode = 'testnet'
  else {
    errors.push(`VITE_CHAIN_MODE must be "testnet" or "local" (got "${modeRaw}").`)
    mode = 'testnet'
  }
  const isLocal = mode === 'local'

  const rpcDefault = isLocal ? LOCAL_DEFAULTS.rpcUrl : TESTNET_DEFAULTS.rpcUrl
  const rpcUrl = readEnv(env, 'VITE_RPC_URL') || rpcDefault
  if (!/^https?:\/\//i.test(rpcUrl)) errors.push(`VITE_RPC_URL must be an http(s) URL (got "${rpcUrl}").`)

  const relayerUrl = isLocal ? '' : readEnv(env, 'VITE_RELAYER_URL') || TESTNET_DEFAULTS.relayerUrl
  if (!isLocal && !/^https?:\/\//i.test(relayerUrl)) errors.push(`VITE_RELAYER_URL must be an http(s) URL (got "${relayerUrl}").`)

  const bountyRaw = readEnv(env, 'VITE_CIPHERBOUNTY_ADDRESS')
  let bountyAddress: Address | undefined
  if (!bountyRaw) {
    errors.push(
      isLocal
        ? 'VITE_CIPHERBOUNTY_ADDRESS is not set. Copy it from the Ignition deploy output (CipherBountyLocalModule#CipherBounty).'
        : 'VITE_CIPHERBOUNTY_ADDRESS is not set. Deploy CipherBountyTestnet.ts and paste the deployed address.',
    )
  } else if (!isAddress(bountyRaw)) {
    errors.push(`VITE_CIPHERBOUNTY_ADDRESS is not a valid EVM address: "${bountyRaw}".`)
  } else {
    bountyAddress = getAddress(bountyRaw)
  }

  const cusdcDefault = isLocal ? '' : TESTNET_DEFAULTS.cusdcAddress
  const cusdcRaw = readEnv(env, 'VITE_CUSDCMOCK_ADDRESS') || cusdcDefault
  let cusdcAddress: Address | undefined
  if (!cusdcRaw) {
    errors.push('VITE_CUSDCMOCK_ADDRESS is not set. Use the MockConfidentialToken address from the Ignition deploy output.')
  } else if (!isAddress(cusdcRaw)) {
    errors.push(`VITE_CUSDCMOCK_ADDRESS is not a valid EVM address: "${cusdcRaw}".`)
  } else {
    cusdcAddress = getAddress(cusdcRaw)
  }

  let usdcAddress: Address | undefined
  if (!isLocal) {
    const usdcRaw = readEnv(env, 'VITE_USDCMOCK_ADDRESS') || TESTNET_DEFAULTS.usdcAddress
    if (!isAddress(usdcRaw)) errors.push(`VITE_USDCMOCK_ADDRESS is not a valid EVM address: "${usdcRaw}".`)
    else usdcAddress = getAddress(usdcRaw)
  }

  let gasLimit: bigint | undefined
  const gasRaw = readEnv(env, 'VITE_GAS_LIMIT')
  if (gasRaw) {
    if (!/^\d+$/.test(gasRaw)) errors.push(`VITE_GAS_LIMIT must be a decimal integer (got "${gasRaw}").`)
    else {
      gasLimit = BigInt(gasRaw)
      if (gasLimit < 21_000n) errors.push('VITE_GAS_LIMIT must be at least 21000.')
    }
  }

  if (errors.length > 0 || !bountyAddress || !cusdcAddress) return { errors }

  const config: AppConfig = {
    mode,
    isLocal,
    chainId: isLocal ? LOCAL_DEFAULTS.chainId : TESTNET_DEFAULTS.chainId,
    chainName: isLocal ? LOCAL_DEFAULTS.chainName : TESTNET_DEFAULTS.chainName,
    rpcUrl,
    relayerUrl,
    explorerBaseUrl: isLocal ? undefined : TESTNET_DEFAULTS.explorerBaseUrl,
    bountyAddress,
    cusdcAddress,
    ...(usdcAddress ? { usdcAddress } : {}),
    ...(gasLimit !== undefined ? { gasLimit } : {}),
  }
  return { config, errors: [] }
}

export function explorerTxUrl(config: AppConfig, hash: string): string | null {
  return config.explorerBaseUrl ? `${config.explorerBaseUrl}/tx/${hash}` : null
}

export function explorerAddressUrl(config: AppConfig, address: string): string | null {
  return config.explorerBaseUrl ? `${config.explorerBaseUrl}/address/${address}` : null
}

export function explorerWriteUrl(config: AppConfig, address: string): string | null {
  return config.explorerBaseUrl ? `${config.explorerBaseUrl}/address/${address}#writeContract` : null
}
