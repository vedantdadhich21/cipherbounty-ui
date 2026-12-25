// Small formatting helpers for timestamps and hashes.
import type { AppConfig } from './config.ts'

export function formatUnixSeconds(seconds: bigint | number | undefined | null): string {
  const value = Number(seconds ?? 0)
  if (!value) return '—'
  return new Date(value * 1000).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function prettyJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2)
}

export function roleFor(owner: string, triager: string, researcher: string, me: string | null): string {
  if (!me) return 'observer'
  const lower = me.toLowerCase()
  if (owner.toLowerCase() === lower) return 'owner'
  if (triager.toLowerCase() === lower) return 'triager'
  if (researcher.toLowerCase() === lower) return 'researcher'
  return 'observer'
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase()
}

export function networkShortLabel(config: AppConfig): string {
  return config.isLocal ? `LOCAL · ${config.chainId}` : `BSC TESTNET · ${config.chainId}`
}
