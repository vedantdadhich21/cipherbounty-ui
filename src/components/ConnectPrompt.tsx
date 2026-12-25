import type { ReactNode } from 'react'

export function ConnectPrompt({
  title = 'Connect a wallet to continue',
  children,
  onConnect,
  hasInjected,
}: {
  title?: string
  children?: ReactNode
  onConnect: () => void
  hasInjected: boolean
}) {
  return (
    <div className="card connect-prompt">
      <div className="connect-prompt-icon" aria-hidden="true">
        ⚿
      </div>
      <div className="connect-prompt-body">
        <h2>{title}</h2>
        <p>
          {children ?? (
            <>
              This tab signs transactions, so it needs a wallet. Use a browser wallet, or a testnet-only
              burner private key for the local rehearsal.
            </>
          )}
        </p>
        <div className="connect-prompt-actions">
          <button type="button" className="btn btn-primary" onClick={onConnect}>
            Connect wallet
          </button>
          <span className="hint">
            {hasInjected
              ? 'Injected wallet detected.'
              : 'No browser wallet detected here — burner key mode works without an extension.'}{' '}
            The Observer tab is read-only and needs no wallet.
          </span>
        </div>
      </div>
    </div>
  )
}
