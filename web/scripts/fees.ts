/** Prints what one write costs on testnet, and why: `npx tsx scripts/fees.ts`. */
import { Contract, nativeToScVal, rpc, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { createFunded } from '../src/lib/accounts'
import { CONTRACT_ID, PASSPHRASE, RPC_URL, TOKEN_ID } from '../src/lib/config'

const server = new rpc.Server(RPC_URL)
const key = await createFunded()
const account = await server.getAccount(key.publicKey())
const args = [
  nativeToScVal(key.publicKey(), { type: 'address' }),
  nativeToScVal(TOKEN_ID, { type: 'address' }),
  nativeToScVal(10_000_000n, { type: 'i128' }),
  nativeToScVal(20, { type: 'u32' }),
  nativeToScVal('fees', { type: 'string' }),
]
const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase: PASSPHRASE })
  .addOperation(new Contract(CONTRACT_ID).call('create_program', ...args))
  .setTimeout(60)
  .build()
const sim = await server.simulateTransaction(tx)
if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error)
console.log('create_program: resourceFee XLM', Number(sim.minResourceFee) / 1e7)
const b = sim.transactionData
const r = { footprint: () => ({ readWrite: () => b.getReadWrite(), readOnly: () => b.getReadOnly() }) }
for (const k of r.footprint().readWrite()) console.log(' rw', k.switch().name, k.switch().name === 'contractData' ? k.contractData().durability().name : '')
for (const k of r.footprint().readOnly()) console.log(' ro', k.switch().name)
const ttl = await server.getLedgerEntries(...r.footprint().readOnly(), ...r.footprint().readWrite())
const latest = (await server.getLatestLedger()).sequence
for (const e of ttl.entries) console.log(' entry', e.key.switch().name, 'live until', e.liveUntilLedgerSeq, 'days left', e.liveUntilLedgerSeq ? Math.round((e.liveUntilLedgerSeq - latest) / 17280) : '-', 'bytes', e.val.toXDR().length)
console.log('state changes', (sim.stateChanges ?? []).length)
void xdr
