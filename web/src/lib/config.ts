/** Public testnet values. There is no secret in this file. */
const DEPLOYED = 'CD6IOPNJWRPS2LYBJ3JKBF522W6QS2IUAFMBCKHG76FG4NI7LSX4RYDI'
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
