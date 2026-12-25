// Report commitments and scope hashes — the only report data that goes on-chain.
//   scopeHash  = keccak256(scope text bytes)                          (public metadata)
//   reportHash = keccak256(reportUri bytes)                           (kept off-chain unless revealed)
//   salt       = 32 random bytes                                      (kept off-chain)
//   commitment = keccak256(abi.encode(reportHash, salt))              (submitted to CipherBounty)
// The report content itself never leaves the browser.
import { bytesToHex, encodeAbiParameters, keccak256, toHex, type Hex } from 'viem'

const BYTES32_TYPES = [{ type: 'bytes32' }, { type: 'bytes32' }] as const

export function scopeHashOf(scope: string): Hex {
  const trimmed = scope.trim()
  if (!trimmed) throw new Error('Enter a scope name or description (it is hashed with keccak256).')
  return keccak256(toHex(trimmed))
}

export function reportHashOf(reportUri: string): Hex {
  if (!reportUri.trim()) throw new Error('Enter the report URI or a short description of the finding.')
  return keccak256(toHex(reportUri))
}

/** Cryptographically random 32-byte salt. */
export function randomSalt(): Hex {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return bytesToHex(bytes)
}

/** commitment = keccak256(abi.encode(reportHash, salt)), exactly as CipherBounty.revealReport checks it. */
export function commitmentOf(reportHash: Hex, salt: Hex): Hex {
  return keccak256(encodeAbiParameters(BYTES32_TYPES, [reportHash, salt]))
}

export interface ReportCommitment {
  reportUri: string
  reportHash: Hex
  salt: Hex
  commitment: Hex
}

export function buildReportCommitment(reportUri: string, salt: Hex = randomSalt()): ReportCommitment {
  const reportHash = reportHashOf(reportUri)
  return { reportUri, reportHash, salt, commitment: commitmentOf(reportHash, salt) }
}
