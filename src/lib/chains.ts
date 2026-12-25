// viem clients + Zama SDK construction for both modes:
//   testnet: bscTestnet chain preset + web() relayer (shared Zama testnet relayer, no API key)
//   local:   hardhat chain preset + cleartext() relayer against `npx hardhat node` (cleartext FHEVM stack)
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  http,
  type Account,
  type Address,
  type Chain,
  type EIP1193Provider,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { ZamaSDK, cleartext } from '@zama-fhe/sdk'
import { createConfig as createZamaConfig } from '@zama-fhe/sdk/viem'
import { web } from '@zama-fhe/sdk/web'
import { bscTestnet as zamaBscTestnet, hardhat as zamaHardhat, type FheChain } from '@zama-fhe/sdk/chains'
import type { AppConfig } from './config.ts'

/**
 * Cleartext host contracts deployed by `npx hardhat node --network hardhatMainnet`
 * (@fhevm/host-contracts-cleartext 0.14.1, fixed localhost addresses — mirrored by the SDK's
 * `hardhat` chain preset). We only read their EIP-712 domains to keep the SDK chain object in
 * sync with the node (see resolveZamaChain).
 */
export const LOCAL_INPUT_VERIFIER = '0x36772142b74871f255CbD7A3e89B401d3e45825f' as const
export const LOCAL_KMS_VERIFIER = '0x901F8942346f7AB3a01F6D7613119Bca447Bb030' as const

const EIP712_DOMAIN_ABI = [
  {
    type: 'function',
    name: 'eip712Domain',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'fields', type: 'bytes1' },
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
      { name: 'salt', type: 'bytes32' },
      { name: 'extensions', type: 'uint256[]' },
    ],
  },
] as const

/** viem chain definition for the configured network (RPC overridden from config). */
export function viemChainFor(config: AppConfig): Chain {
  return defineChain({
    id: config.chainId,
    name: config.chainName,
    nativeCurrency: config.isLocal
      ? { name: 'Ether', symbol: 'ETH', decimals: 18 }
      : { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
    blockExplorers: config.explorerBaseUrl
      ? { default: { name: 'BscScan (testnet)', url: config.explorerBaseUrl } }
      : undefined,
    testnet: true,
  })
}

export function makePublicClient(config: AppConfig): PublicClient {
  return createPublicClient({
    chain: viemChainFor(config),
    transport: http(config.rpcUrl, { timeout: 30_000, retryCount: 2 }),
  })
}

/** Burner mode: transactions are signed locally and broadcast over the configured RPC. */
export function makeBurnerWalletClient(config: AppConfig, account: Account): WalletClient {
  return createWalletClient({
    account,
    chain: viemChainFor(config),
    transport: http(config.rpcUrl, { timeout: 60_000 }),
  })
}

/** Injected mode: transactions are signed by the browser wallet (MetaMask-style EIP-1193 provider). */
export function makeInjectedWalletClient(
  config: AppConfig,
  account: Address,
  provider: EIP1193Provider,
): WalletClient {
  return createWalletClient({
    account,
    chain: viemChainFor(config),
    transport: custom(provider),
  })
}

/**
 * Build the Zama SDK chain object.
 *
 * testnet: the `bscTestnet` preset, with RPC/relayer URLs from config.
 * local:   the `hardhat` preset, with its EIP-712 gateway fields refreshed from the running node.
 *
 * Why local needs the refresh: the node's cleartext host contracts (@fhevm/host-contracts-cleartext
 * 0.14.1, used by @fhevm/hardhat-plugin-v3 0.14.1 in the contract repo) use a newer gateway domain
 * (gatewayChainId 100733346448153 and different InputVerification / Decryption verifying contracts)
 * than the values baked into @zama-fhe/sdk 3.10.0's bundled `hardhat` preset (10901 / older
 * addresses). With the stale domain the SDK recovers the wrong coprocessor signer while verifying
 * the cleartext relayer's input-proof signatures (UnknownSignerError). Reading eip712Domain() from
 * the node's two verifiers and overriding those three fields fixes encryption + decryption.
 */
export async function resolveZamaChain(config: AppConfig, publicClient: PublicClient): Promise<FheChain> {
  if (!config.isLocal) {
    return { ...zamaBscTestnet, network: config.rpcUrl, relayerUrl: config.relayerUrl }
  }
  const [inputDomain, kmsDomain] = await Promise.all([
    publicClient.readContract({ address: LOCAL_INPUT_VERIFIER, abi: EIP712_DOMAIN_ABI, functionName: 'eip712Domain' }),
    publicClient.readContract({ address: LOCAL_KMS_VERIFIER, abi: EIP712_DOMAIN_ABI, functionName: 'eip712Domain' }),
  ])
  const gatewayChainId = Number(inputDomain[3])
  if (!Number.isSafeInteger(gatewayChainId) || gatewayChainId <= 0) {
    throw new Error(`Unexpected gateway chain id from the local input verifier: ${String(inputDomain[3])}`)
  }
  return {
    ...zamaHardhat,
    network: config.rpcUrl,
    gatewayChainId,
    verifyingContractAddressInputVerification: inputDomain[4],
    verifyingContractAddressDecryption: kmsDomain[4],
  }
}

export interface SdkParams {
  config: AppConfig
  publicClient: PublicClient
  walletClient: WalletClient
  /** EIP-1193 provider (injected mode only) so the SDK can follow wallet lifecycle events. */
  ethereum?: EIP1193Provider
}

/** Build a ZamaSDK bound to the current signer and chain, using the right relayer for the mode. */
export async function buildZamaSdk(params: SdkParams): Promise<ZamaSDK> {
  const { config, publicClient, walletClient, ethereum } = params
  const chain = await resolveZamaChain(config, publicClient)
  const relayers = config.isLocal
    ? { [chain.id]: cleartext() }
    : { [chain.id]: web() }
  const zamaConfig = createZamaConfig({
    chains: [chain],
    publicClient,
    walletClient,
    ...(ethereum ? { ethereum } : {}),
    relayers,
  })
  return new ZamaSDK(zamaConfig)
}

/** Normalize a handle/hash for use as a React state key. */
export function handleKey(handle: Hex | string): string {
  return handle.toLowerCase()
}
