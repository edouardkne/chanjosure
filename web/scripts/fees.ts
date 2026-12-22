/** Prints what one write costs on testnet, and why: `npx tsx scripts/fees.ts`. */
import { Keypair, rpc } from '@stellar/stellar-sdk'
import { Client, basicNodeSigner } from '@stellar/stellar-sdk/contract'
import { createFunded } from '../src/lib/accounts'
import { CONTRACT_ID, PASSPHRASE, RPC_URL, TOKEN_ID } from '../src/lib/config'

for (const id of [process.env.FRESH, CONTRACT_ID].filter(Boolean) as string[]) {
  const key: Keypair = await createFunded()
  const client = await Client.from({ contractId: id, networkPassphrase: PASSPHRASE, rpcUrl: RPC_URL, publicKey: key.publicKey(), ...basicNodeSigner(key, PASSPHRASE) })
  const tx = await (client as never as Record<string, (a: object) => Promise<{ simulation: rpc.Api.SimulateTransactionSuccessResponse }>>).create_program({ admin: key.publicKey(), token: TOKEN_ID, amount: 10_000_000n, daily_cap: 20, name: 'fees' })
  const sim = tx.simulation
  const data = sim.transactionData.build()
  const r = data.resources()
  console.log(id, 'resourceFee (XLM)', Number(sim.minResourceFee) / 1e7, 'rent-related', JSON.stringify(sim.cost), 'minResourceFee', sim.minResourceFee, 'write bytes', r.writeBytes(), 'read-write entries', r.footprint().readWrite().map((k) => k.switch().name + (k.switch().name === 'contractData' ? ':' + k.contractData().durability().name : '')).join(','), 'read-only', r.footprint().readOnly().map((k) => k.switch().name).join(','))
}
