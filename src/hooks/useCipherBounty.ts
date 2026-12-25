// Owns the read client, chain snapshot polling, the lazily-built Zama SDK for the connected wallet,
// decrypted-value cache (in memory only), busy/error state and the activity log.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Address, Hex, PublicClient } from 'viem'
import type { ZamaSDK } from '@zama-fhe/sdk'
import { formatCusdc } from '../lib/amounts.ts'
import { buildZamaSdk, makePublicClient } from '../lib/chains.ts'
import type { AppConfig } from '../lib/config.ts'
import { describeError, type FriendlyError } from '../lib/errors.ts'
import {
  decryptHandles,
  decryptOwnBalance,
  probeDecrypt,
  readChainSnapshot,
  type FlowContext,
  type ProbeResult,
} from '../lib/flows.ts'
import type { ChainSnapshot } from '../lib/types.ts'
import type { WalletApi } from './useWallet.ts'

export interface RunOutcome<T> {
  value: T
  hashes?: Hex[]
  message?: string
}

export interface DecryptRequest {
  encryptedValue: Hex
  contractAddress: Address
}

export interface ActivityEntry {
  id: number
  time: number
  label: string
  status: 'ok' | 'error' | 'info'
  hashes?: Hex[]
  message?: string
}

export interface BountyApi {
  config: AppConfig
  publicClient: PublicClient
  snapshot: ChainSnapshot | null
  loading: boolean
  readError: FriendlyError | null
  lastUpdated: number | null
  refresh: () => Promise<void>
  busy: string | null
  actionError: FriendlyError | null
  actionNote: string | null
  clearFeedback: () => void
  activity: ActivityEntry[]
  /** Decrypted clear values from the connected wallet, keyed by lower-case handle. Cleared on account change. */
  decrypted: Record<string, bigint>
  /** Resolves (building if needed) the SDK + clients bundle for the connected wallet. */
  getFlowContext: () => Promise<FlowContext>
  /** Run a transaction flow: busy tracking, activity entry, error capture, data refresh. */
  run: <T>(label: string, fn: (ctx: FlowContext) => Promise<RunOutcome<T>>) => Promise<T | undefined>
  /** Decrypt handles through the SDK and remember their clear values for this wallet. */
  decrypt: (requests: DecryptRequest[]) => Promise<Record<string, bigint> | undefined>
  /** Read + decrypt the connected wallet's own cUSDC balance. */
  decryptBalance: () => Promise<{ handle: Hex; value: bigint } | undefined>
  /** Attempt a decryption without remembering or revealing the value — returns only whether the ACL allowed it. */
  probe: (input: DecryptRequest) => Promise<ProbeResult>
  clearDecrypted: () => void
}

const POLL_INTERVAL_MS = 8_000

export function useCipherBounty(config: AppConfig, wallet: WalletApi): BountyApi {
  const publicClient = useMemo(() => makePublicClient(config), [config])

  const [snapshot, setSnapshot] = useState<ChainSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [readError, setReadError] = useState<FriendlyError | null>(null)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)

  const [busy, setBusy] = useState<string | null>(null)
  const busyRef = useRef(false)
  const [actionError, setActionError] = useState<FriendlyError | null>(null)
  const [actionNote, setActionNote] = useState<string | null>(null)
  const [decrypted, setDecrypted] = useState<Record<string, bigint>>({})
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  const activityIdRef = useRef(1)

  const sdkRef = useRef<{ key: string; sdk: ZamaSDK } | null>(null)
  const sdkPromiseRef = useRef<{ key: string; promise: Promise<ZamaSDK> } | null>(null)
  const mountedRef = useRef(true)

  // ---------------------------------------------------------------------------------------------
  // Read side: snapshot + polling
  // ---------------------------------------------------------------------------------------------
  const refresh = useCallback(async () => {
    try {
      const next = await readChainSnapshot(publicClient, config)
      setSnapshot(next)
      setReadError(null)
      setLastUpdated(Date.now())
    } catch (error) {
      setReadError(describeError(error))
    } finally {
      setLoading(false)
    }
  }, [publicClient, config])

  useEffect(() => {
    setLoading(true)
    setSnapshot(null)
    setReadError(null)
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, POLL_INTERVAL_MS)
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  // ---------------------------------------------------------------------------------------------
  // SDK lifecycle: created lazily on the first sign/encrypt/decrypt, one per (wallet, chain, config)
  // ---------------------------------------------------------------------------------------------
  const getFlowContext = useCallback(async (): Promise<FlowContext> => {
    if (!wallet.address || !wallet.walletClient || !wallet.kind) {
      throw new Error('Connect a wallet first (Connect wallet in the top-right).')
    }
    if (!wallet.chainOk) {
      throw new Error(`Wrong network: switch your wallet to ${config.chainName} (chain ${config.chainId}).`)
    }
    const { address, walletClient, kind, provider } = wallet
    const key = `${kind}:${address}:${config.chainId}:${config.rpcUrl}:${config.bountyAddress}`
    let sdk: ZamaSDK
    if (sdkRef.current?.key === key) {
      sdk = sdkRef.current.sdk
    } else if (sdkPromiseRef.current?.key === key) {
      sdk = await sdkPromiseRef.current.promise
    } else {
      const promise = buildZamaSdk({
        config,
        publicClient,
        walletClient,
        ...(kind === 'injected' && provider ? { ethereum: provider } : {}),
      })
        .then((built) => {
          if (sdkRef.current && sdkRef.current.key !== key) sdkRef.current.sdk.terminate()
          sdkRef.current = { key, sdk: built }
          return built
        })
        .finally(() => {
          if (sdkPromiseRef.current?.key === key) sdkPromiseRef.current = null
        })
      sdkPromiseRef.current = { key, promise }
      sdk = await promise
    }
    return { config, publicClient, walletClient, sdk, account: address }
  }, [config, publicClient, wallet])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sdkPromiseRef.current = null
      if (sdkRef.current) {
        sdkRef.current.sdk.terminate()
        sdkRef.current = null
      }
    }
  }, [])

  // Drop decrypted clear values whenever the wallet account or deployment changes.
  useEffect(() => {
    setDecrypted({})
  }, [wallet.address, config.chainId, config.bountyAddress])

  // ---------------------------------------------------------------------------------------------
  // Feedback + activity helpers
  // ---------------------------------------------------------------------------------------------
  const pushActivity = useCallback((entry: Omit<ActivityEntry, 'id' | 'time'>) => {
    setActivity((prev) => [{ ...entry, id: activityIdRef.current++, time: Date.now() }, ...prev].slice(0, 12))
  }, [])

  const clearFeedback = useCallback(() => {
    setActionError(null)
    setActionNote(null)
  }, [])

  const clearDecrypted = useCallback(() => setDecrypted({}), [])

  const beginBusy = useCallback((label: string): boolean => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(label)
    setActionError(null)
    setActionNote(null)
    return true
  }, [])

  const endBusy = useCallback(() => {
    busyRef.current = false
    setBusy(null)
  }, [])

  // ---------------------------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------------------------
  const run = useCallback(
    async <T,>(label: string, fn: (ctx: FlowContext) => Promise<RunOutcome<T>>): Promise<T | undefined> => {
      if (!beginBusy(label)) return undefined
      try {
        const ctx = await getFlowContext()
        const outcome = await fn(ctx)
        pushActivity({ label, status: 'ok', hashes: outcome.hashes, message: outcome.message })
        if (mountedRef.current) setActionNote(outcome.message ?? `${label} confirmed.`)
        await refresh()
        return outcome.value
      } catch (error) {
        const friendly = describeError(error)
        if (mountedRef.current) setActionError(friendly)
        pushActivity({
          label,
          status: 'error',
          message: friendly.detail ? `${friendly.title} [${friendly.detail}]` : friendly.title,
        })
        return undefined
      } finally {
        endBusy()
      }
    },
    [beginBusy, endBusy, getFlowContext, pushActivity, refresh],
  )

  const decrypt = useCallback(
    async (requests: DecryptRequest[]): Promise<Record<string, bigint> | undefined> => {
      if (requests.length === 0) return {}
      if (!beginBusy('Decrypting…')) return undefined
      try {
        const ctx = await getFlowContext()
        const values = await decryptHandles(ctx, requests)
        if (mountedRef.current) {
          setDecrypted((prev) => ({ ...prev, ...values }))
        }
        return values
      } catch (error) {
        if (mountedRef.current) setActionError(describeError(error))
        return undefined
      } finally {
        endBusy()
      }
    },
    [beginBusy, endBusy, getFlowContext],
  )

  const decryptBalance = useCallback(async (): Promise<{ handle: Hex; value: bigint } | undefined> => {
    if (!beginBusy('Decrypting cUSDC balance…')) return undefined
    try {
      const ctx = await getFlowContext()
      const result = await decryptOwnBalance(ctx)
      if (mountedRef.current) {
        setDecrypted((prev) => ({ ...prev, [result.handle.toLowerCase()]: result.value }))
        setActionNote(`Your confidential cUSDC balance is ${formatCusdc(result.value)} cUSDC.`)
      }
      return result
    } catch (error) {
      if (mountedRef.current) setActionError(describeError(error))
      return undefined
    } finally {
      endBusy()
    }
  }, [beginBusy, endBusy, getFlowContext])

  const probe = useCallback(
    async (input: DecryptRequest): Promise<ProbeResult> => {
      const ctx = await getFlowContext()
      return probeDecrypt(ctx, input)
    },
    [getFlowContext],
  )

  return {
    config,
    publicClient,
    snapshot,
    loading,
    readError,
    lastUpdated,
    refresh,
    busy,
    actionError,
    actionNote,
    clearFeedback,
    activity,
    decrypted,
    getFlowContext,
    run,
    decrypt,
    decryptBalance,
    probe,
    clearDecrypted,
  }
}
