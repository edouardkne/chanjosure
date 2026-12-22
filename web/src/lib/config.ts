/** Public testnet values. There is no secret in this file. */
const DEPLOYED = 'CDJ7QP3SR4BHTZE6AD664Q63QEHUS2GOHTOTRUFTADDZUUDXQYCNP7RR'
/** Automated tests can point at a contract deployed for them. */
export const CONTRACT_ID: string = import.meta.env?.VITE_CONTRACT_ID || globalThis.process?.env?.VITE_CONTRACT_ID || DEPLOYED
/** Native test XLM. */
export const TOKEN_ID = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
export const RPC_URL = 'https://soroban-testnet.stellar.org'
export const FRIENDBOT_URL = 'https://friendbot.stellar.org'
export const PASSPHRASE = 'Test SDF Network ; September 2015'
/** Refund for one wasted trip: one dollar. 1 test XLM stands for 1 US dollar. */
export const REFUND = 1
/** The program families see when they come without a link. Opened by the project's donor. */
export const MAIN_PROGRAM: number | undefined = undefined
