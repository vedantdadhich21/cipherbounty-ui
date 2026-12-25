// Small presentational building blocks shared by the role tabs.
import { useState, type ReactNode } from 'react'
import type { Hex } from 'viem'
import type { AppConfig } from '../lib/config.ts'
import { explorerAddressUrl, explorerTxUrl } from '../lib/config.ts'
import { isZeroHandle, shortAddress, shortHandle, shortHex } from '../lib/amounts.ts'
import type { FundStepPlan, FundStepUpdate } from '../lib/flows.ts'

// ---------------------------------------------------------------------------------------------
// HandleChip — the star of the show: a ciphertext handle you can copy, never a plaintext amount.
// ---------------------------------------------------------------------------------------------
export function HandleChip({
  value,
  label,
  tone = 'violet',
  full = false,
}: {
  value: Hex | string
  label?: string
  tone?: 'violet' | 'teal' | 'amber' | 'neutral'
  full?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const zero = isZeroHandle(value)
  const display = full ? value : zero ? '0x0…0 (uninitialized)' : shortHandle(value)
  const copy = async () => {
    if (zero) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      // Clipboard unavailable (e.g. insecure context) — the full value is in the tooltip.
    }
  }
  return (
    <button
      type="button"
      className={`handle-chip tone-${tone}${zero ? ' is-zero' : ''}`}
      onClick={copy}
      title={zero ? 'Uninitialized handle (no ciphertext assigned yet)' : `${value}\nClick to copy`}
      disabled={zero}
    >
      {label && <span className="handle-label">{label}</span>}
      <span className="handle-value">{display}</span>
      {!zero && <span className="handle-copy">{copied ? 'copied' : 'copy'}</span>}
    </button>
  )
}

// ---------------------------------------------------------------------------------------------
// Links / labels
// ---------------------------------------------------------------------------------------------
export function TxLink({ config, hash, label }: { config: AppConfig; hash: Hex; label?: string }) {
  const url = explorerTxUrl(config, hash)
  const text = label ?? shortHex(hash, 10, 6)
  if (!url) {
    return (
      <span className="mono tx-local" title={hash}>
        {text}
      </span>
    )
  }
  return (
    <a className="mono tx-link" href={url} target="_blank" rel="noreferrer" title={hash}>
      {text} ↗
    </a>
  )
}

export function AddressText({ config, address, label }: { config: AppConfig; address: string; label?: string }) {
  const url = explorerAddressUrl(config, address)
  const content = (
    <>
      {label && <span className="muted">{label} </span>}
      <span className="mono" title={address}>
        {shortAddress(address)}
      </span>
    </>
  )
  return url ? (
    <a className="addr-link" href={url} target="_blank" rel="noreferrer">
      {content}
    </a>
  ) : (
    <span className="addr-text">{content}</span>
  )
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="ext-link" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  )
}

export type PillTone = 'open' | 'pending' | 'closed' | 'muted' | 'violet'

export function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>
}

export function ProgramStatusPills({ closed, paused }: { closed: boolean; paused: boolean }) {
  return (
    <span className="pill-row">
      {closed ? (
        <StatusPill tone="closed">Closed</StatusPill>
      ) : paused ? (
        <StatusPill tone="pending">Paused</StatusPill>
      ) : (
        <StatusPill tone="open">Open</StatusPill>
      )}
      {closed && paused && <StatusPill tone="pending">Paused</StatusPill>}
    </span>
  )
}

export function ReportStatusPill({ status }: { status: 0 | 1 }) {
  return status === 1 ? <StatusPill tone="open">Settled</StatusPill> : <StatusPill tone="pending">Pending</StatusPill>
}

// ---------------------------------------------------------------------------------------------
// StepProgress — funding / faucet pipeline steps
// ---------------------------------------------------------------------------------------------
export interface StepRunState {
  plan: FundStepPlan[]
  updates: Partial<Record<string, FundStepUpdate>>
}

export function StepProgress({ config, run }: { config: AppConfig; run: StepRunState }) {
  return (
    <ol className="step-list">
      {run.plan.map((step, index) => {
        const update = run.updates[step.key]
        const status = update?.status ?? 'idle'
        return (
          <li key={step.key} className={`step-item step-${status}`}>
            <span className="step-icon" aria-hidden="true">
              {status === 'done' ? '✓' : status === 'active' ? <span className="spinner" /> : status === 'error' ? '✕' : index + 1}
            </span>
            <span className="step-body">
              <span className="step-label">{step.label}</span>
              {update?.hash && (
                <span className="step-hash">
                  tx <TxLink config={config} hash={update.hash} />
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-busy">
      <span className="spinner" /> {label}
    </span>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-mark" aria-hidden="true">
        ∅
      </div>
      <div>
        <div className="empty-title">{title}</div>
        {children && <div className="empty-text">{children}</div>}
      </div>
    </div>
  )
}

export function LoadingCard({ label = 'Reading CipherBounty from chain…' }: { label?: string }) {
  return (
    <div className="card loading-card" role="status">
      <span className="spinner" />
      <span>{label}</span>
    </div>
  )
}

export function ReadErrorCard({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="card read-error-card" role="alert">
      <div className="eyebrow">Chain read failed</div>
      <h3>{title}</h3>
      {detail && <p className="mono small">{detail}</p>}
      <p className="card-hint">
        Check that <code>VITE_CIPHERBOUNTY_ADDRESS</code> points at a deployed CipherBounty and that{' '}
        <code>VITE_RPC_URL</code> (or the local Hardhat node) is reachable, then refresh.
      </p>
    </div>
  )
}
