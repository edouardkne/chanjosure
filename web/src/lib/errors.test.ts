import { describe, expect, it } from 'vitest'
import { contractErrorCode, errorMessage } from './errors'

describe('errorMessage', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('explains contract error %i', (n) => {
    const text = errorMessage(new Error(`HostError: Error(Contract, #${n})`))
    expect(text).not.toMatch(/Error|#|undefined/)
    expect(text.length).toBeGreaterThan(15)
  })
  it('gives each contract error its own text', () => {
    const texts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => errorMessage(new Error(`Error(Contract, #${n})`)))
    expect(new Set(texts).size).toBe(10)
  })
  it('keeps our own messages', () => {
    expect(errorMessage(new Error('Invalid code'))).toBe('This code is not valid. Check the 10 characters.')
    expect(errorMessage(new Error('Unknown currency'))).toBe('This program does not pay in test XLM, so ChanjoSure does not open it.')
  })
  it('never shows a raw technical message', () => {
    expect(errorMessage(new TypeError('fetch failed'))).toBe('The test network did not answer. Check your connection and try again.')
    expect(errorMessage('boom')).toBe('Something went wrong. Please try again.')
  })
})

it('finds the contract error number', () => {
  expect(contractErrorCode(new Error('HostError: Error(Contract, #8) at x'))).toBe(8)
  expect(contractErrorCode(new Error('nope'))).toBeUndefined()
})
