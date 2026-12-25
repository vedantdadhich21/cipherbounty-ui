// Turns viem / SDK / wallet errors into something a demo audience can read.
import { BaseError, ContractFunctionRevertedError, InsufficientFundsError } from 'viem'
import { NotEntitledError } from '@zama-fhe/sdk'

export interface FriendlyError {
  kind: 'rejected' | 'denied' | 'reverted' | 'network' | 'unknown'
  /** Plain-language headline. */
  title: string
  /** Raw revert name / technical detail, when available. */
  detail?: string
}

const REVERT_HINTS: Record<string, string> = {
  NotTriager: 'Only this program’s triager can submit a severity for this report.',
  ReportNotPending: 'This report is already Settled — a report can only be triaged once.',
  NotProgramOwner: 'Only this program’s owner can perform that action.',
  ProgramIsClosed: 'This program is closed.',
  ProgramIsPaused: 'New reports are paused for this program.',
  DuplicateCommitment: 'That exact report commitment was already submitted to this program.',
  PendingReportsRemain: 'Pending reports must be settled before the program can be closed.',
  InvalidCommitment: 'The report commitment is invalid (zero).',
  InvalidReveal: 'The report hash and salt do not match the on-chain commitment.',
  AlreadyRevealed: 'This report’s preimage was already revealed.',
  SameTriager: 'That address is already the program’s triager.',
  ZeroAddress: 'The zero address is not allowed here.',
  InvalidScopeHash: 'The scope hash is empty.',
  InvalidFundingData: 'Funding call data must be abi.encode(programId).',
  ProgramNotFound: 'No program with that id exists.',
  ReportNotFound: 'No report with that id exists.',
  TransferNotAccounted: 'The token returned a transfer handle the contract cannot use.',
  ERC20InsufficientAllowance: 'USDCMock allowance is too low for wrap — run the approve step again.',
  ERC20InsufficientBalance: 'Not enough USDCMock for wrap — mint test USDCMock first.',
  EnforcedPause: 'The token is paused.',
}

function truncate(text: string, max = 260): string {
  const single = text.replace(/\s+/g, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1)}…` : single
}

function firstLine(error: unknown): string {
  if (error instanceof Error) return truncate(error.message.split('\n')[0] ?? error.message)
  return truncate(String(error))
}

/** Decode a viem revert (custom error or require string) anywhere in the error's cause chain. */
function findRevert(error: unknown): ContractFunctionRevertedError | null {
  if (error instanceof ContractFunctionRevertedError) return error
  if (error instanceof BaseError) {
    const found = error.walk((e) => e instanceof ContractFunctionRevertedError)
    return found instanceof ContractFunctionRevertedError ? found : null
  }
  const cause = (error as { cause?: unknown } | null)?.cause
  return cause ? findRevert(cause) : null
}

function errorCode(error: unknown): number | undefined {
  const direct = (error as { code?: unknown } | null)?.code
  if (typeof direct === 'number') return direct
  const cause = (error as { cause?: unknown } | null)?.cause
  return cause ? errorCode(cause) : undefined
}

function errorChain(error: unknown): unknown[] {
  const out: unknown[] = []
  let current: unknown = error
  for (let depth = 0; depth < 8 && current !== undefined && current !== null; depth += 1) {
    out.push(current)
    current = (current as { cause?: unknown }).cause
  }
  return out
}

export function describeError(error: unknown): FriendlyError {
  const chainErrors = errorChain(error)
  const message = error instanceof Error ? error.message : String(error)
  const combined = chainErrors
    .map((item) => (item instanceof Error ? `${item.name}: ${item.message}` : String(item)))
    .join('\n')
  const code = errorCode(error)
  const name = error instanceof Error ? error.name : ''

  // Wallet rejected the request.
  if (
    code === 4001 ||
    /user rejected|user denied|rejected the request|transaction was rejected|denied transaction signature/i.test(combined)
  ) {
    return { kind: 'rejected', title: 'Request rejected in the wallet', detail: firstLine(error) }
  }

  // ACL denial: expected and good when a non-authorized account probes a handle.
  const deniedError = chainErrors.find(
    (item) =>
      item instanceof NotEntitledError ||
      (item instanceof Error && item.name === 'NotEntitledError') ||
      /not entitled to decrypt|not authorized to decrypt/i.test(item instanceof Error ? item.message : String(item)),
  )
  if (deniedError) {
    const causeMsg =
      deniedError instanceof Error ? truncate(deniedError.message.split('\n')[0] ?? '') : undefined
    return {
      kind: 'denied',
      title: 'Denied by the on-chain ACL — this wallet is not allowed to decrypt that handle.',
      detail: causeMsg ?? firstLine(error),
    }
  }

  // Contract revert (custom error or reason string).
  const revert = findRevert(error)
  if (revert) {
    const data = revert.data as { errorName?: string; args?: readonly unknown[] } | undefined
    const errorName = data?.errorName
    if (errorName) {
      const args = (data?.args ?? []).map((a) => String(a)).join(', ')
      const raw = `${errorName}(${args})`
      return { kind: 'reverted', title: REVERT_HINTS[errorName] ?? `Transaction reverted: ${errorName}`, detail: raw }
    }
    if (revert.reason) return { kind: 'reverted', title: `Reverted: ${revert.reason}`, detail: firstLine(error) }
    return { kind: 'reverted', title: 'Transaction reverted on-chain', detail: firstLine(error) }
  }

  if (error instanceof InsufficientFundsError || /insufficient funds/i.test(message)) {
    return { kind: 'network', title: 'Not enough native balance to pay gas.', detail: firstLine(error) }
  }
  if (/failed to fetch|fetch failed|networkerror|timeout|timed out|ECONNREFUSED|HTTP request failed|could not detect network|connect/i.test(message) || name === 'HttpRequestError') {
    return {
      kind: 'network',
      title: 'Could not reach the RPC node or relayer. Is the local Hardhat node running / is the RPC URL reachable?',
      detail: firstLine(error),
    }
  }
  if (/SignerNotConfigured|signer/i.test(name) || /signer/i.test(message)) {
    return { kind: 'unknown', title: 'The connected wallet is not ready to sign yet. Reconnect and try again.', detail: firstLine(error) }
  }
  return { kind: 'unknown', title: truncate(firstLine(error) || 'Something went wrong.', 160), detail: truncate(message, 500) }
}

/** Short one-line version for activity entries. */
export function errorSummary(error: unknown): string {
  const f = describeError(error)
  return f.detail ? `${f.title} [${f.detail}]` : f.title
}
