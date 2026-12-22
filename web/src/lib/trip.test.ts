import { describe, expect, it, vi } from 'vitest'
import { contractErrorCode } from './errors'
import { TOKEN_ID } from './config'
import { checkCurrency, explorerUrl, fromStroops, submit, toStroops, patiently, retry } from './trip'

const ok = <T,>(value: T) => ({ unwrap: () => value })
const sent = (status: string) => ({
  result: ok(10n),
  sendTransactionResponse: { hash: 'abc123' },
  getTransactionResponse: { status },
})

describe('submit', () => {
  it('returns the value and the transaction hash', async () => {
    const tx = { simulation: {}, signAndSend: async () => sent('SUCCESS') }
    expect(await submit(tx)).toEqual({ value: 10n, txHash: 'abc123' })
  })
  it('does not send a transaction that the contract would refuse', async () => {
    let sends = 0
    const tx = {
      simulation: { error: 'HostError: Error(Contract, #4)' },
      signAndSend: async () => (sends++, sent('SUCCESS')),
    }
    const error = await submit(tx).catch((e) => e)
    expect(contractErrorCode(error)).toBe(4)
    expect(sends).toBe(0)
  })
  it('does not report a failed transaction as done', async () => {
    const tx = { simulation: {}, signAndSend: async () => sent('FAILED') }
    await expect(submit(tx)).rejects.toThrow()
  })
})

describe('amounts', () => {
  it('converts test XLM to and from stroops', () => {
    expect(toStroops(10)).toBe(100_000_000n)
    expect(toStroops(0.5)).toBe(5_000_000n)
    expect(fromStroops(100_000_000n)).toBe(10)
  })
})

it('links to the public explorer', () => {
  expect(explorerUrl('abc123')).toBe('https://stellar.expert/explorer/testnet/tx/abc123')
})

describe('retry', () => {
  const sent = (status: string, value = 1) => ({
    signAndSend: async () => ({ result: { unwrap: () => value }, sendTransactionResponse: { hash: 'h' }, getTransactionResponse: { status } }),
  })
  it('builds the transaction again when someone else changed the registry first', async () => {
    const build = vi.fn().mockResolvedValueOnce(sent('FAILED')).mockResolvedValueOnce(sent('SUCCESS', 2))
    expect(await retry(build)).toEqual({ value: 2, txHash: 'h' })
  })
  it('never sends again when the outcome is unknown, or when the contract refuses', async () => {
    const lost = vi.fn().mockResolvedValue(sent('NOT_FOUND'))
    await expect(retry(lost)).rejects.toThrow()
    expect(lost).toHaveBeenCalledTimes(1)
    const refused = vi.fn().mockResolvedValue({ ...sent('SUCCESS'), simulation: { error: 'Error(Contract, #8)' } })
    await expect(retry(refused)).rejects.toThrow('#8')
    expect(refused).toHaveBeenCalledTimes(1)
  })
  it('gives up after three failures', async () => {
    const build = vi.fn().mockResolvedValue(sent('FAILED'))
    await expect(retry(build)).rejects.toThrow()
    expect(build).toHaveBeenCalledTimes(3)
  })
})

describe('retry after a stale read', () => {
  const refusing = (code: number) => ({ simulation: { error: `HostError: Error(Contract, #${code})` }, signAndSend: vi.fn() })
  const fine = { simulation: {}, signAndSend: async () => ({ result: { unwrap: () => 3 }, sendTransactionResponse: { hash: 'h' }, getTransactionResponse: { status: 'SUCCESS' } }) }
  it('reads again when the network does not know yet what was just recorded', async () => {
    const build = vi.fn().mockResolvedValueOnce(refusing(1)).mockResolvedValueOnce(refusing(2)).mockResolvedValueOnce(fine)
    expect(await retry(build, 3, 0)).toEqual({ value: 3, txHash: 'h' })
  })
  it('still reports a real refusal, without ever sending it', async () => {
    const tx = refusing(2)
    const build = vi.fn().mockResolvedValue(tx)
    await expect(retry(build, 3, 0)).rejects.toThrow('#2')
    expect(build).toHaveBeenCalledTimes(3)
    expect(tx.signAndSend).not.toHaveBeenCalled()
  })
  it('does not wait for refusals that no delay can change', async () => {
    const build = vi.fn().mockResolvedValue(refusing(8))
    await expect(retry(build, 3, 0)).rejects.toThrow('#8')
    expect(build).toHaveBeenCalledTimes(1)
  })
})

it('waits when the public testnet server is too busy to answer', async () => {
  const ask = vi.fn().mockRejectedValueOnce({ code: -32004, message: 'retry later' }).mockResolvedValueOnce(5)
  expect(await patiently(ask, 3, 0)).toBe(5)
  const wrong = vi.fn().mockRejectedValue(new Error('Error(Contract, #1)'))
  await expect(patiently(wrong, 3, 0)).rejects.toThrow('#1')
  expect(wrong).toHaveBeenCalledTimes(1)
})

it('waits when the public testnet server is too busy to prepare a transaction', async () => {
  const fine = { simulation: {}, signAndSend: async () => ({ result: { unwrap: () => 4 }, sendTransactionResponse: { hash: 'h' }, getTransactionResponse: { status: 'SUCCESS' } }) }
  const build = vi.fn().mockRejectedValueOnce({ code: -32004, message: 'preflight queue full; retry later' }).mockResolvedValueOnce(fine)
  expect(await retry(build, 3, 0)).toEqual({ value: 4, txHash: 'h' })
  const down = vi.fn().mockRejectedValue({ code: -32004, message: 'preflight queue full; retry later' })
  await expect(retry(down, 3, 0)).rejects.toMatchObject({ code: -32004 })
  expect(down).toHaveBeenCalledTimes(3)
})

describe('checkCurrency', () => {
  it('opens only programs that pay in the network’s own XLM', () => {
    expect(() => checkCurrency(TOKEN_ID)).not.toThrow()
    expect(() => checkCurrency('CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA')).toThrow('Unknown currency')
  })
})
