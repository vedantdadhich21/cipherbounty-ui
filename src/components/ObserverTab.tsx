import { useState } from 'react'
import type { Address, Hex } from 'viem'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import type { ProgramRecord, ReportRecord } from '../lib/types.ts'
import { shortAddress } from '../lib/amounts.ts'
import { formatClockTime, formatUnixSeconds, prettyJson, sameAddress } from '../lib/format.ts'
import { describeError } from '../lib/errors.ts'
import {
  AddressText,
  EmptyState,
  HandleChip,
  LoadingCard,
  ProgramStatusPills,
  ReadErrorCard,
  ReportStatusPill,
} from './ui.tsx'

const EXPLAINERS = [
  {
    title: 'Public metadata',
    body: (
      <>
        Program scope hash, owner and triager addresses, timestamps, report counters, report commitments,
        and whether each report is <strong>Pending</strong> or <strong>Settled</strong>. That is everything
        a block explorer shows besides ciphertext handles.
      </>
    ),
  },
  {
    title: 'Ciphertext handles only',
    body: (
      <>
        Reward tables, escrow balances, token balances and settled payouts are stored and emitted as{' '}
        <code>bytes32</code> handles (<code>euint64</code>). Events like <code>ProgramCreated</code>,{' '}
        <code>ProgramFunded</code> and <code>ReportSettled</code> carry handles — never amounts, never a
        severity.
      </>
    ),
  },
  {
    title: 'Who can decrypt what',
    body: (
      <ul className="explain-list">
        <li>
          <strong>Reward table</strong> — the program owner only
        </li>
        <li>
          <strong>Settled payout</strong> — that report&apos;s researcher only
        </li>
        <li>
          <strong>Escrow</strong> — the contract only; nobody else, not even the owner while the program is
          open
        </li>
        <li>
          <strong>cUSDC balance</strong> — the wallet that holds it
        </li>
      </ul>
    ),
  },
  {
    title: 'Try it: ACL probe',
    body: (
      <>
        Connect any wallet and press <em>Probe decrypt</em> on a handle below. The request runs the real{' '}
        <code>sdk.decryption.decryptValues</code> flow; unless the connected wallet is on that handle&apos;s
        allow-list, the on-chain ACL rejects it and this panel simply shows <strong>Denied</strong>.
      </>
    ),
  },
]

export function ObserverTab({
  config,
  wallet,
  api,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
}) {
  const [rawOpen, setRawOpen] = useState(false)

  return (
    <div className="tab-stack">
      <section className="card explainer-card">
        <div className="section-head">
          <div>
            <div className="eyebrow">Observer · read-only</div>
            <h2>What the chain sees</h2>
          </div>
          <span className="pill pill-muted">no plaintext amounts</span>
        </div>
        <p className="card-lede">
          This panel is the block-explorer view of CipherBounty. Everything below comes from public{' '}
          <code>getProgram</code> / <code>getReport</code> reads; clear values that a connected wallet may
          have decrypted elsewhere are deliberately never displayed here.
        </p>
        <div className="explain-grid">
          {EXPLAINERS.map((item) => (
            <div className="explain-item" key={item.title}>
              <h4>{item.title}</h4>
              <div className="explain-body">{item.body}</div>
            </div>
          ))}
        </div>
      </section>

      {!api.snapshot ? (
        api.readError ? (
          <ReadErrorCard title={api.readError.title} detail={api.readError.detail} />
        ) : (
          <LoadingCard />
        )
      ) : (
        <>
          <div className="observer-bar card">
            <div className="observer-stats">
              <div>
                <span className="meta-label">Programs</span>
                <span className="stat-value">{api.snapshot.programCount}</span>
              </div>
              <div>
                <span className="meta-label">Reports</span>
                <span className="stat-value">{api.snapshot.reportCount}</span>
              </div>
              <div>
                <span className="meta-label">Last read</span>
                <span className="stat-value stat-small">
                  {api.lastUpdated ? formatClockTime(api.lastUpdated) : '—'}
                </span>
              </div>
              <div>
                <span className="meta-label">Probing as</span>
                <span className="stat-value stat-small mono" title={wallet.address ?? undefined}>
                  {wallet.address ? shortAddress(wallet.address) : 'no wallet (read-only)'}
                </span>
              </div>
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void api.refresh()}>
              Refresh reads
            </button>
          </div>

          {api.snapshot.programCount === 0 ? (
            <div className="card">
              <EmptyState title="No programs on-chain yet">
                Switch to the <strong>Owner</strong> tab to create one with an encrypted reward table and
                fund its escrow. It will show up here as handles and counters only.
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="section-title">
                <div>
                  <div className="eyebrow">Programs</div>
                  <h2>On-chain state ({api.snapshot.programCount})</h2>
                </div>
                <span className="muted small">handles are shown truncated — click to copy the full bytes32</span>
              </div>
              {[...api.snapshot.programs]
                .sort((a, b) => (a.id > b.id ? -1 : 1))
                .map((program) => (
                  <ObserverProgram key={program.id.toString()} config={config} wallet={wallet} api={api} program={program} />
                ))}

              <div className="section-title">
                <div>
                  <div className="eyebrow">Reports</div>
                  <h2>Report states ({api.snapshot.reportCount})</h2>
                </div>
                <span className="muted small">Pending reports have no payout handle yet</span>
              </div>
              {api.snapshot.reportCount === 0 ? (
                <div className="card">
                  <EmptyState title="No reports yet">
                    A researcher can commit to a report from the <strong>Whitehat</strong> tab. Only the
                    commitment appears here.
                  </EmptyState>
                </div>
              ) : (
                [...api.snapshot.reports]
                  .sort((a, b) => (a.id > b.id ? -1 : 1))
                  .map((report) => (
                    <ObserverReport key={report.id.toString()} config={config} wallet={wallet} api={api} report={report} />
                  ))
              )}

              <div className="card raw-card">
                <button type="button" className="raw-toggle" onClick={() => setRawOpen((v) => !v)} aria-expanded={rawOpen}>
                  <span>
                    <span className="eyebrow">For judges</span>
                    <strong>Raw getProgram / getReport output (JSON)</strong>
                  </span>
                  <span className="raw-caret">{rawOpen ? '−' : '+'}</span>
                </button>
                {rawOpen && (
                  <pre className="raw-json mono">{prettyJson({ programCount: api.snapshot.programCount, reportCount: api.snapshot.reportCount, programs: api.snapshot.programs, reports: api.snapshot.reports })}</pre>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function ObserverProgram({
  config,
  wallet,
  api,
  program,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
  program: ProgramRecord
}) {
  const rewardHandles = [
    { label: 'Reward · Critical', handle: program.rewardCritical },
    { label: 'Reward · High', handle: program.rewardHigh },
    { label: 'Reward · Medium', handle: program.rewardMedium },
    { label: 'Reward · Low', handle: program.rewardLow },
  ]
  const viewerNote = sameAddress(program.owner, wallet.address)
    ? 'Connected wallet is this program’s owner — the reward handles are owner-decryptable (not shown here).'
    : null

  return (
    <article className={`card observer-card${program.closed ? ' is-closed' : ''}`}>
      <header className="program-head">
        <div className="program-title">
          <h3>Program #{program.id.toString()}</h3>
          <ProgramStatusPills closed={program.closed} paused={program.paused} />
        </div>
        <span className="muted small">created {formatUnixSeconds(program.createdAt)}</span>
      </header>

      <div className="program-meta observer-meta">
        <div>
          <span className="meta-label">Scope hash</span>
          <span className="meta-value">
            <HandleChip value={program.scopeHash} tone="neutral" />
          </span>
        </div>
        <div>
          <span className="meta-label">Owner</span>
          <span className="meta-value">
            <AddressText config={config} address={program.owner} />
          </span>
        </div>
        <div>
          <span className="meta-label">Triager</span>
          <span className="meta-value">
            <AddressText config={config} address={program.triager} />
          </span>
        </div>
        <div>
          <span className="meta-label">Counters</span>
          <span className="meta-value">
            {program.reportCount} report{program.reportCount === 1 ? '' : 's'} · {program.pendingCount} pending
          </span>
        </div>
      </div>

      <div className="observer-handles">
        <div className="observer-handle observer-handle-escrow">
          <span className="meta-label">Escrow · euint64 (contract-only)</span>
          <HandleChip value={program.escrow} tone="amber" />
          {program.closed ? (
            <span className="hint">Closed: remaining escrow was refunded confidentially via a ciphertext transfer.</span>
          ) : (
            <AclProbe
              key={`${wallet.address ?? 'none'}:${program.id.toString()}:escrow`}
              wallet={wallet}
              api={api}
              handle={program.escrow}
              contractAddress={config.bountyAddress}
            />
          )}
        </div>
        {rewardHandles.map((item) => (
          <div className="observer-handle" key={item.label}>
            <span className="meta-label">{item.label} · euint64 (owner only)</span>
            <HandleChip value={item.handle} tone="violet" />
          </div>
        ))}
      </div>
      {viewerNote && <p className="hint observer-viewer-note">{viewerNote}</p>}
    </article>
  )
}

function ObserverReport({
  config,
  wallet,
  api,
  report,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
  report: ReportRecord
}) {
  const revealed = !/^0x0+$/.test(report.revealedReportHash)
  const viewerNote = sameAddress(report.researcher, wallet.address)
    ? 'Connected wallet is this report’s researcher — the payout handle is decryptable by you (not shown here).'
    : null

  return (
    <article className={`card observer-card observer-report${report.status === 1 ? ' is-settled' : ''}`}>
      <header className="program-head">
        <div className="program-title">
          <h3>Report #{report.id.toString()}</h3>
          <ReportStatusPill status={report.status} />
          <span className="muted small">Program #{report.programId.toString()}</span>
        </div>
        <span className="muted small">
          submitted {formatUnixSeconds(report.submittedAt)}
          {report.status === 1 ? ` · settled ${formatUnixSeconds(report.settledAt)}` : ''}
        </span>
      </header>

      <div className="observer-report-grid">
        <div>
          <span className="meta-label">Researcher</span>
          <span className="meta-value">
            <AddressText config={config} address={report.researcher} />
          </span>
        </div>
        <div>
          <span className="meta-label">Commitment</span>
          <HandleChip value={report.commitment} tone="neutral" />
        </div>
        <div>
          <span className="meta-label">Revealed reportHash</span>
          {revealed ? (
            <HandleChip value={report.revealedReportHash} tone="neutral" />
          ) : (
            <span className="meta-value muted">not revealed (optional)</span>
          )}
        </div>
        <div className="observer-payout">
          <span className="meta-label">Payout · euint64</span>
          {report.status === 1 ? (
            <>
              <HandleChip value={report.payout} tone="teal" />
              <AclProbe
                key={`${wallet.address ?? 'none'}:${report.id.toString()}:payout`}
                wallet={wallet}
                api={api}
                handle={report.payout}
                contractAddress={config.bountyAddress}
              />
            </>
          ) : (
            <span className="meta-value muted">— not assigned while Pending</span>
          )}
        </div>
      </div>
      {viewerNote && <p className="hint observer-viewer-note">{viewerNote}</p>}
    </article>
  )
}

function AclProbe({
  wallet,
  api,
  handle,
  contractAddress,
}: {
  wallet: WalletApi
  api: BountyApi
  handle: Hex
  contractAddress: Address
}) {
  const [state, setState] = useState<{ status: 'idle' | 'pending' | 'denied' | 'allowed' | 'error'; message?: string }>({
    status: 'idle',
  })

  const run = async () => {
    setState({ status: 'pending' })
    try {
      const result = await api.probe({ encryptedValue: handle, contractAddress })
      setState({ status: result.allowed ? 'allowed' : 'denied' })
    } catch (error) {
      setState({ status: 'error', message: describeError(error).title })
    }
  }

  const canProbe = !!wallet.address && wallet.chainOk && state.status !== 'pending'
  const disabledReason = !wallet.address
    ? 'Connect a wallet to probe the ACL as that account'
    : !wallet.chainOk
      ? `Switch your wallet to chain ${api.config.chainId} to probe`
      : 'Runs sdk.decryption.decryptValues on this handle as the connected wallet'

  return (
    <div className="acl-probe">
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run()} disabled={!canProbe} title={disabledReason}>
        {state.status === 'pending' ? 'Probing ACL…' : 'Probe decrypt'}
      </button>
      {state.status === 'idle' && <span className="hint">{disabledReason}</span>}
      {state.status === 'denied' && (
        <span className="probe-result probe-denied">Denied by on-chain ACL ✓ this wallet is not on the handle’s allow-list</span>
      )}
      {state.status === 'allowed' && (
        <span className="probe-result probe-allowed">
          Allowed for this wallet — plaintext intentionally not shown in the Observer view
        </span>
      )}
      {state.status === 'error' && <span className="probe-result probe-error">Probe failed: {state.message}</span>}
    </div>
  )
}
