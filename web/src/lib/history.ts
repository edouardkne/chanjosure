import type { Label } from '../i18n'
import type { Access, MemberRole } from './registry'

const DAY = 86_400_000
const STROOPS = 10_000_000

/** One public event of the contract. */
export interface ChainEvent {
  name: string
  /** The clinic or the key it is about. */
  subject?: string | number
  value: Record<string, unknown>
  /** Milliseconds since 1970. */
  at: number
  txHash: string
}
export interface Line {
  label: Label
  center?: number
  /** The key that signed, so a clinic can trace its own team. */
  by?: string
  txHash: string
  at: number
}

/** Public events, as one sentence per transaction. */
export function history(events: ChainEvent[]): Line[] {
  const lines: Line[] = []
  for (const { name, subject, value, at, txHash } of events) {
    const last = lines.at(-1)
    const center = typeof subject === 'number' ? subject : undefined
    const tell = (label: Label, by = value.by as string | undefined) => void lines.push({ label, center, by, txHash, at })
    if (name === 'stock') {
      const list = value.available ? 1 : 2
      // One announcement can name many vaccines. It stays one line.
      if (last?.txHash !== txHash) tell(['announced', [], []])
      const { label } = lines.at(-1)!
      if (label[0] === 'announced') label[list].push(value.vaccine as string)
    } else if (last?.txHash === txHash) continue
    else if (name === 'opened') tell(['program'])
    else if (name === 'center') tell(['center', value.name as string, value.access as Access])
    else if (name === 'member') {
      lines.push({ label: ['member', value.role as MemberRole, value.access as Access], center: Number(value.center) || undefined, by: subject as string, txHash, at })
    } else if (name === 'cap') tell(['cap', Number(value.daily_cap)])
    else if (name === 'funded') tell(['filled', Number(value.amount) / STROOPS])
    else if (name === 'offered') tell(['offered', (value.vaccines as string[]).length])
    else if (name === 'taken') tell(['taken', Number(value.children), value.vaccines as string[]])
    else if (name === 'kept') tell(['vaccinated'])
    else if (name === 'wasted') tell(['noVaccine', value.missing as string[]])
    else if (name === 'paid') tell(['paid', Number(value.amount) / STROOPS], subject as string)
    else if (name === 'expired') tell(['expired'])
  }
  return lines
}

/** Families holding a slip for this clinic that can still come today. */
export function expected(events: ChainEvent[], center: number, now: number): { trips: number; children: number } {
  const settled = new Set(events.filter((e) => e.name === 'kept' || e.name === 'wasted').map((e) => e.value.code_hash))
  const coming = events.filter((e) => e.name === 'taken' && e.subject === center && now < e.at + DAY && !settled.has(e.value.code_hash))
  return { trips: coming.length, children: coming.reduce((n, e) => n + Number(e.value.children), 0) }
}

/**
 * Slips whose time is over but whose dollar is still held: taken and never
 * settled within 24 hours, or opened for a refund nobody collected in 7 days.
 * Anyone can close them with `expire`; until then the fund cannot use that money.
 */
export function overdue(events: ChainEvent[], now: number): string[] {
  const deadline = new Map<string, number>()
  for (const { name, value, at } of events) {
    const hash = String(value.code_hash)
    if (name === 'taken') deadline.set(hash, at + DAY)
    else if (name === 'wasted' && deadline.has(hash)) deadline.set(hash, at + 7 * DAY)
    else if (name === 'kept' || name === 'paid' || name === 'expired') deadline.delete(hash)
  }
  return [...deadline].filter(([, end]) => now >= end).map(([hash]) => hash)
}
