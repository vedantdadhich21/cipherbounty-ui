import { useState } from 'react'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import type { ProgramRecord, ReportRecord } from '../lib/types.ts'
import { SEVERITY_LABELS, shortAddress, type Severity } from '../lib/amounts.ts'
import { formatUnixSeconds, sameAddress } from '../lib/format.ts'
import { triageReport } from '../lib/flows.ts'
import { ConnectPrompt } from './ConnectPrompt.tsx'
import {
  AddressText,
  EmptyState,
  HandleChip,
  LoadingCard,
  ReadErrorCard,
} from './ui.tsx'

export function TriagerTab({
  config,
  wallet,
  api,
  onOpenWallet,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
  onOpenWallet: () => void
}) {
  if (!wallet.address) {
    return (
      <ConnectPrompt onConnect={onOpenWallet} hasInjected={wallet.hasInjected}>
        The Triager tab is where the program&apos;s triager submits an encrypted severity verdict. The
        contract computes the payout under FHE and settles the report confidentially.
      </ConnectPrompt>
    )
  }
  if (!api.snapshot) {
    return api.readError ? (
      <ReadErrorCard title={api.readError.title} detail={api.readError.detail} />
    ) : (
      <LoadingCard />
    )
  }

  const { snapshot } = api
  const myPrograms = snapshot.programs.filter((p) => sameAddress(p.triager, wallet.address))
  const myProgramIds = new Set(myPrograms.map((p) => p.id.toString()))
  const pendingReports = snapshot.reports
    .filter((r) => r.status === 0 && myProgramIds.has(r.programId.toString()))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
  const settledInMyPrograms = snapshot.reports.filter(
    (r) => r.status === 1 && myProgramIds.has(r.programId.toString()),
  )
  const programById = new Map(myPrograms.map((p) => [p.id.toString(), p]))
  const disabled = api.busy !== null || !wallet.chainOk

  return (
    <div className="tab-stack">
      <div className="card triager-intro">
        <div className="section-head">
          <div>
            <div className="eyebrow">Triager · encrypted verdict</div>
            <h2>Grade pending reports without revealing the grade</h2>
          </div>
          <span className="pill pill-violet">euint8 severity</span>
        </div>
        <p className="card-lede">
          Your severity choice is encrypted in the browser as an <code>euint8</code> bound to CipherBounty
          and your address. The contract computes <code>reward = select(severity, rewardTable)</code> and{' '}
          <code>payout = min(reward, escrow)</code> entirely under FHE, then sends the payout confidentially
          to the researcher. The severity is never stored or emitted; even you cannot decrypt the reward
          table, the escrow, or the researcher&apos;s payout.
        </p>
      </div>

      {myPrograms.length === 0 ? (
        <div className="card">
          <EmptyState title="This wallet is not the triager for any program">
            An owner names the triager when creating a program, or rotates it later with{' '}
            <code>setTriager</code>. Connect the triager wallet, or ask the owner to appoint{' '}
            <span className="mono">{shortAddress(wallet.address)}</span>.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="section-title">
            <div>
              <div className="eyebrow">Queue</div>
              <h2>Pending reports</h2>
            </div>
            <span className="muted small">
              {pendingReports.length} pending · {settledInMyPrograms.length} settled in your program
              {myPrograms.length === 1 ? '' : 's'} ({myPrograms.length})
            </span>
          </div>

          {pendingReports.length === 0 ? (
            <div className="card">
              <EmptyState title="Nothing waiting for triage">
                New report commitments on your programs will appear here automatically (the page re-reads
                the chain every few seconds, or use Refresh in the Observer tab).
              </EmptyState>
            </div>
          ) : (
            pendingReports.map((report) => (
              <TriageCard
                key={report.id.toString()}
                config={config}
                wallet={wallet}
                api={api}
                report={report}
                program={programById.get(report.programId.toString())}
                disabled={disabled}
              />
            ))
          )}

          <div className="card quiet-card">
            <h4>Your programs</h4>
            <div className="mini-program-list">
              {myPrograms
                .slice()
                .sort((a, b) => (a.id > b.id ? -1 : 1))
                .map((program) => (
                  <div className="mini-program" key={program.id.toString()}>
                    <span className="mini-title">Program #{program.id.toString()}</span>
                    <span className="muted small">
                      {program.closed ? 'Closed' : program.paused ? 'Paused' : 'Open'} · {program.pendingCount}{' '}
                      pending · scope <span className="mono">{program.scopeHash.slice(0, 10)}…</span>
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function TriageCard({
  config,
  wallet,
  api,
  report,
  program,
  disabled,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
  report: ReportRecord
  program?: ProgramRecord
  disabled: boolean
}) {
  const [severity, setSeverity] = useState<Severity>(1)
  const busyLabel = `Triage report #${report.id.toString()}`
  const busy = api.busy === busyLabel

  const onTriage = async () => {
    await api.run(busyLabel, async (ctx) => {
      const hash = await triageReport(ctx, { reportId: report.id, severity })
      return {
        value: hash,
        hashes: [hash],
        message: `Report #${report.id} settled with encrypted severity ${SEVERITY_LABELS[severity]} — payout transferred confidentially to ${shortAddress(report.researcher)}.`,
      }
    })
  }

  return (
    <article className="card triage-card">
      <header className="report-head">
        <div className="report-title">
          <h3>Report #{report.id.toString()}</h3>
          <span className="pill pill-pending">Pending</span>
          <span className="muted small">
            Program #{report.programId.toString()}
            {program?.paused ? ' · paused (settlement still allowed)' : ''} · submitted{' '}
            {formatUnixSeconds(report.submittedAt)}
          </span>
        </div>
        <span className="muted small">triager · you</span>
      </header>

      <div className="report-grid">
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
          <span className="meta-label">Payout handle</span>
          <span className="meta-value mono muted">not assigned while Pending</span>
        </div>
      </div>

      <section className="severity-panel">
        <div className="severity-head">
          <span className="field-label">Severity verdict (encrypted before it leaves the browser)</span>
          <span className="hint">
            indices: Critical=0 · High=1 · Medium=2 · Low=3 (other values resolve to Low on-chain)
          </span>
        </div>
        <div className="severity-options" role="radiogroup" aria-label="Severity">
          {SEVERITY_LABELS.map((label, index) => {
            const value = index as Severity
            const selected = severity === value
            return (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`severity-option${selected ? ' is-selected' : ''}`}
                onClick={() => setSeverity(value)}
                disabled={disabled}
              >
                <span className="severity-index">{index}</span>
                <span className="severity-name">{label}</span>
              </button>
            )
          })}
        </div>
        <div className="triage-foot">
          <button type="button" className="btn btn-primary" onClick={() => void onTriage()} disabled={disabled}>
            {busy ? 'Encrypting & settling…' : `Encrypt ${SEVERITY_LABELS[severity]} severity & settle`}
          </button>
          <span className="hint">
            Encrypts <code>{`{ type: 'euint8', value: ${severity} }`}</code> with{' '}
            <code>contractAddress = CipherBounty</code>, then calls <code>triage(reportId, severity, proof)</code>.
            One transaction settles the report — there is no second step.
          </span>
        </div>
      </section>

      <footer className="program-foot">
        <span className="muted small">
          Triager wallet <span className="mono">{shortAddress(wallet.address)}</span> signs the verdict
          transaction. A second triage of this report would revert with <code>ReportNotPending</code>.
        </span>
      </footer>
    </article>
  )
}
