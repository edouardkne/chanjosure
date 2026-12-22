import { en, type Texts } from '../i18n'

const text = (e: unknown): string => (e instanceof Error ? e.message : '')

/** The number of `Error` in the contract. */
export function contractErrorCode(e: unknown): number | undefined {
  const match = text(e).match(/Error\(Contract, #(\d+)\)/)
  return match ? Number(match[1]) : undefined
}

/** A sentence a clinic worker or a caregiver can act on. */
export function errorMessage(e: unknown, t: Texts = en): string {
  const { contract, currency, invalidCode, notRecorded, unknownOutcome, wrongPin, locked, network, other } = t.errors
  const known = contract[contractErrorCode(e) ?? 0]
  if (known) return known
  if (text(e) === 'Invalid code') return invalidCode
  if (text(e) === 'Unknown currency') return currency
  if (text(e) === 'Not recorded') return notRecorded
  if (text(e) === 'Unknown outcome') return unknownOutcome
  if (text(e) === 'Wrong PIN') return wrongPin
  if (text(e) === 'Locked') return locked
  return /fetch|network|timeout|timed out/i.test(text(e)) ? network : other
}
