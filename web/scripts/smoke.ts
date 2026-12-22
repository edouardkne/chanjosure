/** Plays the whole story on the real test network: `npm run smoke`. */
import assert from 'node:assert/strict'
import { rpc } from '@stellar/stellar-sdk'
import { RPC_URL } from '../src/lib/config'
import { createFunded } from '../src/lib/accounts'
import { newCode } from '../src/lib/code'
import { contractErrorCode } from '../src/lib/errors'
import { expected, history } from '../src/lib/history'
import { place } from '../src/lib/registry'
import { type Done, eventReader, explorerUrl, fromStroops, getCode, getProgram, trip } from '../src/lib/trip'
import { DEFAULT_OFFERED } from '../src/lib/vaccines'

const server = new rpc.Server(RPC_URL)
const step = async <T>(label: string, run: Promise<Done<T>>): Promise<T> => {
  const { value, txHash } = await run
  // What the network charged: rent on testnet varies with its total state.
  const done = await server.getTransaction(txHash)
  const fee = done.status === 'SUCCESS' ? Number(done.resultXdr.feeCharged) / 1e7 : NaN
  console.log(`${label} (fee ${fee.toFixed(4)} XLM)\n  ${explorerUrl(txHash)}`)
  return value
}
const refused = async (code: number, run: Promise<unknown>) =>
  assert.equal(contractErrorCode(await run.then(() => new Error('accepted'), (e) => e)), code)

const keys = await Promise.all(Array.from({ length: 5 }, createFunded))
const [donorId, managerId, clerkId, agentId] = keys.map((k) => k.publicKey())
const [donor, manager, clerk, agent, parent] = await Promise.all(keys.map(trip))

const program = await step('A donor opens a program: 1 dollar per wasted trip', donor.createProgram('Smoke test', 1, 5, 'Organization', 'https://github.com/edouardkne/chanjosure'))
const where = async (id: string) => place(await getProgram(program), id)
await step('The fund receives 10 dollars', donor.fund(program, 10))

const center = await step('A manager registers a clinic', manager.registerCenter(program, 'Trial clinic', 'Trial town'))
assert.equal((await where(managerId)).status, 'waiting')
await refused(2, manager.setOffered(program, DEFAULT_OFFERED))
await refused(2, clerk.joinCenter(program, center, 'Clerk'))
await step('The donor approves the clinic', donor.setCenter(program, center, true))
await step('The manager lists the vaccines of the area', manager.setOffered(program, DEFAULT_OFFERED))
await step('A clerk asks to join', clerk.joinCenter(program, center, 'Clerk'))
await refused(2, donor.setMember(program, clerkId, true))
await step('The manager approves the clerk', manager.setMember(program, clerkId, true))
await step('An agent asks to join', agent.registerAgent(program, 'Trial agent'))
await refused(2, manager.setMember(program, agentId, true))
await step('The donor approves the agent', donor.setMember(program, agentId, true))
await refused(13, agent.joinCenter(program, center, 'Clerk'))
for (const id of [donorId, managerId, clerkId, agentId]) assert.equal((await where(id)).status, 'active')

const [a, b] = [newCode(), newCode()]
await refused(4, parent.takeCode(program, center, ['bcg'], 1, a))
await step('The clerk announces the day', clerk.announce(program, DEFAULT_OFFERED.filter((v) => v !== 'mr'), ['mr']))
await refused(12, parent.takeCode(program, center, ['bcg'], 6, a))
await step('Family A takes one slip for 3 children', parent.takeCode(program, center, ['bcg', 'opv'], 3, a))
await step('Family B takes one slip', parent.takeCode(program, center, ['bcg'], 1, b))
const read = eventReader(program)
assert.deepEqual(expected(await read(), center, Date.now()), { trips: 2, children: 4 })

await step('The donor suspends the clinic', donor.setCenter(program, center, false))
await refused(2, parent.takeCode(program, center, ['bcg'], 1, newCode()))
await step('A: everyone vaccinated, nothing to pay', clerk.markVaccinated(program, a))
await step('B: BCG is missing, the refund opens', manager.markWastedTrip(program, b, ['bcg']))
await refused(2, clerk.redeem(program, b))
assert.equal(fromStroops(await step('The agent refunds B, once', agent.redeem(program, b))), 1)
await refused(8, agent.redeem(program, b))
assert.equal((await getCode(program, a)).state, 'Vaccinated')
assert.equal((await getCode(program, b)).state, 'Paid')

// People who register at the same instant must all get through.
const crowd = await Promise.all(Array.from({ length: 3 }, createFunded))
await Promise.all(crowd.map(async (key, i) => step(`Agent ${i + 1} of 3 registers at the same time`, (await trip(key)).registerAgent(program, `Crowd ${i}`))))
// A public server can answer from one ledger behind: read again until all three show.
let state = await getProgram(program)
for (let i = 0; i < 10 && !crowd.every((key) => place(state, key.publicKey()).status === 'waiting'); i++) {
  await new Promise((done) => setTimeout(done, 2000))
  state = await getProgram(program)
}
for (const key of crowd) assert.equal(place(state, key.publicKey()).status, 'waiting')
assert.deepEqual(state.funds, { balance: 9, reserved: 0, paid: 1 })
assert.deepEqual([state.centers[0].kept, state.centers[0].broken, state.centers[0].access], [1, 1, 'Suspended'])
assert.deepEqual([state.centers[0].stock.bcg.state, state.centers[0].stock.mr.state], ['Absent', 'Absent'])
const lines = history(await read())
assert.deepEqual(lines.filter((l) => l.label[0] === 'paid').map((l) => l.label), [['paid', 1]])
assert.equal(lines.find((l) => l.label[0] === 'announced')?.by, clerkId)
console.log('\nOK: the whole story works on testnet.')
