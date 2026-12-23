import { describe, expect, it } from 'vitest'
import { checkCode, goodWebsite, place, website, type ProgramState } from './registry'

const state = (over: Partial<ProgramState> = {}): ProgramState => ({
  id: 7, name: 'P', admin: 'GDONOR', donor: 'Individual', website: '', amount: 1, dailyCap: 20, funds: { balance: 50, reserved: 0, paid: 0 },
  centers: [
    { id: 1, name: 'A', town: 'X', access: 'Active', offered: [], stock: {}, kept: 0, broken: 0 },
    { id: 2, name: 'B', town: 'X', access: 'Pending', offered: [], stock: {}, kept: 0, broken: 0 },
  ],
  members: [
    { address: 'GM1', role: 'Manager', center: 1, name: '', access: 'Active' },
    { address: 'GM2', role: 'Manager', center: 2, name: '', access: 'Active' },
    { address: 'GC1', role: 'Clerk', center: 1, name: '', access: 'Pending' },
    { address: 'GA1', role: 'Agent', center: 0, name: 'Point', access: 'Suspended' },
  ],
  ...over,
})

describe('place', () => {
  it('gives each key its own space and no other', () => {
    expect(place(state(), 'GDONOR')).toEqual({ role: 'Funder', status: 'active' })
    expect(place(state(), 'GM1')).toMatchObject({ role: 'Manager', status: 'active', center: { id: 1 } })
    expect(place(state(), 'GC1')).toMatchObject({ role: 'Clerk', status: 'waiting' })
    expect(place(state(), 'GA1')).toMatchObject({ role: 'Agent', status: 'suspended' })
  })
  it('keeps a manager waiting as long as the clinic waits', () => {
    expect(place(state(), 'GM2').status).toBe('waiting')
  })
  it('knows nothing about a stranger or a refused request', () => {
    expect(place(state(), 'GOTHER')).toEqual({ role: undefined, status: 'unknown' })
  })
})

it('makes a check code two people can compare on the phone', () => {
  expect(checkCode('GABCDEFGHIJKLMNOPQRSTUVWXYZ')).toBe('STUV-WXYZ')
})

describe('goodWebsite', () => {
  it('accepts nothing, or a secure address without spaces', () => {
    expect(goodWebsite('')).toBe(true)
    expect(goodWebsite('https://example.org/vaccines')).toBe(true)
    for (const bad of ['http://example.org', 'https://', 'https://exa mple.org', 'example.org', `https://${'a'.repeat(100)}.org`]) expect(goodWebsite(bad)).toBe(false)
  })
})

describe('website', () => {
  it('adds the secure prefix people leave out', () => {
    expect(website(' www.monsite.org ')).toBe('https://www.monsite.org')
    expect(website('monsite.org')).toBe('https://monsite.org')
    expect(website('https://monsite.org')).toBe('https://monsite.org')
    expect(website('')).toBe('')
    // An insecure address is not quietly turned into another one.
    expect(website('http://monsite.org')).toBe('http://monsite.org')
  })
})
