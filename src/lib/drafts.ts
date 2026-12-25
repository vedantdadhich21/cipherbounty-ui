// Off-chain storage for report preimages (report URI + salt). Kept in this browser only, so the
// researcher can optionally call revealReport later. Clearing browser data loses the preimage
// (the report still settles normally — revealing is never required).
import type { Hex } from 'viem'
import type { ReportDraft } from './types.ts'

const PREFIX = 'cipherbounty:drafts:v1'

export function draftStorageKey(config: { chainId: number; bountyAddress: string }, account: string): string {
  return `${PREFIX}:${config.chainId}:${config.bountyAddress.toLowerCase()}:${account.toLowerCase()}`
}

function storageOrNull(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

export function loadDrafts(storageKey: string): ReportDraft[] {
  const storage = storageOrNull()
  if (!storage) return []
  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (d): d is ReportDraft =>
        !!d &&
        typeof d === 'object' &&
        typeof (d as ReportDraft).reportId === 'string' &&
        typeof (d as ReportDraft).reportUri === 'string' &&
        typeof (d as ReportDraft).salt === 'string' &&
        typeof (d as ReportDraft).reportHash === 'string' &&
        typeof (d as ReportDraft).commitment === 'string',
    )
  } catch {
    return []
  }
}

export function saveDraft(storageKey: string, draft: ReportDraft): ReportDraft[] {
  const drafts = loadDrafts(storageKey).filter((d) => d.reportId !== draft.reportId)
  const next = [draft, ...drafts]
  const storage = storageOrNull()
  if (storage) {
    try {
      storage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Quota / private mode: the draft stays in memory for this session only.
    }
  }
  return next
}

export function removeDraft(storageKey: string, reportId: string): ReportDraft[] {
  const next = loadDrafts(storageKey).filter((d) => d.reportId !== reportId)
  const storage = storageOrNull()
  if (storage) {
    try {
      storage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // ignore
    }
  }
  return next
}

export type { Hex }
