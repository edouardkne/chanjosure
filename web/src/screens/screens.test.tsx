// @vitest-environment jsdom
import { Keypair } from '@stellar/stellar-sdk'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import type { ChainEvent } from '../lib/history'
import { type Center, checkCode, type Member, type ProgramState } from '../lib/registry'
import * as chain from '../lib/trip'
import type { CodeInfo } from '../lib/trip'
import { keepAccount, seal } from '../lib/vault'
import Family from './Family'
import Register from './Register'
import Space from './Space'

vi.mock('../lib/accounts', () => ({ createFunded: async () => Keypair.random() }))
vi.mock('../lib/trip', async (real) => ({ ...(await real<typeof chain>()), getProgram: vi.fn(), getCode: vi.fn(), codeState: vi.fn(), trip: vi.fn(), eventReader: vi.fn(() => async () => []) }))

const CODE = '7K3QX-9MZ4T'
const [donor, manager, clerk, agent, stranger] = Array.from({ length: 5 }, () => Keypair.random())
const ok = () => Promise.resolve({ value: 1, txHash: 'abc' })
const client = new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, { get: (o, k: string) => (k === 'then' ? undefined : (o[k] ??= vi.fn(ok))) })

const center = (over: Partial<Center> = {}): Center => ({
  id: 1, name: 'Clinic A', town: 'Town', access: 'Active', offered: ['bcg', 'opv', 'mr', 'cholera'], kept: 1, broken: 2,
  stock: {
    bcg: { state: 'Available', since: Date.now() },
    opv: { state: 'Absent', since: Date.now() - 21 * 86_400_000 },
    mr: { state: 'Unconfirmed', since: 0 },
    cholera: { state: 'Available', since: Date.now() },
  },
  ...over,
})
const member = (key: Keypair, role: Member['role'], over: Partial<Member> = {}): Member => ({ address: key.publicKey(), role, center: role === 'Agent' ? 0 : 1, name: role === 'Agent' ? 'Point A' : '', access: 'Active', ...over })
const program = (over: Partial<ProgramState> = {}): ProgramState => ({
  id: 7, name: 'Program', admin: donor.publicKey(), donor: 'Individual', website: '', amount: 1, dailyCap: 20, funds: { balance: 49, reserved: 1, paid: 1 },
  centers: [center()], members: [member(manager, 'Manager'), member(clerk, 'Clerk'), member(agent, 'Agent')], ...over,
})
const slip = (over: Partial<CodeInfo> = {}): CodeInfo => ({ center: 1, vaccines: ['bcg', 'cholera'], children: 3, state: 'Reserved', deadline: Date.now() + 1e6, ...over })

const button = (name: RegExp | string) => screen.queryByRole('button', { name }) as HTMLButtonElement | null
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }))
const tick = (name: RegExp | string) => fireEvent.click(screen.getByRole('checkbox', { name }))
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const enter = (me: Keypair, state = program(), events: ChainEvent[] = []) =>
  render(<Space state={state} events={events} me={me} trial={false} refresh={async () => {}} onOut={vi.fn()} onForget={vi.fn()} />)
const openSlip = async (info: CodeInfo) => {
  vi.mocked(chain.getCode).mockResolvedValue(info)
  type(/code on the slip/i, '7k3qx 9mz4t')
  press('Open the slip')
  await waitFor(() => expect(chain.getCode).toHaveBeenCalled())
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  location.hash = ''
  vi.stubGlobal('scrollTo', vi.fn(() => Promise.resolve()))
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.mocked(chain.trip).mockResolvedValue(client as unknown as chain.TripClient)
  vi.mocked(chain.getProgram).mockResolvedValue(program())
  for (const key of Object.keys(client)) client[key].mockClear()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('each key opens one space', () => {
  const marks = { Funder: 'Where the money goes', Manager: 'Vaccines given in my area', Clerk: 'Today’s vaccines', Agent: 'Pay back a wasted trip' }
  it.each([
    [donor, [marks.Funder]],
    [manager, [marks.Manager, marks.Clerk]],
    [clerk, [marks.Clerk]],
    [agent, [marks.Agent]],
  ])('shows nothing of the others', (me, seen) => {
    enter(me)
    for (const mark of Object.values(marks)) expect(Boolean(screen.queryByText(mark)), mark).toBe(seen.includes(mark))
  })
  it('keeps people outside until they are approved', () => {
    enter(clerk, program({ members: [member(clerk, 'Clerk', { access: 'Pending' })] }))
    expect(screen.getByText('Your request is waiting')).toBeTruthy()
    expect(screen.getByText(/Your clinic’s manager has to approve/)).toBeTruthy()
    expect(screen.getByText(checkCode(clerk.publicKey()))).toBeTruthy()
    expect(screen.queryByText(marks.Clerk)).toBeNull()
    cleanup()
    enter(manager, program({ centers: [center({ access: 'Pending' })] }))
    expect(screen.getByText(/The donor has to approve/)).toBeTruthy()
  })
  it('shows nothing to strangers and suspended people', () => {
    enter(stranger)
    expect(screen.getByText('No access to this program')).toBeTruthy()
    cleanup()
    enter(agent, program({ members: [member(agent, 'Agent', { access: 'Suspended' })] }))
    expect(screen.getByText('Your access is suspended')).toBeTruthy()
    expect(screen.queryByText(marks.Agent)).toBeNull()
  })
})

describe('Donor', () => {
  it('compares a check code before approving a clinic or an agent', async () => {
    const state = program({
      centers: [center({ access: 'Pending', name: 'Clinic B' })],
      members: [member(manager, 'Manager'), member(agent, 'Agent', { access: 'Pending' }), member(clerk, 'Clerk', { access: 'Pending' })],
    })
    enter(donor, state)
    expect(screen.getByText(checkCode(manager.publicKey()))).toBeTruthy()
    // Clerks are the manager's business.
    expect(screen.queryByText(checkCode(clerk.publicKey()))).toBeNull()
    press('Approve Clinic B')
    await waitFor(() => expect(client.setCenter).toHaveBeenCalledWith(7, 1, true))
    await waitFor(() => expect(button('Refuse Point A')!.disabled).toBe(false))
    press('Refuse Point A')
    await waitFor(() => expect(client.setMember).toHaveBeenCalledWith(7, agent.publicKey(), false))
  })
  it('warns that a new manager replaces the current one', () => {
    enter(donor, program({ members: [member(manager, 'Manager'), member(stranger, 'Manager', { access: 'Pending' })] }))
    expect(screen.getByText(/will replace the current manager/)).toBeTruthy()
  })
  it('sees money, stockouts and broken promises, and suspends a clinic', async () => {
    const { container } = enter(donor)
    for (const text of ['$49.00', '$1.00', '1 of 3', 'Oral polio', 'Missing for 21 days', 'More than half', '1 clerk approved']) expect(container.textContent).toContain(text)
    press('Suspend Clinic A')
    await waitFor(() => expect(client.setCenter).toHaveBeenCalledWith(7, 1, false))
  })
  it('starts a new donor with the trial, which steps aside once the program lives', () => {
    const first = () => screen.getAllByRole('heading', { level: 2 })[0].textContent
    enter(donor, program({ centers: [], members: [] }))
    expect(first()).toBe('Try every role alone')
    cleanup()
    enter(donor)
    expect(first()).toBe('Requests waiting')
  })
  it('releases the money held by slips nobody used', async () => {
    const taken = { name: 'taken', subject: 1, value: { code_hash: 'ab'.repeat(32), vaccines: ['bcg'], children: 1 }, at: Date.now() - 2 * 86_400_000, txHash: 't' }
    vi.mocked(chain.eventReader).mockImplementation(() => async () => [taken])
    vi.mocked(chain.codeState).mockResolvedValue('Reserved')
    enter(donor)
    expect(await screen.findByText('1 unused slip still holds $1.00.')).toBeTruthy()
    press('Release this money')
    await waitFor(() => expect(client.expireHash).toHaveBeenCalledWith(7, 'ab'.repeat(32)))
  })
  it('still releases a slip whose events the public record has forgotten', async () => {
    const old = Date.now() - 9 * 86_400_000
    localStorage.setItem('chanjosure-held-7', JSON.stringify({ ['cd'.repeat(32)]: old, ['ef'.repeat(32)]: old }))
    vi.mocked(chain.eventReader).mockImplementation(() => async () => [])
    vi.mocked(chain.codeState).mockImplementation(async (_, hash) => (hash === 'cd'.repeat(32) ? 'Claimable' : 'Paid'))
    enter(donor)
    expect(await screen.findByText('1 unused slip still holds $1.00.')).toBeTruthy()
    expect(Object.keys(JSON.parse(localStorage.getItem('chanjosure-held-7') ?? '{}'))).toEqual(['cd'.repeat(32)])
    press('Release this money')
    await waitFor(() => expect(client.expireHash).toHaveBeenCalledWith(7, 'cd'.repeat(32)))
  })
  it('adds a clinic', async () => {
    enter(donor)
    type('Name of the clinic', ' Clinic C ')
    type('Town or health zone', 'Uvira')
    press('Add this clinic')
    await waitFor(() => expect(client.addCenter).toHaveBeenCalledWith(7, 'Clinic C', 'Uvira'))
  })
})

describe('Clinic', () => {
  it('announces the whole day at once, keeping yesterday’s stockout', async () => {
    enter(clerk)
    tick('Measles and rubella is there')
    press('Announce today’s vaccines')
    await waitFor(() => expect(client.announce).toHaveBeenCalledWith(7, ['bcg', 'cholera'], ['opv', 'mr']))
  })
  it('settles a family, or names the missing vaccine', async () => {
    enter(clerk)
    await openSlip(slip())
    expect(await screen.findByText('3 children')).toBeTruthy()
    expect(button('Open the refund')!.disabled).toBe(true)
    tick('BCG is missing')
    expect(button('Everyone vaccinated')!.disabled).toBe(true)
    press('Open the refund')
    await waitFor(() => expect(client.markWastedTrip).toHaveBeenCalledWith(7, CODE, ['bcg']))
  })
  it('refuses the slip of another clinic, and explains a settled or mistyped one', async () => {
    enter(clerk)
    await openSlip(slip({ center: 2 }))
    expect(await screen.findByText('This slip is for another clinic.')).toBeTruthy()
    await openSlip(slip({ state: 'Paid' }))
    expect(await screen.findByText('This slip was already paid back.')).toBeTruthy()
    type(/code on the slip/i, '7K3')
    press('Open the slip')
    expect((await screen.findByRole('alert')).textContent).toBe('This code is not valid. Check the 10 characters.')
  })
  it('lets the manager approve clerks', async () => {
    enter(manager, program({ members: [member(manager, 'Manager'), member(clerk, 'Clerk', { access: 'Pending' })] }))
    press(`Approve Clinic clerk ${checkCode(clerk.publicKey())}`)
    await waitFor(() => expect(client.setMember).toHaveBeenCalledWith(7, clerk.publicKey(), true))
  })
  it('lets the manager choose and add the vaccines of the area', async () => {
    enter(manager)
    tick('Malaria')
    tick('Oral polio')
    type('Add another vaccine', 'Typhoïde')
    press('Add')
    press('Save my list')
    await waitFor(() => expect(client.setOffered).toHaveBeenCalledWith(7, ['bcg', 'mr', 'cholera', 'malaria', 'typhoide']))
  })
  it('promises nothing new while suspended', () => {
    enter(clerk, program({ centers: [center({ access: 'Suspended' })] }))
    expect(button('Announce today’s vaccines')!.disabled).toBe(true)
    expect(screen.getByText(/suspended this clinic/)).toBeTruthy()
  })
})

describe('Agent', () => {
  it('pays only a slip whose refund is open', async () => {
    enter(agent)
    await openSlip(slip())
    expect(await screen.findByText(/has not opened the refund/)).toBeTruthy()
    expect(button('Pay transport')).toBeNull()
    await openSlip(slip({ state: 'Claimable' }))
    expect(await screen.findByText(/^Give \$1\.00 to the family/)).toBeTruthy()
    press('Pay transport')
    await waitFor(() => expect(client.redeem).toHaveBeenCalledWith(7, CODE))
  })
})

describe('Family', () => {
  it('chooses an approved clinic, then takes one slip for everyone', async () => {
    render(<Family state={program({ centers: [center(), center({ id: 2, name: 'Clinic B', access: 'Pending' })] })} />)
    expect(button(/Clinic B/)).toBeNull()
    press(/Clinic A/)
    press('One child more')
    press('One child more')
    type('Child 3: next appointment', 'cholera')
    expect(screen.getByText(/covers only the vaccines/)).toBeTruthy()
    vi.mocked(chain.getCode).mockResolvedValue(slip())
    press('Take my slip')
    await waitFor(() => expect(client.takeCode).toHaveBeenCalledWith(7, 1, ['bcg', 'cholera'], 3, expect.stringMatching(/^.{5}-.{5}$/)))
    expect(await screen.findByText('Your slip')).toBeTruthy()
    expect(button('Take my slip')).toBeNull()
  })
  it('stops at five children and at one', () => {
    render(<Family state={program()} />)
    press(/Clinic A/)
    expect(button('One child fewer')!.disabled).toBe(true)
    for (let i = 0; i < 4; i++) press('One child more')
    expect(button('One child more')!.disabled).toBe(true)
  })
  it('offers no slip when nothing is confirmed', () => {
    render(<Family state={program()} />)
    press(/Clinic A/)
    type(/Child 1/, 'm9')
    expect(button('Take my slip')).toBeNull()
    expect(screen.getByText(/Do not pay for transport yet/)).toBeTruthy()
  })
})

describe('Register', () => {
  const show = (state?: ProgramState) => {
    const done = vi.fn()
    render(<Register state={state} onProgram={vi.fn()} onDone={done} onBack={vi.fn()} />)
    return done
  }
  const pins = (a: string, b = a) => {
    type('Choose a 6-digit PIN', a)
    type('Type it again', b)
  }
  it('asks a clerk to choose an approved clinic, then a safe PIN', async () => {
    const done = show(program({ centers: [center(), center({ id: 2, name: 'Clinic B', access: 'Pending' })] }))
    fireEvent.click(screen.getByRole('radio', { name: /^Clinic clerk/ }))
    // Once a role is chosen, the others leave the page.
    expect(screen.queryByRole('radio', { name: /^Mobile money agent/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /Clinic B/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /not on the list/ })).toBeNull()
    expect(button('Continue')!.disabled).toBe(true)
    expect(screen.queryByLabelText('Choose a 6-digit PIN')).toBeNull()
    type('Your clinic', '1')
    press('Continue')
    pins('123456')
    expect(button('Send my request')!.disabled).toBe(true)
    pins('480213', '480214')
    expect(screen.getByText('The two PINs are not the same.')).toBeTruthy()
    pins('480213')
    press('Send my request')
    await waitFor(() => expect(client.joinCenter).toHaveBeenCalledWith(7, 1, 'Clerk'), { timeout: 5000 })
    await waitFor(() => expect(done).toHaveBeenCalled())
    const saved = localStorage.getItem('chanjosure-accounts')!
    expect(saved).toContain('"role":"Clerk"')
    expect(saved).not.toContain(done.mock.calls[0][1].secret())
  })
  it('says what a trial program is when it comes from the trial button', () => {
    render(<Register first="Funder" onProgram={vi.fn()} onDone={vi.fn()} onBack={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'Open a trial program' })).toBeTruthy()
    expect(screen.getByText(/test money/)).toBeTruthy()
  })
  it('lets a person change the role they chose', () => {
    show(program())
    fireEvent.click(screen.getByRole('radio', { name: /^Clinic clerk/ }))
    press('Change role')
    fireEvent.click(screen.getByRole('radio', { name: /^Mobile money agent/ }))
    expect(screen.getByLabelText('Name of your service point')).toBeTruthy()
  })
  it('lets a manager bring a new clinic', async () => {
    show(program())
    fireEvent.click(screen.getByRole('radio', { name: /^Clinic manager/ }))
    type('Your clinic', 'new')
    type('Name of the clinic', 'Clinic N')
    type('Town or health zone', 'Uvira')
    press('Continue')
    pins('480213')
    press('Send my request')
    await waitFor(() => expect(client.registerCenter).toHaveBeenCalledWith(7, 'Clinic N', 'Uvira'), { timeout: 5000 })
  })
  it('lets an organisation show its website, and asks nothing of a private person', async () => {
    show()
    fireEvent.click(screen.getByRole('radio', { name: /^Donor/ }))
    type('Name of your program', 'Health fund')
    expect(button('Continue')!.disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /^A private person/ }))
    expect(screen.queryByLabelText(/Website of the organisation/)).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /^An organisation/ }))
    type(/Website of the organisation/, 'http://fund.example')
    expect(button('Continue')!.disabled).toBe(true)
    type(/Website of the organisation/, 'fund.example')
    press('Continue')
    pins('480213')
    press('Open my program')
    await waitFor(() => expect(client.createProgram).toHaveBeenCalledWith('Health fund', 1, 20, 'Organization', 'https://fund.example'), { timeout: 5000 })
  })
  it('asks for a program when none is known', () => {
    show()
    fireEvent.click(screen.getByRole('radio', { name: /^Mobile money agent/ }))
    expect(screen.getByText('Which program?')).toBeTruthy()
    expect(button('Send my request')).toBeNull()
  })
})

describe('App', () => {
  it('has two doors, and no way into a role without an account', () => {
    render(<App />)
    expect(button(/^I am a caregiver/)).toBeTruthy()
    press(/^Log in/)
    expect(screen.getByText('No account on this phone yet.')).toBeTruthy()
    expect(screen.queryByLabelText('Your 6-digit PIN')).toBeNull()
  })
  it('opens an account with its PIN, and only that account', async () => {
    keepAccount({ address: agent.publicKey(), program: 7, programName: 'Program', role: 'Agent', box: await seal(agent.secret(), '480213', 1000) })
    render(<App />)
    press(/^Log in/)
    type('Your 6-digit PIN', '480214')
    press('Log in')
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong PIN. Try again.')
    type('Your 6-digit PIN', '480213')
    press('Log in')
    expect(await screen.findByText('Pay back a wasted trip')).toBeTruthy()
    expect(screen.queryByText('Where the money goes')).toBeNull()
    press('Log out')
    expect(button(/^I am a caregiver/)).toBeTruthy()
  })
})
