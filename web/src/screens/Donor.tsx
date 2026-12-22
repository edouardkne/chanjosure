import { useCallback, useEffect, useId, useState } from 'react'
import { type Label, useTexts, vaccineName } from '../i18n'
import { watch } from '../lib/history'
import { programLink, trialLink } from '../lib/links'
import type { Center, Member, ProgramState } from '../lib/registry'
import { createTrial, savedTrial } from '../lib/trial'
import { codeState, eventReader, getProgram, LONG_LOOK_BACK, type TripClient } from '../lib/trip'
import Field from '../ui/Field'
import { CurrencyPicker, useMoney } from '../ui/Money'
import StockTag from '../ui/StockTag'
import { Accepted, Request, Requests } from '../ui/Trust'
import type { SpaceProps } from './Space'

const TOP_UP = 50

type Send = (label: Label, run: (me: TripClient) => Promise<{ txHash: string }>, landed: (now: ProgramState) => boolean) => Promise<boolean>

export default function Donor(props: SpaceProps) {
  const { state, client, sending } = props
  const t = useTexts()
  const busy = Boolean(sending.busy)
  const { centers, members } = state
  const send: Send = (label, run, landed) => sending.act(label, async () => run(await client()), async () => landed(await getProgram(state.id)))

  const next = (active: boolean, access: string) => (active ? 'Active' : access === 'Pending' ? 'Refused' : 'Suspended')
  const setCenter = (c: Center, active: boolean) =>
    void send(['center', c.name, next(active, c.access)], (me) => me.setCenter(state.id, c.id, active), (now) => {
      const access = now.centers.find((x) => x.id === c.id)?.access
      return active ? access === 'Active' : access !== c.access
    })
  const setMember = (m: Member, active: boolean) =>
    void send(['member', m.role, next(active, m.access)], (me) => me.setMember(state.id, m.address, active), (now) => {
      const access = now.members.find((x) => x.address === m.address)?.access
      return active ? access === 'Active' : access !== m.access
    })

  const managerOf = (id: number) => members.find((m) => m.role === 'Manager' && m.center === id && m.access === 'Active')
  const newClinics = centers.filter((c) => c.access === 'Pending')
  const newPeople = members.filter((m) => m.access === 'Pending' && m.role !== 'Clerk')
  const clinics = centers.filter((c) => c.access !== 'Pending')
  // Decided once: the trial must not move, nor lose its state, while its members appear.
  const [empty] = useState(!centers.length && !members.length)
  const agents = members.filter((m) => m.role === 'Agent' && m.access !== 'Pending')

  return (
    <div className="space-y-12">
      {empty && <TrialMembers {...props} />}
      <Requests count={newClinics.length + newPeople.length}>
        {newClinics.map((c) => (
          <Request key={c.id} who={c.name} what={c.town} address={managerOf(c.id)?.address ?? ''} busy={busy} decide={(yes) => setCenter(c, yes)} />
        ))}
        {newPeople.map((m) => (
          <Request
            key={m.address}
            who={m.role === 'Agent' ? m.name : (centers.find((c) => c.id === m.center)?.name ?? '')}
            what={t.roles[m.role].name}
            note={m.role === 'Manager' && managerOf(m.center) ? t.trust.replaces : undefined}
            address={m.address}
            busy={busy}
            decide={(yes) => setMember(m, yes)}
          />
        ))}
      </Requests>

      <section>
        <h2 className="text-2xl font-bold">{t.funder.clinics}</h2>
        {!clinics.length && <p className="mt-1 text-slate">{t.funder.noClinic}</p>}
        <ul className="mt-2 divide-y divide-ice">
          {clinics.map((c) => {
            const trips = c.kept + c.broken
            const absent = c.offered.filter((v) => c.stock[v]?.state === 'Absent')
            const team = members.filter((m) => m.role === 'Clerk' && m.center === c.id && m.access === 'Active').length
            return (
              <Accepted key={c.id} name={c.name} access={c.access} busy={busy} set={(yes) => setCenter(c, yes)}>
                <p>{c.town}</p>
                <p className="mt-1">{managerOf(c.id) ? t.funder.team(team) : t.funder.noManager}</p>
                <p>
                  {t.funder.kept} <b>{trips ? t.funder.keptOf(c.kept, trips) : t.funder.noTrip}</b>
                </p>
                {c.broken > 1 && c.broken > c.kept && <p className="max-w-prose font-semibold text-gone">{t.funder.alert}</p>}
                <p className="mt-2 font-bold">{absent.length ? t.funder.missing : t.funder.noneMissing}</p>
                <ul className="mt-1 max-w-md space-y-1">
                  {absent.map((v) => (
                    <li key={v} className="border-l-8 border-gone bg-ice px-3 py-2">
                      {vaccineName(v, t)}
                      <br />
                      <StockTag stock={c.stock[v]} />
                    </li>
                  ))}
                </ul>
              </Accepted>
            )
          })}
        </ul>
        <AddClinic busy={busy} add={(name, town) => send(['added', name], (me) => me.addCenter(state.id, name, town), (now) => now.centers.length > centers.length)} />
      </section>

      <section>
        <h2 className="text-2xl font-bold">{t.funder.agents}</h2>
        {!agents.length && <p className="mt-1 text-slate">{t.funder.noAgent}</p>}
        <ul className="mt-2 divide-y divide-ice">
          {agents.map((m) => (
            <Accepted key={m.address} name={m.name} access={m.access} busy={busy} set={(yes) => setMember(m, yes)} />
          ))}
        </ul>
      </section>

      <Fund state={state} busy={busy} send={send} />
      <Share program={state.id} />
      {!empty && <TrialMembers {...props} />}

      <section>
        <h2 className="text-2xl font-bold">{t.funder.limits}</h2>
        <ul className="mt-3 max-w-prose list-disc space-y-2 pl-5 marker:text-box">
          {t.funder.limitsList.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function AddClinic({ busy, add }: { busy: boolean; add(name: string, town: string): Promise<boolean> }) {
  const t = useTexts()
  const [name, setName] = useState('')
  const [town, setTown] = useState('')
  return (
    <form
      className="mt-6 max-w-md space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await add(name.trim(), town.trim())) {
          setName('')
          setTown('')
        }
      }}
    >
      <h3 className="text-xl font-bold">{t.funder.addTitle}</h3>
      <Field label={t.register.clinicName} value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
      <Field label={t.register.town} note={t.register.publicName} value={town} maxLength={50} onChange={(e) => setTown(e.target.value)} />
      <button type="submit" className="btn" disabled={busy || !name.trim() || !town.trim()}>
        {t.funder.add}
      </button>
    </form>
  )
}

function Fund({ state: { id: program, funds, dailyCap, amount }, busy, send }: { state: ProgramState; busy: boolean; send: Send }) {
  const t = useTexts()
  const money = useMoney()
  const id = useId()
  const [cap, setCap] = useState<string>()
  const limit = Number(cap ?? dailyCap)
  const rows: [string, string][] = [
    [t.funder.balance, money(funds.balance)],
    [t.funder.reserved, money(funds.reserved)],
    [t.funder.paid, String(funds.paid)],
  ]
  return (
    <section>
      <h2 className="text-2xl font-bold">{t.funder.title}</h2>
      <CurrencyPicker />
      <dl className="mt-4 max-w-2xl divide-y divide-ice border-y border-ice">
        {rows.map(([name, value]) => (
          <div key={name} className="flex items-baseline justify-between gap-4 py-3">
            <dt>{name}</dt>
            <dd className="text-xl font-bold whitespace-nowrap">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-slate">{t.money.demo}</p>
      <Held program={program} amount={amount} busy={busy} send={send} />
      <button
        type="button"
        className="btn mt-4"
        disabled={busy}
        onClick={() => void send(['filled', TOP_UP], (me) => me.fund(program, TOP_UP), (now) => now.funds.balance > funds.balance)}
      >
        {t.funder.top}
      </button>
      <form
        className="mt-6 flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await send(['cap', limit], (me) => me.setDailyCap(program, limit), (now) => now.dailyCap === limit)) setCap(undefined)
        }}
      >
        <label htmlFor={id} className="font-bold">
          {t.funder.cap}
          <input id={id} type="number" inputMode="numeric" min={1} max={500} required value={cap ?? dailyCap} onChange={(e) => setCap(e.target.value)} className="mt-1 block h-12 w-28 rounded-md border-2 border-slate px-3 text-xl" />
        </label>
        <button type="submit" className="btn min-h-12" disabled={busy || limit === dailyCap || !Number.isInteger(limit) || limit < 1}>
          {t.funder.saveCap}
        </button>
      </form>
    </section>
  )
}

/** Slips whose time is over still hold a dollar each, until someone closes them. */
function Held({ program, amount, busy, send }: { program: number; amount: number; busy: boolean; send: Send }) {
  const t = useTexts()
  const money = useMoney()
  const [hashes, setHashes] = useState<string[]>([])
  const look = useCallback(async () => {
    const memory = `chanjosure-held-${program}`
    let seen: Record<string, number> = {}
    try {
      seen = JSON.parse(localStorage.getItem(memory) ?? '{}') ?? {}
    } catch {
      // Nothing remembered yet.
    }
    const open = watch(seen, await eventReader(program, LONG_LOOK_BACK)())
    const now = Date.now()
    const due: string[] = []
    // The chain has the last word: a slip settled while its events were forgotten is dropped.
    for (const [hash, end] of Object.entries(open)) {
      if (now < end) continue
      const state = await codeState(program, hash).catch(() => 'Unknown')
      if (state === 'Reserved' || state === 'Claimable') due.push(hash)
      else if (state !== 'Unknown') delete open[hash]
    }
    try {
      localStorage.setItem(memory, JSON.stringify(open))
    } catch {
      // Private mode: only what the public record still shows.
    }
    setHashes(due)
  }, [program])
  useEffect(() => {
    look().catch(() => {})
  }, [look])
  if (!hashes.length) return null
  const release = async () => {
    const run = async (me: TripClient) => {
      let last = { txHash: '' }
      // One slip per transaction: a slip someone else closed meanwhile is simply skipped.
      for (const hash of hashes) last = await me.expireHash(program, hash).catch(() => last)
      return last
    }
    if (await send(['released', hashes.length], run, () => true)) await look().catch(() => {})
  }
  return (
    <div className="mt-5 max-w-2xl rounded-md border-l-8 border-gone bg-ice px-4 py-3">
      <p className="font-bold">{t.funder.held(hashes.length, money(hashes.length * amount))}</p>
      <p className="mt-1">{t.funder.heldNote}</p>
      <button type="button" className="btn mt-3" disabled={busy} onClick={() => void release()}>
        {t.funder.release}
      </button>
    </div>
  )
}

function Share({ program }: { program: number }) {
  const t = useTexts()
  const [copied, setCopied] = useState(false)
  const link = programLink(location.href, program)
  return (
    <section>
      <h2 className="text-2xl font-bold">{t.funder.share}</h2>
      <p className="mt-1 max-w-prose text-slate">{t.funder.shareNote}</p>
      <p className="mt-3 font-code break-all select-all">{link}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}>
          {t.funder.copy}
        </button>
        <span role="status" className="font-semibold">
          {copied && t.funder.copied}
        </span>
      </div>
    </section>
  )
}

function TrialMembers({ state, client, sending }: SpaceProps) {
  const t = useTexts()
  const [trial, setTrial] = useState(() => savedTrial(state.id))
  const make = () => {
    const names = { clinic: t.funder.trialClinic, town: t.funder.trialTown, agent: t.funder.trialAgent }
    const run = async () => {
      setTrial(await createTrial(await client(), state.id, names))
      return { txHash: '' }
    }
    void sending.act(['trial'], run, async () => Boolean(savedTrial(state.id)))
  }
  const tab = (name: string, href: string) => (
    <a key={name} className="btn inline-flex items-center" target="_blank" rel="noreferrer" href={href}>
      {name}
      <span className="sr-only"> {t.newTab}</span>
    </a>
  )
  return (
    <section>
      <h2 className="text-2xl font-bold">{t.funder.trialTitle}</h2>
      <p className="mt-1 max-w-prose text-slate">{t.funder.trialNote}</p>
      {trial ? (
        <>
          <ol className="mt-4 max-w-prose list-decimal space-y-1 pl-5">
            {t.funder.trialSteps.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          <p className="mt-4 flex flex-wrap gap-3">
            {(['Clerk', 'Manager', 'Agent'] as const).map((role) => tab(t.funder.trialOpen(t.roles[role].name), trialLink(location.href, state.id, trial[role])))}
            {tab(t.funder.trialFamily, programLink(location.href, state.id))}
          </p>
        </>
      ) : (
        <button type="button" className="btn btn-main mt-4" disabled={Boolean(sending.busy)} onClick={make}>
          {t.funder.trialMake}
        </button>
      )}
    </section>
  )
}
