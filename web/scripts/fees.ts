/** Prints what one write costs on testnet, and why: `npx tsx scripts/fees.ts`. */
import { Keypair, rpc, xdr } from '@stellar/stellar-sdk'
import { Client, basicNodeSigner } from '@stellar/stellar-sdk/contract'
import { createFunded } from '../src/lib/accounts'
import { CONTRACT_ID, PASSPHRASE, RPC_URL, TOKEN_ID } from '../src/lib/config'

const server = new rpc.Server(RPC_URL)
const cfg = async (id: number) =>
  (await server.getLedgerEntries(xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: id as never }))))
    .entries[0]?.val.configSetting()
const archival = await cfg(xdr.ConfigSettingId.configSettingStateArchival().value)
console.log('state archival', JSON.stringify(archival?.value(), (_, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 600))
const ledgerCost = await cfg(xdr.ConfigSettingId.configSettingContractLedgerCostV0().value)
console.log('ledger cost', JSON.stringify(ledgerCost?.value(), (_, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 900))
for (const id of [process.env.FRESH, CONTRACT_ID].filter(Boolean) as string[]) {
  const key: Keypair = await createFunded()
  const client = await Client.from({ contractId: id, networkPassphrase: PASSPHRASE, rpcUrl: RPC_URL, publicKey: key.publicKey(), ...basicNodeSigner(key, PASSPHRASE) })
  const tx = await (client as never as Record<string, (a: object) => Promise<{ simulation: rpc.Api.SimulateTransactionSuccessResponse }>>).create_program({ admin: key.publicKey(), token: TOKEN_ID, amount: 10_000_000n, daily_cap: 20, name: 'fees' })
  const sim = tx.simulation
  const data = sim.transactionData.build()
  const r = data.resources()
  console.log(id, 'minResourceFee', sim.minResourceFee, 'write bytes', r.writeBytes(), 'read-write entries', r.footprint().readWrite().map((k) => k.switch().name).join(','), 'read-only', r.footprint().readOnly().map((k) => k.switch().name).join(','))
}
