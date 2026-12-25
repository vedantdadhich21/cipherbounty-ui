import { useMemo, useState, type FormEvent } from 'react'
import { getAddress, isAddress, type Address } from 'viem'
import type { AppConfig } from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import type { BountyApi } from '../hooks/useCipherBounty.ts'
import type { ProgramRecord } from '../lib/types.ts'
import {
  AmountError,
  SEVERITY_LABELS,
  formatCusdc,
  parseCusdc,
  shortAddress,
  shortHex,
} from '../lib/amounts.ts'
import { formatUnixSeconds, sameAddress } from '../lib/format.ts'
import {
  closeProgram,
  createProgram,
  fundingPlan,
  fundProgram,
  setPaused,
  setTriager,
  type FundStepUpdate,
} from '../lib/flows.ts'
import { scopeHashOf } from '../lib/commitment.ts'
import { describeError } from '../lib/errors.ts'
import { ConnectPrompt } from './ConnectPrompt.tsx'
import { MyBalanceCard } from './MyBalanceCard.tsx'
import {
  AddressText,
  EmptyState,
  HandleChip,
  LoadingCard,
  ProgramStatusPills,
  ReadErrorCard,
  StepProgress,
  type StepRunState,
} from './ui.tsx'

const TIER_KEYS = ['critical', 'high', 'medium', 'low'] as const
type TierKey = (typeof TIER_KEYS)[number]

function errorMessage(error: unknown): string {
  return error instanceof AmountError ? error.message : error instanceof Error ? error.message : String(error)
}

export function OwnerTab({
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
  const [scope, setScope] = useState('acme-protocol/scope-v1')
  const [triager, setTriager] = useState('')
  const [rewards, setRewards] = useState<Record<TierKey, string>>({
    critical: '5000',
    high: '2000',
    medium: '500',
    low: '100',
  })
  const [formError, setFormError] = useState<string | null>(null)

  const scopeHashPreview = useMemo(() => {
    try {
      return scopeHashOf(scope)
    } catch {
      return null
    }
  }, [scope])

  if (!wallet.address) {
    return (
      <ConnectPrompt onConnect={onOpenWallet} hasInjected={wallet.hasInjected}>
        The Owner tab creates programs with encrypted reward tables, funds escrow through cUSDCMock, and
        administers programs (triager, pause, close). Connect the program owner wallet to begin.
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
  const ownedPrograms = snapshot.programs.filter((p) => sameAddress(p.owner, wallet.address)).sort((a, b) => (a.id > b.id ? -1 : 1))
  const disabled = api.busy !== null || !wallet.chainOk

  const onCreate = async (event: FormEvent) => {
    event.preventDefault()
    setFormError(null)
    if (!wallet.address) return
    let triagerAddress: Address
    const triagerTrimmed = triager.trim()
    if (!isAddress(triagerTrimmed)) {
      setFormError('Triager must be a valid address (0x + 40 hex characters).')
      return
    }
    triagerAddress = getAddress(triagerTrimmed)
    if (/^0x0+$/.test(triagerAddress)) {
      setFormError('The zero address cannot be the triager.')
      return
    }
    let rewardsBase: [bigint, bigint, bigint, bigint]
    try {
      rewardsBase = [
        parseCusdc(rewards.critical),
        parseCusdc(rewards.high),
        parseCusdc(rewards.medium),
        parseCusdc(rewards.low),
      ]
    } catch (error) {
      setFormError(errorMessage(error))
      return
    }
    try {
      scopeHashOf(scope)
    } catch (error) {
      setFormError(errorMessage(error))
      return
    }
    const scopeText = scope.trim()
    const created = await api.run('Create program', async (ctx) => {
      const out = await createProgram(ctx, { scope: scopeText, triager: triagerAddress, rewards: rewardsBase })
      return {
        value: out,
        hashes: [out.hash],
        message: `Program #${out.programId} created — its reward table lives on-chain as four ciphertext handles.`,
      }
    })
    if (created) setTriager('')
  }

  return (
    <div className="tab-stack">
      <MyBalanceCard config={config} wallet={wallet} api={api} />

      <form className="card form-card" onSubmit={onCreate}>
        <div className="section-head">
          <div>
            <div className="eyebrow">Owner · create</div>
            <h2>Create a bounty program</h2>
          </div>
          <span className="pill pill-violet">encrypted reward table</span>
        </div>
        <p className="card-lede">
          Set the scope name, the triager, and four rewards in cUSDC. The four rewards are encrypted in your
          browser as <code>euint64</code> values (6 decimals, so 5,000 cUSDC becomes 5,000,000,000 base
          units) bound to CipherBounty and your address. The chain stores and emits only the handles.
        </p>

        <div className="form-grid">
          <label className="field field-wide">
            <span className="field-label">Scope name or description</span>
            <input
              className="input"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
              placeholder="acme-protocol/scope-v1"
              spellCheck={false}
              disabled={disabled}
            />
            <span className="field-hint">
              Public metadata: hashed on-chain as <code>keccak256(scope)</code>{' '}
              {scopeHashPreview ? <span className="mono">{shortHex(scopeHashPreview, 12, 8)}</span> : '—'}
            </span>
          </label>

          <label className="field field-wide">
            <span className="field-label">Triager address</span>
            <div className="input-with-btn">
              <input
                className="input mono"
                value={triager}
                onChange={(event) => setTriager(event.target.value)}
                placeholder="0x… the wallet that submits encrypted severity verdicts"
                spellCheck={false}
                autoComplete="off"
                disabled={disabled}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTriager(wallet.address ?? '')}
                disabled={disabled}
                title="For single-account demos only: make the connected wallet the triager too"
              >
                Use my address
              </button>
            </div>
            <span className="field-hint">
              The triager can settle reports for this program. It can be rotated later with{' '}
              <code>setTriager</code>.
            </span>
          </label>
        </div>

        <div className="tier-input-grid">
          {TIER_KEYS.map((key, index) => (
            <label className="field" key={key}>
              <span className="field-label">
                {SEVERITY_LABELS[index]} reward <span className="muted">· index {index}</span>
              </span>
              <div className="amount-input">
                <input
                  className="input"
                  inputMode="decimal"
                  value={rewards[key]}
                  onChange={(event) => setRewards((prev) => ({ ...prev, [key]: event.target.value }))}
                  placeholder="0"
                  disabled={disabled}
                />
                <span className="amount-suffix">cUSDC</span>
              </div>
            </label>
          ))}
        </div>

        {formError && (
          <div className="alert alert-error" role="alert">
            <strong>{formError}</strong>
          </div>
        )}

        <div className="form-foot">
          <button type="submit" className="btn btn-primary" disabled={disabled}>
            {api.busy === 'Create program' ? 'Encrypting & creating…' : 'Encrypt rewards & create program'}
          </button>
          <span className="hint">
            Encrypts with <code>contractAddress = {shortAddress(config.bountyAddress)}</code> then calls{' '}
            <code>createProgram</code>. Your wallet signs one transaction (no decrypt popup).
          </span>
        </div>
      </form>

      <div className="section-title">
        <div>
          <div className="eyebrow">Owner · programs</div>
          <h2>Programs you own</h2>
        </div>
        <span className="muted small">
          {ownedPrograms.length} of {snapshot.programCount} program{snapshot.programCount === 1 ? '' : 's'}
        </span>
      </div>

      {ownedPrograms.length === 0 ? (
        <div className="card">
          <EmptyState title="No programs owned by this wallet yet">
            Create the first one above — it takes one transaction and an encrypted input proof.
          </EmptyState>
        </div>
      ) : (
        ownedPrograms.map((program) => (
          <OwnerProgramCard
            key={program.id.toString()}
            config={config}
            wallet={wallet}
            api={api}
            program={program}
          />
        ))
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// One program card with decrypt / probe / fund / admin controls
// ---------------------------------------------------------------------------------------------
function OwnerProgramCard({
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
  const [fundAmount, setFundAmount] = useState('8000')
  const [fundError, setFundError] = useState<string | null>(null)
  const [stepRun, setStepRun] = useState<StepRunState | null>(null)
  const [newTriager, setNewTriager] = useState('')
  const [adminError, setAdminError] = useState<string | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [probe, setProbe] = useState<'idle' | 'pending' | 'denied' | 'allowed' | 'error'>('idle')
  const [probeMessage, setProbeMessage] = useState<string | null>(null)

  const disabled = api.busy !== null || !wallet.chainOk
  const busyLabel = api.busy

  const tiers = [
    { label: 'Critical', handle: program.rewardCritical },
    { label: 'High', handle: program.rewardHigh },
    { label: 'Medium', handle: program.rewardMedium },
    { label: 'Low', handle: program.rewardLow },
  ]
  const anyRewardDecrypted = tiers.some((t) => api.decrypted[t.handle.toLowerCase()] !== undefined)

  const onDecryptRewards = async () => {
    await api.decrypt(
      tiers.map((t) => ({ encryptedValue: t.handle, contractAddress: config.bountyAddress })),
    )
  }

  const onProbeEscrow = async () => {
    if (!wallet.chainOk) return
    setProbe('pending')
    setProbeMessage(null)
    try {
      const result = await api.probe({ encryptedValue: program.escrow, contractAddress: config.bountyAddress })
      setProbe(result.allowed ? 'allowed' : 'denied')
    } catch (error) {
      setProbe('error')
      setProbeMessage(describeError(error).title)
    }
  }

  const onFund = async () => {
    setFundError(null)
    let amountBase: bigint
    try {
      amountBase = parseCusdc(fundAmount)
    } catch (error) {
      setFundError(errorMessage(error))
      return
    }
    const plan = fundingPlan(config, amountBase, 'fund')
    setStepRun({ plan, updates: {} })
    await api.run(`Fund program #${program.id}`, async (ctx) => {
      const out = await fundProgram(ctx, { programId: program.id, amountBase }, (update: FundStepUpdate) => {
        setStepRun((prev) => (prev ? { plan: prev.plan, updates: { ...prev.updates, [update.key]: update } } : prev))
      })
      return {
        value: out,
        hashes: out.hashes,
        message: out.escrowUnchanged
          ? `Program #${program.id}: escrow handle did not change — the confidential transfer may have moved 0 cUSDC.`
          : `Program #${program.id} funded — the escrow handle was replaced with a new ciphertext.`,
      }
    })
  }

  const onSetTriager = async () => {
    setAdminError(null)
    const trimmed = newTriager.trim()
    if (!isAddress(trimmed)) {
      setAdminError('Enter a valid new triager address.')
      return
    }
    const address = getAddress(trimmed)
    if (/^0x0+$/.test(address)) {
      setAdminError('The zero address cannot be the triager.')
      return
    }
    if (sameAddress(address, program.triager)) {
      setAdminError('That address is already the triager.')
      return
    }
    const result = await api.run(`Update triager for program #${program.id}`, async (ctx) => {
      const hash = await setTriager(ctx, { programId: program.id, newTriager: address })
      return {
        value: hash,
        hashes: [hash],
        message: `Triager for program #${program.id} is now ${shortAddress(address)}. It can settle pending reports.`,
      }
    })
    if (result) setNewTriager('')
  }

  const onTogglePause = async () => {
    setAdminError(null)
    const next = !program.paused
    await api.run(`${next ? 'Pause' : 'Unpause'} program #${program.id}`, async (ctx) => {
      const hash = await setPaused(ctx, { programId: program.id, paused: next })
      return {
        value: hash,
        hashes: [hash],
        message: next
          ? `Program #${program.id} paused — new reports are blocked; pending reports can still be settled.`
          : `Program #${program.id} unpaused — new reports are accepted again.`,
      }
    })
  }

  const onClose = async () => {
    setAdminError(null)
    const hash = await api.run(`Close program #${program.id}`, async (ctx) => {
      const tx = await closeProgram(ctx, { programId: program.id })
      return {
        value: tx,
        hashes: [tx],
        message: `Program #${program.id} closed. Remaining escrow was transferred confidentially to your balance — decrypt it to see the refund.`,
      }
    })
    if (hash) setConfirmClose(false)
  }

  return (
    <article className={`card program-card${program.closed ? ' is-closed' : ''}`}>
      <header className="program-head">
        <div className="program-title">
          <h3>Program #{program.id.toString()}</h3>
          <ProgramStatusPills closed={program.closed} paused={program.paused} />
          <HandleChip value={program.scopeHash} label="scopeHash" tone="neutral" />
        </div>
        <span className="muted small">created {formatUnixSeconds(program.createdAt)}</span>
      </header>

      <div className="program-meta">
        <div>
          <span className="meta-label">Owner</span>
          <span className="meta-value">
            <AddressText config={config} address={program.owner} label="you ·" />
          </span>
        </div>
        <div>
          <span className="meta-label">Triager</span>
          <span className="meta-value">
            <AddressText config={config} address={program.triager} />
          </span>
        </div>
        <div>
          <span className="meta-label">Reports</span>
          <span className="meta-value">
            {program.reportCount} total · {program.pendingCount} pending
          </span>
        </div>
      </div>

      <section className="program-section">
        <div className="program-section-head">
          <div>
            <h4>Encrypted reward table</h4>
            <p className="section-sub">
              Stored as four <code>euint64</code> handles, ACL-allowed to the contract and to you. Nobody
              else — not the triager, not researchers — can decrypt them.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void onDecryptRewards()}
            disabled={disabled}
            title={
              !wallet.chainOk
                ? `Switch your wallet to chain ${config.chainId} first`
                : 'Decrypt the four reward handles with contractAddress = CipherBounty'
            }
          >
            {busyLabel === 'Decrypting…' ? 'Decrypting…' : anyRewardDecrypted ? 'Re-decrypt reward table' : 'Decrypt reward table'}
          </button>
        </div>
        <div className="tier-grid">
          {tiers.map((tier) => {
            const value = api.decrypted[tier.handle.toLowerCase()]
            return (
              <div className="tier-tile" key={tier.label}>
                <div className="tier-label">{tier.label}</div>
                <HandleChip value={tier.handle} tone="violet" />
                {value !== undefined ? (
                  <div className="tier-value">
                    {formatCusdc(value)} <span className="unit">cUSDC</span>
                  </div>
                ) : (
                  <div className="tier-encrypted">encrypted · owner-decryptable</div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section className="program-section">
        <div className="program-section-head">
          <div>
            <h4>Escrow</h4>
            <p className="section-sub">
              {program.closed
                ? 'The program is closed: its remaining escrow was refunded to your encrypted cUSDC balance when you closed it. Decrypt your balance above to see the refund.'
                : 'Contract-only ciphertext. It is never ACL-allowed to you, the triager or researchers — nobody can decrypt the running balance, not even you.'}
            </p>
          </div>
          <div className="probe-wrap">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void onProbeEscrow()}
              disabled={disabled || probe === 'pending'}
              title="Attempts user decryption as this wallet — the contract’s ACL should deny it"
            >
              {probe === 'pending' ? 'Probing…' : 'Probe decrypt escrow'}
            </button>
            {probe === 'denied' && (
              <span className="probe-result probe-denied">Denied by ACL — escrow is contract-only ✓</span>
            )}
            {probe === 'allowed' && (
              <span className="probe-result probe-allowed">Unexpected: this wallet could decrypt the escrow.</span>
            )}
            {probe === 'error' && <span className="probe-result probe-error">{probeMessage ?? 'Probe failed'}</span>}
          </div>
        </div>
        <div className="escrow-row">
          <span className="meta-label">escrow handle</span>
          <HandleChip value={program.escrow} tone="amber" />
        </div>
      </section>

      {!program.closed && (
        <>
          <section className="program-section">
            <div className="program-section-head">
              <div>
                <h4>Fund escrow</h4>
                <p className="section-sub">
                  {config.isLocal ? (
                    <>
                      Local pipeline: encrypted mock mint → encrypt the amount for cUSDCMock →{' '}
                      <code>confidentialTransferAndCall(bounty, amount, proof, abi.encode({program.id.toString()}))</code>
                      .
                    </>
                  ) : (
                    <>
                      Testnet pipeline: <code>USDCMock.mint</code> → <code>approve</code> →{' '}
                      <code>cUSDCMock.wrap</code> → encrypt the amount for cUSDCMock →{' '}
                      <code>confidentialTransferAndCall(bounty, amount, proof, abi.encode({program.id.toString()}))</code>
                      .
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="inline-form">
              <label className="field">
                <span className="field-label">Amount to fund</span>
                <div className="amount-input">
                  <input
                    className="input"
                    inputMode="decimal"
                    value={fundAmount}
                    onChange={(event) => setFundAmount(event.target.value)}
                    disabled={disabled}
                  />
                  <span className="amount-suffix">cUSDC</span>
                </div>
              </label>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void onFund()}
                disabled={disabled}
                title={!wallet.chainOk ? `Switch your wallet to chain ${config.chainId} first` : undefined}
              >
                {busyLabel === `Fund program #${program.id}` ? 'Funding…' : `Fund program #${program.id}`}
              </button>
            </div>
            {fundError && (
              <div className="alert alert-error" role="alert">
                <strong>{fundError}</strong>
              </div>
            )}
            {stepRun && <StepProgress config={config} run={stepRun} />}
          </section>

          <section className="program-section">
            <div className="program-section-head">
              <div>
                <h4>Administer</h4>
                <p className="section-sub">
                  Owner-only actions. Rotating the triager lets the new triager settle reports that are
                  still pending. Pausing blocks new reports but never blocks settlement. Closing refunds
                  any remaining escrow to your encrypted balance and is only possible with zero pending
                  reports.
                </p>
              </div>
            </div>
            <div className="admin-grid">
              <div className="admin-col">
                <span className="admin-title">Rotate triager</span>
                <input
                  className="input mono"
                  value={newTriager}
                  onChange={(event) => setNewTriager(event.target.value)}
                  placeholder="0x… new triager"
                  spellCheck={false}
                  autoComplete="off"
                  disabled={disabled}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void onSetTriager()}
                  disabled={disabled}
                >
                  {busyLabel === `Update triager for program #${program.id}` ? 'Updating…' : 'Set triager'}
                </button>
              </div>

              <div className="admin-col">
                <span className="admin-title">Pause new reports</span>
                <p className="admin-copy">
                  {program.paused
                    ? 'Program is paused: new report commitments are rejected. Pending reports can still be triaged.'
                    : 'Currently accepting new report commitments.'}
                </p>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void onTogglePause()}
                  disabled={disabled}
                >
                  {program.paused ? 'Unpause reports' : 'Pause reports'}
                </button>
              </div>

              <div className="admin-col admin-col-danger">
                <span className="admin-title">Close program</span>
                {program.pendingCount > 0 ? (
                  <p className="admin-copy">
                    {program.pendingCount} pending report{program.pendingCount === 1 ? '' : 's'} — settle
                    {program.pendingCount === 1 ? ' it' : ' them'} before closing.
                  </p>
                ) : confirmClose ? (
                  <div className="confirm-box">
                    <p>
                      Close program #{program.id.toString()} permanently? Remaining escrow goes to your
                      encrypted cUSDC balance and the program stops accepting funding or reports.
                    </p>
                    <div className="confirm-actions">
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void onClose()}
                        disabled={disabled}
                      >
                        {busyLabel === `Close program #${program.id}` ? 'Closing…' : 'Confirm close'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClose(false)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="admin-copy">No pending reports. Refund the remaining escrow confidentially.</p>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => setConfirmClose(true)}
                      disabled={disabled}
                    >
                      Close program…
                    </button>
                  </>
                )}
              </div>
            </div>
            {adminError && (
              <div className="alert alert-error" role="alert">
                <strong>{adminError}</strong>
              </div>
            )}
          </section>
        </>
      )}

      {program.closed && (
        <div className="closed-note">
          Closed programs reject funding, new reports, triager rotation, pausing and closing. You can still
          decrypt the reward table handles above and your own cUSDC balance.
        </div>
      )}
      <footer className="program-foot">
        <span className="muted small">
          Owner actions are signed by <span className="mono">{shortAddress(wallet.address)}</span>. Every
          value above except the scope hash, addresses and counters is a ciphertext handle.
        </span>
      </footer>
    </article>
  )
}
