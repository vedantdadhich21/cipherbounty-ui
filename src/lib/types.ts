// Shared domain types for CipherBounty chain reads.
import type { Address, Hex } from 'viem'

/** Mirrors `CipherBounty.Program` (getProgram) plus its 1-based id. */
export interface ProgramRecord {
  id: bigint
  owner: Address
  triager: Address
  scopeHash: Hex
  createdAt: bigint
  reportCount: number
  pendingCount: number
  paused: boolean
  closed: boolean
  /** Encrypted escrow handle (euint64). Contract-only: no account can decrypt it while open. */
  escrow: Hex
  /** Encrypted reward table handles [Critical, High, Medium, Low] (euint64). Owner-decryptable. */
  rewardCritical: Hex
  rewardHigh: Hex
  rewardMedium: Hex
  rewardLow: Hex
}

export type ReportStatus = 0 | 1
export const REPORT_STATUS_PENDING: ReportStatus = 0
export const REPORT_STATUS_SETTLED: ReportStatus = 1

/** Mirrors `CipherBounty.Report` (getReport) plus its 1-based id. */
export interface ReportRecord {
  id: bigint
  programId: bigint
  researcher: Address
  commitment: Hex
  revealedReportHash: Hex
  submittedAt: bigint
  settledAt: bigint
  status: ReportStatus
  /** Encrypted payout handle (euint64). bytes32(0) while Pending; researcher-decryptable once Settled. */
  payout: Hex
}

export interface ChainSnapshot {
  programs: ProgramRecord[]
  reports: ReportRecord[]
  programCount: number
  reportCount: number
}

/** A report preimage kept only in this browser so the owner of the report can optionally reveal it. */
export interface ReportDraft {
  reportId: string
  programId: string
  reportUri: string
  reportHash: Hex
  salt: Hex
  commitment: Hex
  createdAt: number
}
