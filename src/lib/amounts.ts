// cUSDC amount helpers. cUSDCMock has 6 decimals; CipherBounty stores raw uint64 base units,
// so every display amount is scaled by 1e6 before it is encrypted or compared with a handle.

export const CUSDC_DECIMALS = 6
export const CUSDC_SCALE = 1_000_000n
export const UINT64_MAX = 2n ** 64n - 1n
/** Largest whole-cUSDC amount that fits in the contracts' euint64 (≈ 18.44 trillion cUSDC). */
export const MAX_WHOLE_CUSDC = UINT64_MAX / CUSDC_SCALE

export const SEVERITY_LABELS = ['Critical', 'High', 'Medium', 'Low'] as const
export type Severity = 0 | 1 | 2 | 3

export const DEFAULT_REWARDS_CUSDC = ['5000', '2000', '500', '100'] as const
export const ZERO_HASH = `0x${'0'.repeat(64)}` as const

export class AmountError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AmountError'
  }
}

/** True for an uninitialized FHEVM handle (all-zero bytes32). */
export function isZeroHandle(handle: string | undefined | null): boolean {
  return !handle || /^0x0+$/i.test(handle)
}

/**
 * Parse a human cUSDC amount ("2,000", "0.5", "1500.25") into raw 6-decimal base units.
 * Rejects zero, negative, > 6 decimals, non-numeric text and anything above uint64.
 */
export function parseCusdc(input: string): bigint {
  const raw = input.trim().replace(/,/g, '').replace(/_/g, '')
  if (raw.length === 0) throw new AmountError('Enter an amount in cUSDC.')
  if (raw.startsWith('-')) throw new AmountError('Amounts cannot be negative.')
  if (!/^\d+(\.\d+)?$/.test(raw)) throw new AmountError('Enter a plain number such as 2000 or 1500.5 (no symbol).')
  const [wholePart, fracPart = ''] = raw.split('.')
  if (fracPart.length > CUSDC_DECIMALS) {
    throw new AmountError(`cUSDC has ${CUSDC_DECIMALS} decimals — use at most ${CUSDC_DECIMALS} digits after the point.`)
  }
  const whole = BigInt(wholePart)
  const frac = BigInt((fracPart + '0'.repeat(CUSDC_DECIMALS)).slice(0, CUSDC_DECIMALS))
  const base = whole * CUSDC_SCALE + frac
  if (base <= 0n) throw new AmountError('Amount must be greater than zero.')
  if (base > UINT64_MAX) {
    throw new AmountError(`Amount is too large for euint64 (max ≈ ${MAX_WHOLE_CUSDC.toLocaleString('en-US')} cUSDC).`)
  }
  return base
}

/**
 * Format raw 6-decimal base units as a human cUSDC number: thousands separators, trailing zeros
 * trimmed. 2_000_000_000n -> "2,000"; 1_500_000_000n -> "1,500"; 500_000n -> "0.5".
 */
export function formatCusdc(base: bigint, options: { maxFractionDigits?: number } = {}): string {
  const maxFractionDigits = options.maxFractionDigits ?? CUSDC_DECIMALS
  const negative = base < 0n
  const abs = negative ? -base : base
  const whole = abs / CUSDC_SCALE
  const frac = (abs % CUSDC_SCALE).toString().padStart(CUSDC_DECIMALS, '0')
  let fracOut = frac.slice(0, Math.max(0, Math.min(CUSDC_DECIMALS, maxFractionDigits))).replace(/0+$/, '')
  if (fracOut.length === 0) fracOut = ''
  const wholeOut = whole.toLocaleString('en-US')
  return `${negative ? '-' : ''}${wholeOut}${fracOut ? `.${fracOut}` : ''}`
}

export function formatCusdcWithSymbol(base: bigint, options?: { maxFractionDigits?: number }): string {
  return `${formatCusdc(base, options)} cUSDC`
}

/** Shorten a bytes32 handle or hash for tables: 0x1234abcd…ef5678. */
export function shortHex(value: string, head = 10, tail = 6): string {
  if (!value) return '—'
  if (value.length <= head + tail + 1) return value
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

export function shortHandle(handle: string | null | undefined): string {
  if (isZeroHandle(handle)) return '0x0…0 (uninitialized)'
  return shortHex(handle as string, 12, 8)
}

export function shortAddress(address: string | null | undefined): string {
  if (!address) return '—'
  return shortHex(address, 6, 4)
}
