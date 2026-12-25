import type { AppConfig } from '../lib/config.ts'
import { explorerTxUrl } from '../lib/config.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import type { Hex } from 'viem'
import { formatClockTime } from '../lib/format.ts'
import { shortHex } from '../lib/amounts.ts'
import { EmptyState } from './ui.tsx'

function Hashes({ config, hashes }: { config: AppConfig; hashes: Hex[] }) {
  return (
    <span className="activity-hashes">
      {hashes.map((hash) => {
        const url = explorerTxUrl(config, hash)
        return url ? (
          <a key={hash} className="mono" href={url} target="_blank" rel="noreferrer" title={hash}>
            {shortHex(hash, 10, 6)} ↗
          </a>
        ) : (
          <span key={hash} className="mono" title={hash}>
            {shortHex(hash, 10, 6)}
          </span>
        )
      })}
    </span>
  )
}

export function ActivityPanel({ config, api }: { config: AppConfig; api: BountyApi }) {
  return (
    <section className="card activity-card">
      <div className="section-head">
        <div>
          <div className="eyebrow">Session log</div>
          <h2>Activity</h2>
        </div>
        <span className="muted small">Last {api.activity.length || 0} action{api.activity.length === 1 ? '' : 's'} in this tab</span>
      </div>
      {api.activity.length === 0 ? (
        <EmptyState title="Nothing yet">
          Connect a wallet and run a step — transactions, decryptions and errors will be listed here with
          their hashes.
        </EmptyState>
      ) : (
        <ul className="activity-list">
          {api.activity.map((entry) => (
            <li key={entry.id} className={`activity-item activity-${entry.status}`}>
              <span className="activity-dot" aria-hidden="true" />
              <span className="activity-time mono">{formatClockTime(entry.time)}</span>
              <span className="activity-main">
                <span className="activity-label">{entry.label}</span>
                {entry.message && <span className="activity-message">{entry.message}</span>}
              </span>
              {entry.hashes && entry.hashes.length > 0 && <Hashes config={config} hashes={entry.hashes} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
