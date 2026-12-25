import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import { shortAddress } from '../lib/amounts.ts'
import { networkShortLabel } from '../lib/format.ts'

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id="cb-brand" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9d8cff" />
          <stop offset="0.55" stopColor="#6d5dfc" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="url(#cb-brand)" />
      <path
        d="M20 8.5l9.5 5.2v8.2c0 5.1-3.9 8.3-9.5 9.6-5.6-1.3-9.5-4.5-9.5-9.6v-8.2L20 8.5z"
        fill="rgba(9,10,20,0.28)"
        stroke="#fff"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="18.6" r="2.7" fill="#fff" />
      <rect x="18.9" y="19.8" width="2.2" height="5.4" rx="1.1" fill="#fff" />
    </svg>
  )
}

export function Header({
  config,
  wallet,
  onOpenWallet,
}: {
  config: AppConfig
  wallet: WalletApi
  onOpenWallet: () => void
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <BrandMark />
          <div className="brand-text">
            <div className="brand-name">
              Cipher<span>Bounty</span>
            </div>
            <div className="brand-sub">Confidential bug-bounty escrow · BNB Chain × Zama FHEVM</div>
          </div>
        </div>

        <div className="topbar-right">
          <span className={`network-badge ${config.isLocal ? 'is-local' : 'is-testnet'}`} title={`RPC ${config.rpcUrl}`}>
            <span className="dot" />
            {networkShortLabel(config)}
          </span>

          {wallet.address ? (
            <div className="wallet-chip" title={wallet.address}>
              <span className={`dot ${wallet.chainOk ? 'dot-ok' : 'dot-bad'}`} />
              <span className="mono wallet-addr">{shortAddress(wallet.address)}</span>
              <span className={`pill ${wallet.kind === 'burner' ? 'pill-pending' : 'pill-violet'}`}>
                {wallet.kind === 'burner' ? 'Burner' : 'Injected'}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={wallet.disconnect}>
                Disconnect
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenWallet}>
              Connect wallet
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
