// Wallet connection: injected EIP-1193 browser wallet OR an in-memory burner private key
// (local/testnet rehearsal only). The burner key never leaves this tab's memory.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getAddress, type Account, type Address, type EIP1193Provider, type Hex, type WalletClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { AppConfig } from '../lib/config.ts'
import { makeBurnerWalletClient, makeInjectedWalletClient } from '../lib/chains.ts'
import { describeError, type FriendlyError } from '../lib/errors.ts'

export type WalletKind = 'injected' | 'burner'

export type InjectedProvider = EIP1193Provider

/** Loose shape of the EIP-1193 event methods (providers accept non-standard events like accountsChanged). */
interface EventfulProvider {
  on?: (event: string, listener: (...args: unknown[]) => void) => void
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
}

interface WalletState {
  kind: WalletKind | null
  address: Address | null
  /** Local signer for burner mode, or the address string for injected mode. */
  account: Account | Address | null
  /** Chain the wallet is actually on (injected) or the configured chain (burner). */
  chainId: number | null
}

const EMPTY: WalletState = { kind: null, address: null, account: null, chainId: null }

export interface WalletApi {
  kind: WalletKind | null
  address: Address | null
  chainId: number | null
  /** True when the wallet is on the chain this app is configured for. */
  chainOk: boolean
  /** Configured chain differs from the connected injected wallet's chain. */
  wrongNetwork: boolean
  hasInjected: boolean
  provider: InjectedProvider | null
  walletClient: WalletClient | null
  connecting: boolean
  error: FriendlyError | null
  connectInjected: () => Promise<boolean>
  connectBurner: (privateKey: string) => Promise<boolean>
  disconnect: () => void
  switchNetwork: () => Promise<void>
  clearError: () => void
}

export function getInjectedProvider(): InjectedProvider | null {
  if (typeof window === 'undefined') return null
  const candidate = (window as unknown as { ethereum?: Partial<InjectedProvider> }).ethereum
  return candidate && typeof candidate.request === 'function' ? (candidate as InjectedProvider) : null
}

function parseChainHex(value: unknown): number | null {
  if (typeof value !== 'string') return null
  try {
    return Number(BigInt(value))
  } catch {
    return null
  }
}

function errorCode(error: unknown): number | undefined {
  const direct = (error as { code?: unknown } | null)?.code
  if (typeof direct === 'number') return direct
  const nested = (error as { cause?: { code?: unknown } } | null)?.cause?.code
  if (typeof nested === 'number') return nested
  const nested2 = (error as { data?: { originalError?: { code?: unknown } } } | null)?.data?.originalError?.code
  return typeof nested2 === 'number' ? nested2 : undefined
}

export function normalizePrivateKey(input: string): Hex {
  const trimmed = input.trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error('Enter a 32-byte hex private key starting with 0x (64 hex characters).')
  }
  return trimmed as Hex
}

export function useWallet(config: AppConfig): WalletApi {
  const [state, setState] = useState<WalletState>(EMPTY)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<FriendlyError | null>(null)

  const provider = useMemo(() => getInjectedProvider(), [])
  const hasInjected = provider !== null

  // Silent reconnect for an injected wallet that already authorised this site.
  useEffect(() => {
    if (!provider) return
    let cancelled = false
    void (async () => {
      try {
        const accounts = (await provider.request({ method: 'eth_accounts' })) as string[]
        if (cancelled || !accounts[0]) return
        const chainHex = await provider.request({ method: 'eth_chainId' })
        setState((prev) =>
          prev.kind === 'burner'
            ? prev
            : {
                kind: 'injected',
                address: getAddress(accounts[0]!),
                account: getAddress(accounts[0]!),
                chainId: parseChainHex(chainHex),
              },
        )
      } catch {
        // No prior authorisation or provider unavailable: stay disconnected.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [provider])

  // Follow wallet account / chain changes while connected through the injected provider.
  useEffect(() => {
    const events = provider as unknown as EventfulProvider | null
    if (!events || state.kind !== 'injected' || typeof events.on !== 'function') return
    const handleAccounts = (...args: unknown[]) => {
      const accounts = (Array.isArray(args[0]) ? args[0] : []) as string[]
      if (accounts.length === 0) {
        setState(EMPTY)
        return
      }
      const address = getAddress(accounts[0]!)
      setState((prev) => (prev.kind === 'injected' ? { ...prev, address, account: address } : prev))
    }
    const handleChain = (...args: unknown[]) => {
      const chainId = parseChainHex(args[0])
      setState((prev) => (prev.kind === 'injected' ? { ...prev, chainId } : prev))
    }
    const handleDisconnect = () => setState(EMPTY)
    events.on('accountsChanged', handleAccounts)
    events.on('chainChanged', handleChain)
    events.on('disconnect', handleDisconnect)
    return () => {
      events.removeListener?.('accountsChanged', handleAccounts)
      events.removeListener?.('chainChanged', handleChain)
      events.removeListener?.('disconnect', handleDisconnect)
    }
  }, [provider, state.kind])

  const connectInjected = useCallback(async () => {
    setError(null)
    if (!provider) {
      setError({
        kind: 'unknown',
        title: 'No injected wallet detected in this browser.',
        detail: 'Install MetaMask/Rabby, or use the testnet-only burner key option.',
      })
      return false
    }
    setConnecting(true)
    try {
      const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
      if (!accounts[0]) throw new Error('The wallet returned no accounts.')
      const address = getAddress(accounts[0])
      const chainHex = await provider.request({ method: 'eth_chainId' })
      setState({ kind: 'injected', address, account: address, chainId: parseChainHex(chainHex) })
      return true
    } catch (caught) {
      setError(describeError(caught))
      return false
    } finally {
      setConnecting(false)
    }
  }, [provider])

  const connectBurner = useCallback(
    async (privateKey: string) => {
      setError(null)
      setConnecting(true)
      try {
        const key = normalizePrivateKey(privateKey)
        const account = privateKeyToAccount(key)
        setState({ kind: 'burner', address: account.address, account, chainId: config.chainId })
        return true
      } catch (caught) {
        setError(describeError(caught))
        return false
      } finally {
        setConnecting(false)
      }
    },
    [config.chainId],
  )

  const disconnect = useCallback(() => {
    setState(EMPTY)
    setError(null)
  }, [])

  const switchNetwork = useCallback(async () => {
    setError(null)
    if (!provider) return
    const chainHex = `0x${config.chainId.toString(16)}`
    try {
      try {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainHex }] })
      } catch (caught) {
        if (errorCode(caught) !== 4902) throw caught
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: chainHex,
              chainName: config.chainName,
              rpcUrls: [config.rpcUrl],
              nativeCurrency: config.isLocal
                ? { name: 'Ether', symbol: 'ETH', decimals: 18 }
                : { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
              ...(config.explorerBaseUrl ? { blockExplorerUrls: [config.explorerBaseUrl] } : {}),
            },
          ],
        })
      }
      const chainId = parseChainHex(await provider.request({ method: 'eth_chainId' }))
      setState((prev) => (prev.kind === 'injected' ? { ...prev, chainId } : prev))
    } catch (caught) {
      setError(describeError(caught))
    }
  }, [provider, config])

  const clearError = useCallback(() => setError(null), [])

  const walletClient = useMemo(() => {
    if (!state.kind || !state.address || !state.account) return null
    if (state.kind === 'burner') {
      return makeBurnerWalletClient(config, state.account as Account)
    }
    if (!provider) return null
    return makeInjectedWalletClient(config, state.address, provider)
  }, [config, provider, state])

  const chainOk = state.address !== null && state.chainId === config.chainId
  const wrongNetwork = state.kind === 'injected' && state.address !== null && !chainOk

  return {
    kind: state.kind,
    address: state.address,
    chainId: state.chainId,
    chainOk,
    wrongNetwork,
    hasInjected,
    provider,
    walletClient,
    connecting,
    error,
    connectInjected,
    connectBurner,
    disconnect,
    switchNetwork,
    clearError: clearError,
  }
}
