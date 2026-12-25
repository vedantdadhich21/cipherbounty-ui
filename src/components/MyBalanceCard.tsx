// Shows the connected wallet's encrypted cUSDC balance handle and lets the wallet decrypt it on demand.
import { useEffect, useState } from 'react'
import type { Hex } from 'viem'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import { readConfidentialBalanceHandle } from '../lib/flows.ts'
import { formatCusdc, isZeroHandle, shortAddress } from '../lib/amounts.ts'
import { HandleChip } from './ui.tsx'

export function MyBalanceCard({
  config,
  wallet,
  api,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
}) {
  const [handle, setHandle] = useState<Hex | null>(null)
  const [readFailed, setReadFailed] = useState(false)

  useEffect(() => {
    if (!wallet.address) {
      setHandle(null)
      return
    }
    let alive = true
    setReadFailed(false)
    readConfidentialBalanceHandle(api.publicClient, config, wallet.address)
      .then((next) => {
        if (alive) setHandle(next)
      })
      .catch(() => {
        if (alive) setReadFailed(true)
      })
    return () => {
      alive = false
    }
  }, [wallet.address, api.lastUpdated, api.publicClient, config])

  if (!wallet.address) return null
  const value = handle ? api.decrypted[handle.toLowerCase()] : undefined
  const disabled = api.busy !== null || !wallet.chainOk

  return (
    <div className="card balance-card">
      <div className="balance-head">
        <div>
          <div className="eyebrow">Your encrypted balance</div>
          <h3>Confidential cUSDC</h3>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => void api.decryptBalance()}
          disabled={disabled}
          title={
            !wallet.chainOk
              ? `Switch your wallet to chain ${config.chainId} first`
              : 'Decrypts confidentialBalanceOf(you) with contractAddress = cUSDCMock'
          }
        >
          {api.busy === 'Decrypting cUSDC balance…' ? 'Decrypting…' : value === undefined ? 'Decrypt my balance' : 'Refresh balance'}
        </button>
      </div>
      <div className="balance-body">
        <div className="balance-value">
          {value !== undefined ? (
            <>
              {formatCusdc(value)} <span className="unit">cUSDC</span>
            </>
          ) : (
            <span className="encrypted-placeholder">•••••• <span className="unit">cUSDC (encrypted)</span></span>
          )}
        </div>
        <div className="balance-meta">
          {readFailed ? (
            <span className="muted small">Could not read confidentialBalanceOf from {shortAddress(config.cusdcAddress)}.</span>
          ) : handle ? (
            isZeroHandle(handle) ? (
              <span className="muted small">No balance handle yet — this wallet has never held cUSDC.</span>
            ) : (
              <>
                <span className="muted small">balance handle</span> <HandleChip value={handle} tone="teal" />
              </>
            )
          ) : (
            <span className="muted small">Reading balance handle…</span>
          )}
        </div>
      </div>
      <p className="card-hint">
        ERC-7984 encrypted balance. Only this wallet can decrypt it; on testnet the first decrypt asks for
        an EIP-712 permit signature from your wallet.
      </p>
    </div>
  )
}
