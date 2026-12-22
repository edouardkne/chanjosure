use soroban_sdk::{contracttype, Address, BytesN, Env, IntoVal, Map, TryFromVal, Val, Vec};

use crate::types::{Center, Code, Error, Funds, Member, Program};

/// 30 days, at about one ledger every 5 seconds. Rent is charged for every
/// byte and every day kept, and testnet's rent is high: a month is enough for
/// a stockout's record while it is used, and each use renews it.
const KEEP_LEDGERS: u32 = 30 * 17_280;
/// An entry is renewed only when it has less than a week left, not on every write.
const RENEW_BELOW: u32 = 7 * 17_280;

#[contracttype]
#[derive(Clone)]
pub enum Key {
    NextProgram,
    Program(u32),
    /// The registry: every clinic number, then one entry per clinic.
    Centers(u32),
    Center(u32, u32),
    /// Every manager, clerk and pay point, by key.
    Members(u32),
    Funds(u32),
    Code(u32, BytesN<32>),
    /// Codes given by a clinic on one UTC day.
    DayCount(u32, u32, u64),
}

/// Writes an entry and keeps it alive. The contract's own code and instance
/// are not extended here: their rent is high, and their life is extended
/// once, from outside, by whoever runs the deployment.
pub fn put<V: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &V) {
    env.storage().persistent().set(key, value);
    renew(env, key);
}

pub fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> Option<V> {
    env.storage().persistent().get(key)
}

pub fn renew(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, RENEW_BELOW, KEEP_LEDGERS);
}

pub fn next_program(env: &Env) -> u32 {
    let id = get(env, &Key::NextProgram).unwrap_or(0u32) + 1;
    put(env, &Key::NextProgram, &id);
    id
}

pub fn program(env: &Env, id: u32) -> Result<Program, Error> {
    get(env, &Key::Program(id)).ok_or(Error::NotFound)
}

pub fn center_ids(env: &Env, program: u32) -> Vec<u32> {
    get(env, &Key::Centers(program)).unwrap_or_else(|| Vec::new(env))
}

pub fn center(env: &Env, program: u32, id: u32) -> Result<Center, Error> {
    get(env, &Key::Center(program, id)).ok_or(Error::NotFound)
}

pub fn members(env: &Env, program: u32) -> Map<Address, Member> {
    get(env, &Key::Members(program)).unwrap_or_else(|| Map::new(env))
}

pub fn funds(env: &Env, program: u32) -> Funds {
    get(env, &Key::Funds(program)).unwrap_or_default()
}

pub fn code(env: &Env, program: u32, hash: &BytesN<32>) -> Result<Code, Error> {
    get(env, &Key::Code(program, hash.clone())).ok_or(Error::NotFound)
}
