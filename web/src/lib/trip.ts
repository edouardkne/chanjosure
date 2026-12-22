import { type Keypair, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { Client, basicNodeSigner } from '@stellar/stellar-sdk/contract'
import { hashCode, normalizeCode } from './code'
import { contractErrorCode } from './errors'
import { CONTRACT_ID, PASSPHRASE, RPC_URL, TOKEN_ID } from './config'
import type { ChainEvent } from './history'
import type { Access, MemberRole, ProgramState } from './registry'

export type Stock = 'Available' | 'Absent' | 'Unconfirmed' | 'NotOffered'
export type CodeState = 'Reserved' | 'Vaccinated' | 'Claimable' | 'Paid' | 'Expired'
export interface StockInfo {
  state: Stock
  /** Last announcement, or first day of the stockout. Milliseconds since 1970. */
  since: number
}
export interface Done<T> {
  value: T
  txHash: string
}
export interface CodeInfo {
  center: number
  vaccines: string[]
  children: number
  /** "Expired" as soon as it is too late, even before anyone closes it. */
  state: CodeState
  /** Milliseconds since 1970. */
  deadline: number
}

const STROOPS = 10_000_000
export const toStroops = (xlm: number): bigint => BigInt(Math.round(xlm * STROOPS))
export const fromStroops = (stroops: bigint): number => Number(stroops) / STROOPS
export const explorerUrl = (txHash: string): string => `https://stellar.expert/explorer/testnet/tx/${txHash}`

interface Result<T> {
  unwrap(): T
}
interface Tx<T> {
  simulation?: object
  result?: Result<T>
  signAndSend(): Promise<{
    result: Result<T>
    sendTransactionResponse?: { hash: string }
    getTransactionResponse?: { status: string }
  }>
}

/** Throws the contract's own error, found before anything is sent. */
function checkSimulation(tx: { simulation?: object }): void {
  const { error } = (tx.simulation ?? {}) as { error?: string }
  if (error) throw new Error(error)
}

/** Sends a transaction and waits until the network has accepted it. */
export async function submit<T>(tx: Tx<T>): Promise<Done<T>> {
  checkSimulation(tx)
  const sent = await tx.signAndSend()
  const txHash = sent.sendTransactionResponse?.hash
  if (!txHash || sent.getTransactionResponse?.status !== 'SUCCESS') {
    throw new Error(`Transaction ${txHash ?? ''} did not succeed`)
  }
  return { value: sent.result.unwrap(), txHash }
}

/** The public testnet server turns requests away when it is overloaded. */
const busy = (e: unknown): boolean => {
  const { code, message } = (e ?? {}) as { code?: number; message?: string }
  return code === -32004 || code === 429 || /retry later|too many requests|rate limit/i.test(String(message))
}

/** Asks again, a little later, while the public server says it is too busy. */
export async function patiently<T>(ask: () => Promise<T>, tries = 3, pause = 2500): Promise<T> {
  for (;;) {
    try {
      return await ask()
    } catch (e) {
      if (!busy(e) || --tries < 1) throw e
      await new Promise((wait) => setTimeout(wait, pause))
    }
  }
}

/** Refusals that can come from reading the network a few seconds too early: not found, not approved yet. */
const STALE = [1, 2]

/**
 * A transaction prepared against a registry that someone else has just changed
 * can fail. The network's "failed" is final, so it is safe to prepare it again.
 * Testnet can also answer with a state a few seconds old: a refusal found while
 * preparing sends nothing, so it is safe to read again before giving up.
 */
export async function retry<T>(build: () => Promise<Tx<T>>, tries = 3, pause = 2500): Promise<Done<T>> {
  for (;;) {
    let status: string | undefined
    let sent = false
    let tx: Tx<T>
    try {
      tx = await build()
    } catch (e) {
      // Nothing was sent: the public server only asked to come back later.
      if (!busy(e) || --tries < 1) throw e
      await new Promise((wait) => setTimeout(wait, pause))
      continue
    }
    const watched: Tx<T> = {
      simulation: tx.simulation,
      signAndSend: async () => {
        sent = true
        const done = await tx.signAndSend()
        status = done.getTransactionResponse?.status
        return done
      },
    }
    try {
      return await submit(watched)
    } catch (e) {
      const stale = !sent && STALE.includes(contractErrorCode(e) ?? 0)
      if ((status !== 'FAILED' && !stale) || --tries < 1) throw e
      if (stale) await new Promise((wait) => setTimeout(wait, pause))
    }
  }
}

/** An unsent transaction dies after this, so it cannot land long after an error. */
const TIMEOUT = { timeoutInSeconds: 45 }

type Call = (args: Record<string, unknown>, options?: typeof TIMEOUT) => Promise<Tx<never>>
type Contract = Record<string, Call>

let reader: Promise<Contract> | undefined
const options = { contractId: CONTRACT_ID, networkPassphrase: PASSPHRASE, rpcUrl: RPC_URL }

async function read<T>(method: string, args: Record<string, unknown>): Promise<T> {
  reader ??= Client.from<Contract>(options)
  // A failed first load must not block every later read.
  const contract = await reader.catch((e) => {
    reader = undefined
    throw e
  })
  const tx = await patiently(() => contract[method](args))
  checkSimulation(tx)
  return tx.result as T
}

type Tagged<T extends string> = { tag: T }

type RawStock = { state: Tagged<Stock>; since: bigint }
/** Maps come back from the network as lists of pairs. */
type Pairs<K, V> = [K, V][]
interface RawOverview {
  program: { name: string; admin: string; token: string; amount: bigint; daily_cap: number; donor: Tagged<'Organization' | 'Individual'>; website: string }
  funds: { balance: bigint; reserved: bigint; paid: number }
  centers: { id: number; name: string; town: string; access: Tagged<Access>; offered: string[]; stock: Pairs<string, RawStock>; kept: number; broken: number }[]
  members: Pairs<string, { role: Tagged<MemberRole>; center: number; name: string; access: Tagged<Access> }>
}

/** Everything public about a program, in one call. */
/**
 * Anyone can open a program straight on the contract, with any token. One paid
 * in a token of its own would have agents hand out cash for nothing, so only
 * the network's XLM is accepted.
 */
export function checkCurrency(token: string): void {
  if (token !== TOKEN_ID) throw new Error('Unknown currency')
}

export async function getProgram(id: number): Promise<ProgramState> {
  const { program, funds, centers, members } = (await read<Result<RawOverview>>('overview', { program: id })).unwrap()
  checkCurrency(program.token)
  return {
    id,
    name: program.name,
    admin: program.admin,
    donor: program.donor.tag,
    website: program.website,
    amount: fromStroops(program.amount),
    dailyCap: program.daily_cap,
    funds: { balance: fromStroops(funds.balance), reserved: fromStroops(funds.reserved), paid: funds.paid },
    centers: centers.map((c) => ({
      ...c,
      access: c.access.tag,
      stock: Object.fromEntries([...c.stock].map(([v, { state, since }]) => [v, { state: state.tag, since: Number(since) * 1000 }])),
    })),
    members: [...members].map(([address, m]) => ({ address, role: m.role.tag, center: m.center, name: m.name, access: m.access.tag })),
  }
}

export async function getCode(program: number, code: string): Promise<CodeInfo> {
  type Raw = { center: number; vaccines: string[]; children: number; state: Tagged<CodeState>; deadline: bigint }
  const raw = (await read<Result<Raw>>('code', { program, code_hash: await hashCode(code) })).unwrap()
  const deadline = Number(raw.deadline) * 1000
  const open = raw.state.tag === 'Reserved' || raw.state.tag === 'Claimable'
  return { ...raw, deadline, state: open && Date.now() >= deadline ? 'Expired' : raw.state.tag }
}

/** A slip's state as the contract keeps it, found by its public hash. */
export async function codeState(program: number, hash: string): Promise<CodeState> {
  const code_hash = Uint8Array.from(hash.match(/../g) ?? [], (b) => parseInt(b, 16))
  return (await read<Result<{ state: Tagged<CodeState> }>>('code', { program, code_hash })).unwrap().state.tag
}

const server = new rpc.Server(RPC_URL)

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** About 24 hours: what a clinic needs to know who is coming. Older steps stay on the explorer. */
const LOOK_BACK = 17_280

/** Reads a program's recent public events, from where the last call stopped. */
/** About 8 days: long enough to find every slip whose time is over. */
export const LONG_LOOK_BACK = 8 * LOOK_BACK

export function eventReader(program: number, lookBack = LOOK_BACK): () => Promise<ChainEvent[]> {
  const id = xdr.ScVal.scvU32(program).toXDR('base64')
  const filters: rpc.Api.EventFilter[] = [{ type: 'contract', contractIds: [CONTRACT_ID], topics: [['*', id], ['*', id, '*']] }]
  const LIMIT = 200
  const all = new Map<string, ChainEvent>()
  let cursor: string | undefined
  return async () => {
    // The network keeps a limited history: never ask for older than it has.
    const health = cursor ? undefined : await patiently(() => server.getHealth())
    const startLedger = health ? Math.max(health.oldestLedger + 1, health.latestLedger - lookBack) : 0
    for (let more = true; more; ) {
      const page = await patiently(() => server.getEvents(cursor ? { filters, cursor, limit: LIMIT } : { filters, startLedger, limit: LIMIT }))
      for (const e of page.events) {
        const value = scValToNative(e.value) as Record<string, unknown>
        if (value.code_hash) value.code_hash = hex(value.code_hash as Uint8Array)
        all.set(e.id, { name: scValToNative(e.topic[0]), subject: e.topic[2] && scValToNative(e.topic[2]), value, at: Date.parse(e.ledgerClosedAt), txHash: e.txHash })
      }
      // The network reads a limited stretch of history per call.
      const reached = page.cursor ? Number(BigInt(page.cursor.split('-')[0]) >> 32n) : page.latestLedger
      more = page.cursor !== cursor && (page.events.length === LIMIT || reached < page.latestLedger - 1)
      cursor = page.cursor || cursor
    }
    return [...all.values()]
  }
}

/** Everything one account can do. The contract decides what is allowed. */
export async function trip(signer: Keypair) {
  const me = signer.publicKey()
  const contract = await Client.from<Contract>({
    ...options,
    publicKey: me,
    ...basicNodeSigner(signer, PASSPHRASE),
  })
  const send = async <T = void>(method: string, args: Record<string, unknown>) =>
    retry(async () => (await contract[method](args, TIMEOUT)) as Tx<T>)

  return {
    createProgram: (name: string, amount: number, dailyCap: number, donor: 'Organization' | 'Individual', website: string) =>
      send<number>('create_program', {
        admin: me,
        token: TOKEN_ID,
        amount: toStroops(amount),
        daily_cap: dailyCap,
        name,
        donor: { tag: donor, values: undefined },
        website,
      }),
    fund: (program: number, amount: number) => send('fund', { program, from: me, amount: toStroops(amount) }),
    setDailyCap: (program: number, cap: number) => send('set_daily_cap', { program, daily_cap: cap }),
    addCenter: (program: number, name: string, town: string) => send<number>('add_center', { program, name, town }),
    setCenter: (program: number, center: number, active: boolean) => send('set_center', { program, center, active }),
    setMember: (program: number, member: string, active: boolean) => send('set_member', { program, by: me, member, active }),

    registerCenter: (program: number, name: string, town: string) => send<number>('register_center', { program, manager: me, name, town }),
    joinCenter: (program: number, center: number, role: 'Manager' | 'Clerk') =>
      send('join_center', { program, center, who: me, role: { tag: role, values: undefined } }),
    registerAgent: (program: number, name: string) => send('register_agent', { program, agent: me, name }),

    setOffered: (program: number, vaccines: string[]) => send('set_offered', { program, manager: me, vaccines }),
    announce: (program: number, available: string[], absent: string[]) => send('announce', { program, by: me, available, absent }),
    takeCode: async (program: number, center: number, vaccines: string[], children: number, code: string) =>
      send('take_code', { program, center, vaccines, children, code_hash: await hashCode(code) }),
    markVaccinated: async (program: number, code: string) =>
      send('mark_vaccinated', { program, by: me, code_hash: await hashCode(code) }),
    markWastedTrip: async (program: number, code: string, missing: string[]) =>
      send('mark_wasted_trip', { program, by: me, code_hash: await hashCode(code), missing }),
    redeem: (program: number, code: string) =>
      send<bigint>('redeem', { program, agent: me, code: new TextEncoder().encode(normalizeCode(code)) }),
    /** Closes a slip whose time is over, known only by its public hash. */
    expireHash: (program: number, hash: string) => send('expire', { program, code_hash: Uint8Array.from(hash.match(/../g) ?? [], (b) => parseInt(b, 16)) }),
    expire: async (program: number, code: string) =>
      send('expire', { program, code_hash: await hashCode(code) }),
  }
}
export type TripClient = Awaited<ReturnType<typeof trip>>
