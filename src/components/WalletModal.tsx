import { useEffect, useState, type FormEvent } from 'react'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'

export function WalletModal({
  config,
  wallet,
  onClose,
}: {
  config: AppConfig
  wallet: WalletApi
  onClose: () => void
}) {
  const [privateKey, setPrivateKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const submitBurner = async (event: FormEvent) => {
    event.preventDefault()
    setLocalError(null)
    if (!privateKey.trim()) {
      setLocalError('Paste a 32-byte hex private key first.')
      return
    }
    const ok = await wallet.connectBurner(privateKey)
    if (ok) {
      setPrivateKey('')
      setShowKey(false)
      onClose()
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
        <header className="modal-head">
          <div>
            <div className="eyebrow">Connect</div>
            <h2 id="wallet-modal-title">Choose how to sign</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <p className="modal-lede">
          CipherBounty never sees your keys. A wallet is only needed to sign transactions and EIP-712
          decryption permits for the chain you are on.
        </p>

        {wallet.error && (
          <div className="alert alert-error" role="alert">
            <strong>{wallet.error.title}</strong>
            {wallet.error.detail && <span className="alert-detail mono">{wallet.error.detail}</span>}
          </div>
        )}

        <section className="connect-option">
          <div className="option-head">
            <span className="option-badge">01</span>
            <h3>Browser wallet</h3>
            {wallet.kind === 'injected' && <span className="pill pill-open">Connected</span>}
          </div>
          <p>
            MetaMask, Rabby or any injected EIP-1193 wallet. If it is on another network we will offer to
            switch it to {config.chainName} (chain {config.chainId}).
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!wallet.hasInjected || wallet.connecting}
            onClick={async () => {
              setLocalError(null)
              const ok = await wallet.connectInjected()
              if (ok) onClose()
            }}
          >
            {wallet.connecting
              ? 'Waiting for wallet…'
              : wallet.hasInjected
                ? 'Connect browser wallet'
                : 'No browser wallet detected'}
          </button>
          {!wallet.hasInjected && (
            <p className="hint">
              No <code>window.ethereum</code> found here. Use the burner key option below for the local
              rehearsal or testnet demos without an extension.
            </p>
          )}
        </section>

        <div className="or-divider" aria-hidden="true">
          <span>or</span>
        </div>

        <section className="connect-option">
          <div className="option-head">
            <span className="option-badge">02</span>
            <h3>Burner private key</h3>
            <span className="pill pill-pending">Testnet / local only</span>
          </div>
          <div className="alert alert-warn">
            <strong>Never paste a mainnet key or a key holding real assets.</strong>
            <span>
              Burner mode is for testnets and local rehearsals. The key lives only in this tab&apos;s memory
              (gone on refresh), is never written to storage, and signs locally before sending through the
              configured RPC <code className="mono">{config.rpcUrl}</code>.
            </span>
          </div>
          <form onSubmit={submitBurner} className="burner-form">
            <label className="field-label" htmlFor="burner-key">
              Private key
            </label>
            <div className="key-row">
              <input
                id="burner-key"
                className="input mono"
                type={showKey ? 'text' : 'password'}
                value={privateKey}
                onChange={(event) => setPrivateKey(event.target.value)}
                placeholder="0x… 64 hex characters"
                autoComplete="off"
                spellCheck={false}
                disabled={wallet.connecting}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowKey((v) => !v)}>
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
            {localError && <p className="field-error">{localError}</p>}
            <button type="submit" className="btn btn-outline" disabled={wallet.connecting}>
              {wallet.connecting ? 'Unlocking…' : 'Use burner key'}
            </button>
          </form>
          <p className="hint">
            Local rehearsal uses the Hardhat development accounts printed by <code>npx hardhat node</code>{' '}
            (public test keys — never funded on mainnet).
          </p>
        </section>
      </div>
    </div>
  )
}
