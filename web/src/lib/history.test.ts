import { expect, it } from 'vitest'
import { type ChainEvent, expected, history, watch } from './history'

const HOUR = 3_600_000
let tx = 0
const ev = (name: string, subject: string | number, value: Record<string, unknown>, at = 0, txHash = `t${++tx}`): ChainEvent => ({ name, subject, value, at, txHash })

it('tells one line per transaction, with the clinic and who did it', () => {
  const lines = history([
    ev('opened', 'GD', { name: 'P' }),
    ev('center', 1, { name: 'A', access: 'Pending' }, 0, 'reg'),
    ev('member', 'GM', { role: 'Manager', center: 1, access: 'Active' }, 0, 'reg'),
    ev('center', 1, { name: 'A', access: 'Active' }),
    ev('stock', 1, { by: 'GC', vaccine: 'bcg', available: true }, 0, 'day'),
    ev('stock', 1, { by: 'GC', vaccine: 'mr', available: false }, 0, 'day'),
    ev('taken', 1, { code_hash: 'aa', vaccines: ['bcg'], children: 3 }),
    ev('wasted', 1, { by: 'GC', code_hash: 'aa', missing: ['bcg'] }, 0, 'w'),
    ev('stock', 1, { by: 'GC', vaccine: 'bcg', available: false }, 0, 'w'),
    ev('paid', 'GA', { code_hash: 'aa', amount: 10_000_000n }),
  ])
  expect(lines.map(({ label, center, by }) => ({ label, center, by }))).toEqual([
    { label: ['program'], center: undefined, by: undefined },
    { label: ['center', 'A', 'Pending'], center: 1, by: undefined },
    { label: ['center', 'A', 'Active'], center: 1, by: undefined },
    { label: ['announced', ['bcg'], ['mr']], center: 1, by: 'GC' },
    { label: ['taken', 3, ['bcg']], center: 1, by: undefined },
    { label: ['noVaccine', ['bcg']], center: 1, by: 'GC' },
    { label: ['paid', 1], center: undefined, by: 'GA' },
  ])
})

it('counts the families still on their way to one clinic', () => {
  const taken = (hash: string, center: number, children: number, at = 0) => ev('taken', center, { code_hash: hash, vaccines: ['bcg'], children }, at)
  const events = [taken('a', 1, 2), taken('b', 1, 1, HOUR), taken('c', 2, 5, HOUR), taken('d', 1, 4, HOUR), ev('kept', 1, { by: 'G', code_hash: 'd' }, HOUR)]
  expect(expected(events, 1, 2 * HOUR)).toEqual({ trips: 2, children: 3 })
  expect(expected(events, 1, 24 * HOUR)).toEqual({ trips: 1, children: 1 })
})

it('finds the slips whose time is over and whose money is still held', () => {
  const H = HOUR
  const events = [
    ev('taken', 1, { code_hash: 'never-came', vaccines: ['bcg'], children: 1 }, 0),
    ev('taken', 1, { code_hash: 'came', vaccines: ['bcg'], children: 1 }, 0),
    ev('kept', 1, { by: 'G', code_hash: 'came' }, H),
    ev('taken', 1, { code_hash: 'not-yet', vaccines: ['bcg'], children: 1 }, 20 * H),
    ev('taken', 1, { code_hash: 'never-paid', vaccines: ['bcg'], children: 1 }, 0),
    ev('wasted', 1, { by: 'G', code_hash: 'never-paid', missing: ['bcg'] }, H),
    ev('taken', 1, { code_hash: 'paid', vaccines: ['bcg'], children: 1 }, 0),
    ev('wasted', 1, { by: 'G', code_hash: 'paid', missing: ['bcg'] }, H),
    ev('paid', 'GA', { code_hash: 'paid', amount: 10_000_000n }, 2 * H),
    ev('taken', 1, { code_hash: 'closed', vaccines: ['bcg'], children: 1 }, 0),
    ev('expired', 7, { code_hash: 'closed' }, 30 * H),
  ]
  const due = (now: number) => Object.entries(watch({}, events)).filter(([, end]) => now >= end).map(([hash]) => hash)
  expect(due(30 * H)).toEqual(['never-came'])
  expect(due(8 * 24 * H)).toEqual(['never-came', 'not-yet', 'never-paid'])
})

it('remembers open slips after their events are gone from the public record', () => {
  const H = HOUR
  const seen = { old: 7 * 24 * H, gone: 24 * H }
  const events = [
    ev('wasted', 1, { by: 'G', code_hash: 'lost-taken', missing: ['bcg'] }, H),
    ev('taken', 1, { code_hash: 'fresh', vaccines: ['bcg'], children: 1 }, 2 * H),
    ev('paid', 'GA', { code_hash: 'gone', amount: 10_000_000n }, 3 * H),
  ]
  expect(watch(seen, events)).toEqual({ old: 7 * 24 * H, 'lost-taken': 7 * 24 * H + H, fresh: 26 * H })
})
