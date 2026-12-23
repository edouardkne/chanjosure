import type { StockInfo } from './trip'

export type Access = 'Pending' | 'Active' | 'Suspended' | 'Refused'
/** The three roles a donor or a manager gives. */
export type MemberRole = 'Manager' | 'Clerk' | 'Agent'
export type Role = 'Funder' | MemberRole

export interface Center {
  id: number
  name: string
  town: string
  access: Access
  offered: string[]
  stock: Record<string, StockInfo>
  kept: number
  broken: number
}
export interface Member {
  address: string
  role: MemberRole
  /** 0 for a pay point. */
  center: number
  name: string
  access: Access
}
/** Everything public about a program. Amounts in dollars: 1 test XLM stands for 1 dollar. */
export interface ProgramState {
  id: number
  name: string
  admin: string
  donor: 'Organization' | 'Individual'
  /** An organisation's public website, or empty. */
  website: string
  amount: number
  dailyCap: number
  funds: { balance: number; reserved: number; paid: number }
  centers: Center[]
  members: Member[]
}

export interface Place {
  role?: Role
  status: 'active' | 'waiting' | 'suspended' | 'unknown'
  center?: Center
}

/** The one space a key opens. The contract applies the same rule to every action. */
export function place(state: ProgramState, address: string): Place {
  if (state.admin === address) return { role: 'Funder', status: 'active' }
  const member = state.members.find((m) => m.address === address)
  if (!member) return { role: undefined, status: 'unknown' }
  const { role, access } = member
  const center = state.centers.find((c) => c.id === member.center)
  const waiting = access === 'Pending' || center?.access === 'Pending'
  return { role, status: waiting ? 'waiting' : access === 'Active' ? 'active' : 'suspended', center }
}

/** The end of a key, short enough to read aloud and compare before approving someone. */
export const checkCode = (address: string): string => `${address.slice(-8, -4)}-${address.slice(-4)}`

/** Empty, or an `https://` address without spaces, as the contract accepts it. */
export const goodWebsite = (site: string): boolean =>
  !site || (site.length > 8 && site.length <= 100 && site.startsWith('https://') && !/[\s\x00-\x1f]/.test(site))

/** The address as typed, with the `https://` most people leave out. */
export const website = (typed: string): string => {
  const site = typed.trim()
  return !site || site.includes('://') ? site : `https://${site}`
}
