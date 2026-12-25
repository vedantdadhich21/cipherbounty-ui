import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import type { ReportDraft, ReportRecord } from '../lib/types.ts'
import { formatCusdc, shortAddress, shortHex } from '../lib/amounts.ts'
import { formatUnixSeconds, sameAddress } from '../lib/format.ts'
import { draftStorageKey, loadDrafts, saveDraft } from '../lib/drafts.ts'
import { revealReport, submitReport } from '../lib/flows.ts'
import { ConnectPrompt } from './ConnectPrompt.tsx'
import { MyBalanceCard } from './MyBalanceCard.tsx'
import {
  EmptyState,
  HandleChip,
  LoadingCard,
  ReadErrorCard,
  ReportStatusPill,
  AddressText,
} from './ui.tsx'

export function WhitehatTab({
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
  const [programId, setProgramId] = useState('')
  const [reportUri, setReportUri] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<ReportDraft[]>([])

  const storageKey = wallet.address ? draftStorageKey(config, wallet.address) : null

  useEffect(() => {
    setDrafts(storageKey ? loadDrafts(storageKey) : [])
  }, [storageKey])

  const eligible = useMemo(
    () => (api.snapshot?.programs ?? []).filter((p) => !p.closed && !p.paused),
    [api.snapshot],
  )

  // Keep the program selector pointing at an eligible program as the chain state changes.
  useEffect(() => {
    setProgramId((prev) =>
      prev && eligible.some((p) => p.id.toString() === prev) ? prev : eligible[0] ? eligible[0].id.toString() : '',
    )
  }, [eligible])

  if (!wallet.address) {
    return (
      <ConnectPrompt onConnect={onOpenWallet} hasInjected={wallet.hasInjected}>
        The Whitehat tab is the researcher&apos;s side: commit to a report without publishing it, watch its
        status, and decrypt your own payout.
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
  const programById = new Map(snapshot.programs.map((p) => [p.id.toString(), p]))
  const myReports = snapshot.reports
    .filter((r) => sameAddress(r.researcher, wallet.address))
    .sort((a, b) => (a.id > b.id ? -1 : 1))
  const draftByReport = new Map(drafts.map((d) => [d.reportId, d]))
  const disabled = api.busy !== null || !wallet.chainOk

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError(null)
    if (!programId) {
      setFormError('No open program is accepting reports right now.')
      return
    }
    if (!reportUri.trim()) {
      setFormError('Enter the report URI (or a short description of the finding) to hash.')
      return
    }
    const pid = BigInt(programId)
    const uri = reportUri
    const key = storageKey
    const submitted = await api.run('Submit report commitment', async (ctx) => {
      const out = await submitReport(ctx, { programId: pid, reportUri: uri })
      if (key) setDrafts(saveDraft(key, out.draft))
      return {
        value: out,
        hashes: [out.hash],
        message: `Report #${out.reportId} committed as Pending. Only the commitment went on-chain; the URI and salt stayed in this browser.`,
      }
    })
    if (submitted) setReportUri('')
  }

  return (
    <div className="tab-stack">
      <MyBalanceCard config={config} wallet={wallet} api={api} />

      <form className="card form-card" onSubmit={onSubmit}>
        <div className="section-head">
          <div>
            <div className="eyebrow">Whitehat · submit</div>
            <h2>Commit a report without publishing it</h2>
          </div>
          <span className="pill pill-violet">commitment only</span>
        </div>
        <p className="card-lede">
          Paste an IPFS URI or any text that identifies your write-up. The browser computes{' '}
          <code>reportHash = keccak256(utf8(uri))</code>, draws a random 32-byte <code>salt</code>, and
          submits <code>commitment = keccak256(abi.encode(reportHash, salt))</code> to CipherBounty. The
          report itself never leaves this browser; the salt lets you reveal the hash later if you want to
          prove the report was not swapped.
        </p>

        <div className="form-grid">
          <label className="field">
            <span className="field-label">Program</span>
            <select
              className="input"
              value={programId}
              onChange={(event) => setProgramId(event.target.value)}
              disabled={disabled || eligible.length === 0}
            >
              {eligible.length === 0 && <option value="">No open program is accepting reports</option>}
              {eligible.map((program) => (
                <option key={program.id.toString()} value={program.id.toString()}>
                  Program #{program.id.toString()} · scope {shortHex(program.scopeHash, 8, 6)} · triager{' '}
                  {shortAddress(program.triager)}
                </option>
              ))}
            </select>
            <span className="field-hint">
              Paused and closed programs are hidden until they reopen.
            </span>
          </label>

          <label className="field field-wide">
            <span className="field-label">Report content reference (stays off-chain)</span>
            <textarea
              className="input textarea"
              value={reportUri}
              onChange={(event) => setReportUri(event.target.value)}
              placeholder="ipfs://… or a short description of the vulnerability"
              rows={3}
              spellCheck={false}
              disabled={disabled || eligible.length === 0}
            />
            <span className="field-hint">
              Hashed as UTF-8 bytes. Keep the exact text — the same URI and salt are needed for the optional{' '}
              <code>revealReport</code> step.
            </span>
          </label>
        </div>

        {eligible.length === 0 && (
          <div className="alert alert-warn">
            <strong>No program is accepting submissions.</strong>
            <span>Every program is paused or closed, or none exists yet. An owner can create or unpause one.</span>
          </div>
        )}
        {formError && (
          <div className="alert alert-error" role="alert">
            <strong>{formError}</strong>
          </div>
        )}

        <div className="form-foot">
          <button type="submit" className="btn btn-primary" disabled={disabled || eligible.length === 0}>
            {api.busy === 'Submit report commitment' ? 'Computing & submitting…' : 'Submit report commitment'}
          </button>
          <span className="hint">
            Calls <code>submitReport(programId, commitment)</code>. Your wallet signs one transaction.
          </span>
        </div>
      </form>

      <div className="section-title">
        <div>
          <div className="eyebrow">Whitehat · your reports</div>
          <h2>Your reports</h2>
        </div>
        <span className="muted small">
          {myReports.length} report{myReports.length === 1 ? '' : 's'} submitted by{' '}
          <span className="mono">{shortAddress(wallet.address)}</span>
        </span>
      </div>

      {myReports.length === 0 ? (
        <div className="card">
          <EmptyState title="Nothing submitted from this wallet yet">
            Reports are tied to the researcher address that called <code>submitReport</code>. Use the form
            above to commit one.
          </EmptyState>
        </div>
      ) : (
        myReports.map((report) => {
          const program = programById.get(report.programId.toString())
          const draft = draftByReport.get(report.id.toString())
          return (
            <ReportCard
              key={report.id.toString()}
              config={config}
              wallet={wallet}
              api={api}
              report={report}
              programTriager={program?.triager}
              draft={draft}
              disabled={disabled}
            />
          )
        })
      )}
    </div>
  )
}

function ReportCard({
  config,
  wallet,
  api,
  report,
  programTriager,
  draft,
  disabled,
}: {
  config: AppConfig
  wallet: WalletApi
  api: BountyApi
  report: ReportRecord
  programTriager?: string
  draft?: ReportDraft
  disabled: boolean
}) {
  const settled = report.status === 1
  const payoutValue = settled ? api.decrypted[report.payout.toLowerCase()] : undefined
  const revealed = !/^0x0+$/.test(report.revealedReportHash)

  const onDecryptPayout = async () => {
    await api.decrypt([{ encryptedValue: report.payout, contractAddress: config.bountyAddress }])
  }

  const onReveal = async () => {
    if (!draft) return
    await api.run(`Reveal report #${report.id}`, async (ctx) => {
      const hash = await revealReport(ctx, {
        reportId: report.id,
        reportHash: draft.reportHash,
        salt: draft.salt,
      })
      return {
        value: hash,
        hashes: [hash],
        message: `Report #${report.id} preimage revealed — reportHash is now public, the report is still off-chain.`,
      }
    })
  }

  return (
    <article className={`card report-card${settled ? ' is-settled' : ''}`}>
      <header className="report-head">
        <div className="report-title">
          <h3>Report #{report.id.toString()}</h3>
          <ReportStatusPill status={report.status} />
          <span className="muted small">
            Program #{report.programId.toString()} · submitted {formatUnixSeconds(report.submittedAt)}
          </span>
        </div>
        {settled && <span className="muted small">settled {formatUnixSeconds(report.settledAt)}</span>}
      </header>

      <div className="report-grid">
        <div>
          <span className="meta-label">Commitment</span>
          <HandleChip value={report.commitment} tone="neutral" />
        </div>
        <div>
          <span className="meta-label">Program triager</span>
          <span className="meta-value mono" title={programTriager}>
            {programTriager ? shortAddress(programTriager) : '—'}
          </span>
        </div>
        <div>
          <span className="meta-label">Researcher</span>
          <span className="meta-value">
            <AddressText config={config} address={report.researcher} label="you ·" />
          </span>
        </div>
      </div>

      {settled ? (
        <section className="payout-panel">
          <div className="payout-left">
            <div className="eyebrow">Settled payout · contractAddress = CipherBounty</div>
            <div className="payout-handle-row">
              <span className="meta-label">payout handle</span>
              <HandleChip value={report.payout} tone="teal" />
            </div>
            {payoutValue !== undefined ? (
              <div className="payout-value">
                {formatCusdc(payoutValue)} <span className="unit">cUSDC</span>
                <span className="payout-caption">decrypted by you — nobody else on the outside can read this handle</span>
              </div>
            ) : (
              <p className="section-sub">
                This report is Settled. The payout is a ciphertext handle; decrypt it to see how much the
                policy paid you. On testnet your wallet signs an EIP-712 decryption permit (cached per
                account).
              </p>
            )}
          </div>
          <div className="payout-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void onDecryptPayout()}
              disabled={disabled}
              title={
                !wallet.chainOk
                  ? `Switch your wallet to chain ${config.chainId} first`
                  : 'Calls sdk.decryption.decryptValues([{ encryptedValue: payout, contractAddress: CipherBounty }])'
              }
            >
              {api.busy === 'Decrypting…' ? 'Decrypting…' : payoutValue !== undefined ? 'Decrypt again' : 'Decrypt my payout'}
            </button>
          </div>
        </section>
      ) : (
        <section className="payout-panel payout-pending">
          <div className="payout-left">
            <div className="eyebrow">Awaiting triage</div>
            <p className="section-sub">
              The report is Pending, so no payout handle exists yet (on-chain <code>payout = 0x0</code>).
              {programTriager ? (
                <>
                  {' '}
                  Triager <span className="mono">{shortAddress(programTriager)}</span> can submit an encrypted
                  severity to settle it.
                </>
              ) : null}
            </p>
          </div>
        </section>
      )}

      <section className="reveal-panel">
        <div className="reveal-info">
          <span className="meta-label">Optional reveal</span>
          {revealed ? (
            <span className="reveal-state reveal-done">
              Revealed on-chain: reportHash <span className="mono">{shortHex(report.revealedReportHash, 14, 8)}</span>
            </span>
          ) : draft ? (
            <span className="reveal-state">
              Preimage saved locally for this report (<span className="mono">{shortHex(draft.reportHash, 10, 6)}</span>{' '}
              + salt). Revealing publishes only <code>reportHash</code>, never the report text.
            </span>
          ) : (
            <span className="reveal-state muted">
              No preimage stored in this browser for this report. Revealing is optional and is never needed
              to get paid.
            </span>
          )}
        </div>
        {!revealed && draft && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void onReveal()} disabled={disabled}>
            {api.busy === `Reveal report #${report.id}` ? 'Revealing…' : 'Reveal preimage'}
          </button>
        )}
      </section>
    </article>
  )
}
