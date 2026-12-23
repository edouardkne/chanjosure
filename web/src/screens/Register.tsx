import type { Keypair } from '@stellar/stellar-sdk'
import { useState } from 'react'
import { type Label, say, useTexts } from '../i18n'
import { createFunded } from '../lib/accounts'
import { attempt } from '../lib/attempt'
import { REFUND } from '../lib/config'
import { goodWebsite, website as fullAddress, type ProgramState, type Role } from '../lib/registry'
import { getProgram, trip } from '../lib/trip'
import { type Account, forgetAccount, goodPin, keepAccount, seal } from '../lib/vault'
import Alert from '../ui/Alert'
import Choice from '../ui/Choice'
import Field, { Pin } from '../ui/Field'
import Page, { onBlue } from '../ui/Page'
import PickProgram from './PickProgram'

const DAILY_CAP = 20
const FUND = 50
const NEW = 'new'

interface Props {
  /** The program people join. A donor opens a new one. */
  state?: ProgramState
  first?: Role
  /** Why the program could not be read. */
  error?: unknown
  onProgram(id: number): void
  onDone(account: Account, key: Keypair): void
  onBack(): void
}

export default function Register({ state, first, error: unreadable, onProgram, onDone, onBack }: Props) {
  const t = useTexts()
  const [role, setRole] = useState<Role | undefined>(first)
  // Came from « Open a trial program » and still opening one.
  const trial = first === 'Funder' && role === 'Funder'
  const [name, setName] = useState('')
  const [town, setTown] = useState('')
  const [donor, setDonor] = useState<'Organization' | 'Individual'>()
  const [website, setWebsite] = useState('')
  // Who you are first, then the PIN: one short step at a time.
  const [step, setStep] = useState<'details' | 'pin'>('details')
  const [clinic, setClinic] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState<Label>()
  const [error, setError] = useState<unknown>()

  const clinics = (state?.centers ?? []).filter((c) => c.access === 'Active')
  const placed = role === 'Manager' || role === 'Clerk'
  const founding = role === 'Manager' && clinic === NEW
  const named = role === 'Funder' || role === 'Agent' || founding
  const site = donor === 'Organization' ? fullAddress(website) : ''
  const described =
    Boolean(role) && (!placed || Boolean(clinic)) && (!named || Boolean(name.trim())) && (!founding || Boolean(town.trim())) && (role !== 'Funder' || (Boolean(donor) && goodWebsite(site)))
  const ready = described && goodPin(pin) && pin === again
  const choose = (next?: Role) => {
    setRole(next)
    setClinic('')
    setStep('details')
  }

  const openProgram = async (account: (program: number, programName: string) => Account, key: Keypair) => {
    const me = await trip(key)
    setBusy(['program'])
    const { value: id } = await me.createProgram(name.trim(), REFUND, DAILY_CAP, donor!, site)
    const mine = account(id, name.trim())
    keepAccount(mine)
    setBusy(['filled', FUND])
    // Without this money the program still opens: the donor can add it later.
    await me.fund(id, FUND).catch(() => {})
    return mine
  }

  const join = async (account: (program: number, programName: string) => Account, key: Keypair, program: ProgramState) => {
    const me = await trip(key)
    const mine = account(program.id, program.name)
    // Kept before sending, so a lost connection never loses an accepted request.
    keepAccount(mine)
    setBusy(['member', mine.role as 'Agent', 'Pending'])
    const run = () => {
      if (mine.role === 'Agent') return me.registerAgent(program.id, name.trim())
      if (founding) return me.registerCenter(program.id, name.trim(), town.trim())
      return me.joinCenter(program.id, Number(clinic), mine.role as 'Manager' | 'Clerk')
    }
    const landed = async () => (await getProgram(program.id)).members.some((m) => m.address === mine.address)
    try {
      await attempt(run, landed, () => {})
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Unknown outcome')) forgetAccount(mine.address)
      throw e
    }
    return mine
  }

  const send = async () => {
    if (!role || !ready || busy) return
    setError(undefined)
    setBusy(['account'])
    try {
      const key = await createFunded()
      const box = await seal(key.secret(), pin)
      const account = (program: number, programName: string): Account => ({ address: key.publicKey(), program, programName, role, box })
      onDone(role === 'Funder' ? await openProgram(account, key) : await join(account, key, state!), key)
    } catch (e) {
      setError(e)
      setBusy(undefined)
    }
  }

  const back = (
    <button type="button" className={`${onBlue} disabled:opacity-50`} disabled={Boolean(busy)} onClick={onBack}>
      {t.back}
    </button>
  )
  return (
    <Page title={trial ? t.home.trial : t.register.title} note={trial ? t.register.trialNote : role !== 'Funder' && state ? `${t.program.named(state.name, state.id)}. ${t.program.by(state.donor, state.website)}` : undefined} aside={back}>
      <form
        className="max-w-xl space-y-8"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {role ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border-2 border-box bg-ice px-4 py-3">
            <p>
              <span className="block leading-tight font-bold">{t.roles[role].name}</span>
              <span className="block">{t.roles[role].duty}</span>
            </p>
            <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => choose(undefined)}>
              {t.register.change}
            </button>
          </div>
        ) : (
          <fieldset>
            <legend className="text-2xl font-bold">{t.register.who}</legend>
            <div className="mt-3 grid gap-3">
              {(['Manager', 'Clerk', 'Agent', 'Funder'] as const).map((id) => (
                <Choice key={id} group="role" name={t.roles[id].name} note={t.roles[id].duty} checked={false} onChoose={() => choose(id)} />
              ))}
            </div>
          </fieldset>
        )}

        {role && role !== 'Funder' && !state && <PickProgram error={unreadable} onPick={onProgram} />}

        {role && (role === 'Funder' || state) && step === 'details' && (
          <div className="space-y-6">
            {role === 'Funder' && (
              <fieldset>
                <legend className="text-lg font-bold">{t.register.donorKind}</legend>
                <div className="mt-2 grid gap-3">
                  <Choice group="donor" name={t.register.organization} note={t.register.organizationNote} checked={donor === 'Organization'} onChoose={() => setDonor('Organization')} />
                  <Choice group="donor" name={t.register.individual} note={t.register.individualNote} checked={donor === 'Individual'} onChoose={() => setDonor('Individual')} />
                </div>
              </fieldset>
            )}
            {placed && (
              <label className="block font-bold">
                {t.register.clinic}
                <select value={clinic} onChange={(e) => setClinic(e.target.value)} className="mt-1 block h-13 w-full rounded-md border-2 border-slate bg-white px-2 text-lg font-normal">
                  <option value="">{t.register.pick}</option>
                  {clinics.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}, {c.town}
                    </option>
                  ))}
                  {role === 'Manager' && <option value={NEW}>{t.register.newClinic}</option>}
                </select>
                {role === 'Clerk' && !clinics.length && <span className="mt-1 block font-semibold text-gone">{t.register.noClinic}</span>}
              </label>
            )}
            {named && (
              <Field
                label={role === 'Funder' ? t.register.programName : role === 'Agent' ? t.register.agentName : t.register.clinicName}
                note={t.register.publicName}
                value={name}
                maxLength={50}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            {founding && <Field label={t.register.town} value={town} maxLength={50} onChange={(e) => setTown(e.target.value)} />}
            {role === 'Funder' && donor === 'Organization' && (
              <>
                <Field label={t.register.website} note={t.register.websiteNote} type="url" inputMode="url" value={website} maxLength={100} onChange={(e) => setWebsite(e.target.value)} />
                {!goodWebsite(site) && website.trim().length > 3 && <p className="font-semibold text-gone">{t.register.badWebsite}</p>}
              </>
            )}
            <button type="button" className="btn btn-main text-lg" disabled={!described} onClick={() => setStep('pin')}>
              {t.register.next}
            </button>
          </div>
        )}

        {role && (role === 'Funder' || state) && step === 'pin' && (
          <fieldset disabled={Boolean(busy)} className="space-y-6">
            <Pin label={t.register.pin} note={t.register.pinNote} value={pin} autoComplete="new-password" onChange={(e) => setPin(e.target.value)} />
            {pin.length === 6 && !goodPin(pin) && <p className="font-semibold text-gone">{t.register.weak}</p>}
            <Pin label={t.register.again} value={again} autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} />
            {again.length === 6 && again !== pin && <p className="font-semibold text-gone">{t.register.different}</p>}
            <Alert error={error} />
            <div className="flex flex-wrap gap-3">
              <button type="submit" className="btn btn-main text-lg" disabled={!ready}>
                {role === 'Funder' ? t.register.open : t.register.send}
              </button>
              <button type="button" className="btn text-lg" onClick={() => setStep('details')}>
                {t.register.previous}
              </button>
            </div>
            <p role="status" className="text-slate">
              {busy ? <b className="text-navy">{say(busy, t)}…</b> : t.register.time}
            </p>
          </fieldset>
        )}
      </form>
    </Page>
  )
}
