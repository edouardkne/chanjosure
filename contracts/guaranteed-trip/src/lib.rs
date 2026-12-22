#![no_std]
mod events;
mod storage;
mod types;
pub use types::*;

use soroban_sdk::{
    contract, contractimpl, token::TokenClient, Address, Bytes, BytesN, Env, Map, String, Symbol,
    Vec,
};
use storage::Key;

/// "Available", like a code, is good for 24 hours.
const DAY: u64 = 86_400;
/// Time a caregiver has to collect a refund.
const CLAIM_WINDOW: u64 = 7 * DAY;
/// One family, one trip.
const MAX_CHILDREN: u32 = 5;
/// Keeps every list small enough for one transaction.
const MAX_VACCINES: u32 = 20;
const MAX_NAME: u32 = 60;
const MAX_WEBSITE: usize = 100;
const MAX_CENTERS: u32 = 40;
const MAX_MEMBERS: u32 = 100;
/// Requests waiting for an answer. Beyond this, new ones are turned away, so a
/// flood of them cannot fill the registry.
const MAX_WAITING: u32 = 20;

#[contract]
pub struct GuaranteedTrip;

#[contractimpl]
impl GuaranteedTrip {
    /// Opens a refund program. Its admin is the donor, who approves clinics and
    /// pay points. Names are public: never use a person's name.
    #[allow(clippy::too_many_arguments)]
    pub fn create_program(
        env: Env,
        admin: Address,
        token: Address,
        amount: i128,
        daily_cap: u32,
        name: String,
        donor: Donor,
        website: String,
    ) -> Result<u32, Error> {
        check_name(&name)?;
        check_website(donor, &website)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        admin.require_auth();
        let id = storage::next_program(&env);
        storage::put(
            &env,
            &Key::Program(id),
            &Program {
                name: name.clone(),
                admin: admin.clone(),
                token,
                amount,
                daily_cap,
                donor,
                website: website.clone(),
            },
        );
        events::Opened {
            program: id,
            admin,
            name,
            amount,
            daily_cap,
            donor,
            website,
        }
        .publish(&env);
        Ok(id)
    }

    /// The donor adds a clinic. Its manager then joins with `join_center`.
    pub fn add_center(env: Env, program: u32, name: String, town: String) -> Result<u32, Error> {
        storage::program(&env, program)?.admin.require_auth();
        new_center(&env, program, name, town, Access::Active)
    }

    /// A manager asks the donor to let a clinic in.
    pub fn register_center(
        env: Env,
        program: u32,
        manager: Address,
        name: String,
        town: String,
    ) -> Result<u32, Error> {
        let center = new_center(&env, program, name, town, Access::Pending)?;
        // The clinic itself is waiting, so its manager can do nothing yet.
        let member = Member {
            role: Role::Manager,
            center,
            name: String::from_str(&env, ""),
            access: Access::Active,
        };
        new_member(&env, program, manager, member)?;
        Ok(center)
    }

    /// Asks to manage an approved clinic, or to be one of its clerks.
    pub fn join_center(
        env: Env,
        program: u32,
        center: u32,
        who: Address,
        role: Role,
    ) -> Result<(), Error> {
        if role == Role::Agent {
            return Err(Error::InvalidRequest);
        }
        if storage::center(&env, program, center)?.access != Access::Active {
            return Err(Error::NotApproved);
        }
        let member = Member {
            role,
            center,
            name: String::from_str(&env, ""),
            access: Access::Pending,
        };
        new_member(&env, program, who, member)
    }

    /// A pay point, such as a mobile money agent, asks the donor to let it in.
    pub fn register_agent(
        env: Env,
        program: u32,
        agent: Address,
        name: String,
    ) -> Result<(), Error> {
        check_name(&name)?;
        let member = Member {
            role: Role::Agent,
            center: 0,
            name,
            access: Access::Pending,
        };
        new_member(&env, program, agent, member)
    }

    /// The donor approves, refuses, suspends or restores a clinic. Suspended, it
    /// makes no new promise, but families who hold a code keep their guarantee.
    pub fn set_center(env: Env, program: u32, center: u32, active: bool) -> Result<(), Error> {
        storage::program(&env, program)?.admin.require_auth();
        let mut entry = storage::center(&env, program, center)?;
        let refused = entry.access == Access::Pending && !active;
        entry.access = decided(entry.access, active);
        if refused {
            let mut ids = storage::center_ids(&env, program);
            if let Some(at) = ids.first_index_of(center) {
                ids.remove(at);
            }
            storage::put(&env, &Key::Centers(program), &ids);
            env.storage()
                .persistent()
                .remove(&Key::Center(program, center));
            let mut members = storage::members(&env, program);
            for (who, member) in members.iter() {
                if member.center == center {
                    members.remove(who);
                }
            }
            storage::put(&env, &Key::Members(program), &members);
        } else {
            storage::put(&env, &Key::Center(program, center), &entry);
        }
        tell_center(&env, program, center, &entry);
        Ok(())
    }

    /// Approves, refuses, suspends or restores a person. A clinic's own manager
    /// decides on its clerks; the donor decides on managers and pay points.
    pub fn set_member(
        env: Env,
        program: u32,
        by: Address,
        member: Address,
        active: bool,
    ) -> Result<(), Error> {
        let admin = storage::program(&env, program)?.admin;
        let mut members = storage::members(&env, program);
        let mut entry = members.get(member.clone()).ok_or(Error::NotFound)?;
        if entry.role == Role::Clerk {
            if manager(&env, program, &by)? != entry.center {
                return Err(Error::NotApproved);
            }
        } else if by != admin {
            return Err(Error::NotApproved);
        }
        by.require_auth();

        // One manager at a time: a new one replaces a lost phone.
        if active && entry.role == Role::Manager {
            for (who, mut other) in members.iter() {
                let current = other.role == Role::Manager && other.access == Access::Active;
                if current && other.center == entry.center && who != member {
                    other.access = Access::Suspended;
                    tell_member(&env, program, &who, &other);
                    members.set(who, other);
                }
            }
        }
        let refused = entry.access == Access::Pending && !active;
        entry.access = decided(entry.access, active);
        if refused {
            members.remove(member.clone());
        } else {
            members.set(member.clone(), entry.clone());
        }
        storage::put(&env, &Key::Members(program), &members);
        tell_member(&env, program, &member, &entry);
        Ok(())
    }

    /// Changes how many codes each clinic can give per UTC day.
    pub fn set_daily_cap(env: Env, program: u32, daily_cap: u32) -> Result<(), Error> {
        let mut entry = storage::program(&env, program)?;
        entry.admin.require_auth();
        entry.daily_cap = daily_cap;
        storage::put(&env, &Key::Program(program), &entry);
        events::CapChanged { program, daily_cap }.publish(&env);
        Ok(())
    }

    /// Everything public about a program, in one call.
    pub fn overview(env: Env, program: u32) -> Result<Overview, Error> {
        let mut centers = Vec::new(&env);
        for id in storage::center_ids(&env, program) {
            centers.push_back(Self::center(env.clone(), program, id)?);
        }
        Ok(Overview {
            program: storage::program(&env, program)?,
            funds: storage::funds(&env, program),
            centers,
            members: storage::members(&env, program),
        })
    }

    pub fn center(env: Env, program: u32, center: u32) -> Result<CenterView, Error> {
        let entry = storage::center(&env, program, center)?;
        let mut stock = Map::new(&env);
        for vaccine in entry.offered.iter() {
            stock.set(vaccine.clone(), stock_of(&env, &entry, &vaccine));
        }
        let Center {
            name,
            town,
            access,
            offered,
            kept,
            broken,
            ..
        } = entry;
        Ok(CenterView {
            id: center,
            name,
            town,
            access,
            offered,
            stock,
            kept,
            broken,
        })
    }

    /// The manager lists the vaccines given in the area. Past announcements are
    /// kept, so taking a vaccine off the list does not erase a stockout.
    pub fn set_offered(
        env: Env,
        program: u32,
        manager: Address,
        vaccines: Vec<Symbol>,
    ) -> Result<(), Error> {
        let center = self::manager(&env, program, &manager)?;
        manager.require_auth();
        check_list(&vaccines)?;
        let mut entry = storage::center(&env, program, center)?;
        entry.offered = vaccines.clone();
        storage::put(&env, &Key::Center(program, center), &entry);
        events::OfferedChanged {
            program,
            center,
            vaccines,
        }
        .publish(&env);
        Ok(())
    }

    /// The clinic's announcement for the day, in one signature.
    pub fn announce(
        env: Env,
        program: u32,
        by: Address,
        available: Vec<Symbol>,
        absent: Vec<Symbol>,
    ) -> Result<(), Error> {
        let (center, mut entry) = desk(&env, program, &by)?;
        if entry.access != Access::Active {
            return Err(Error::NotApproved);
        }
        for (list, here) in [(available, true), (absent, false)] {
            check_list(&list)?;
            for vaccine in list {
                if !entry.offered.contains(&vaccine) {
                    return Err(Error::NotOffered);
                }
                record_stock(&env, program, center, &mut entry, &by, vaccine, here);
            }
        }
        storage::put(&env, &Key::Center(program, center), &entry);
        Ok(())
    }

    /// "Available" is good for 24 hours. "Absent" lasts until the vaccine is
    /// back, so a clinic has nothing to repeat during a long stockout.
    pub fn stock(env: Env, program: u32, center: u32, vaccine: Symbol) -> Result<StockView, Error> {
        Ok(stock_of(
            &env,
            &storage::center(&env, program, center)?,
            &vaccine,
        ))
    }

    /// Adds money to the program. Anyone can be a donor.
    pub fn fund(env: Env, program: u32, from: Address, amount: i128) -> Result<(), Error> {
        let token = storage::program(&env, program)?.token;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        from.require_auth();
        TokenClient::new(&env, &token).transfer(&from, env.current_contract_address(), &amount);
        let mut funds = storage::funds(&env, program);
        funds.balance += amount;
        storage::put(&env, &Key::Funds(program), &funds);
        events::Funded {
            program,
            from,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Takes one guarantee code for a family trip, with every vaccine it counts
    /// on. Only the code's SHA-256 hash is published, and the caregiver signs
    /// nothing.
    pub fn take_code(
        env: Env,
        program: u32,
        center: u32,
        vaccines: Vec<Symbol>,
        children: u32,
        code_hash: BytesN<32>,
    ) -> Result<(), Error> {
        let Program {
            amount, daily_cap, ..
        } = storage::program(&env, program)?;
        if storage::code(&env, program, &code_hash).is_ok() {
            return Err(Error::CodeTaken);
        }
        check_list(&vaccines)?;
        if vaccines.is_empty() || !(1..=MAX_CHILDREN).contains(&children) {
            return Err(Error::InvalidRequest);
        }
        let entry = storage::center(&env, program, center)?;
        if entry.access != Access::Active {
            return Err(Error::NotApproved);
        }
        for vaccine in vaccines.iter() {
            if stock_of(&env, &entry, &vaccine).state != Stock::Available {
                return Err(Error::NotAvailable);
            }
        }
        let now = env.ledger().timestamp();
        let day_key = Key::DayCount(program, center, now / DAY);
        let given: u32 = storage::get(&env, &day_key).unwrap_or(0);
        if given >= daily_cap {
            return Err(Error::CapReached);
        }
        let mut funds = storage::funds(&env, program);
        if funds.balance - funds.reserved < amount {
            return Err(Error::InsufficientFunds);
        }

        funds.reserved += amount;
        storage::put(&env, &Key::Funds(program), &funds);
        storage::put(&env, &day_key, &(given + 1));
        let code = Code {
            center,
            vaccines: vaccines.clone(),
            children,
            state: CodeState::Reserved,
            deadline: now + DAY,
        };
        storage::put(&env, &Key::Code(program, code_hash.clone()), &code);
        events::Taken {
            program,
            center,
            code_hash,
            vaccines,
            children,
        }
        .publish(&env);
        Ok(())
    }

    pub fn funds(env: Env, program: u32) -> Result<Funds, Error> {
        storage::program(&env, program)?;
        Ok(storage::funds(&env, program))
    }

    pub fn code(env: Env, program: u32, code_hash: BytesN<32>) -> Result<Code, Error> {
        storage::code(&env, program, &code_hash)
    }

    /// Every vaccine was there: the code closes and nothing is paid.
    pub fn mark_vaccinated(
        env: Env,
        program: u32,
        by: Address,
        code_hash: BytesN<32>,
    ) -> Result<(), Error> {
        let (center, mut entry, mut code) = open_code(&env, program, &by, &code_hash)?;
        code.state = CodeState::Vaccinated;
        storage::put(&env, &Key::Code(program, code_hash.clone()), &code);
        release(&env, program, storage::program(&env, program)?.amount);
        entry.kept += 1;
        storage::put(&env, &Key::Center(program, center), &entry);
        events::Kept {
            program,
            center,
            by,
            code_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// A promised vaccine is missing, so the family must travel again. The refund
    /// opens for 7 days and the missing vaccines become absent for everyone.
    pub fn mark_wasted_trip(
        env: Env,
        program: u32,
        by: Address,
        code_hash: BytesN<32>,
        missing: Vec<Symbol>,
    ) -> Result<(), Error> {
        let (center, mut entry, mut code) = open_code(&env, program, &by, &code_hash)?;
        check_list(&missing)?;
        if missing.is_empty() || missing.iter().any(|v| !code.vaccines.contains(&v)) {
            return Err(Error::InvalidRequest);
        }
        code.state = CodeState::Claimable;
        code.deadline = env.ledger().timestamp() + CLAIM_WINDOW;
        storage::put(&env, &Key::Code(program, code_hash.clone()), &code);
        events::Wasted {
            program,
            center,
            by: by.clone(),
            code_hash,
            missing: missing.clone(),
        }
        .publish(&env);
        for vaccine in missing {
            record_stock(&env, program, center, &mut entry, &by, vaccine, false);
        }
        entry.broken += 1;
        storage::put(&env, &Key::Center(program, center), &entry);
        Ok(())
    }

    /// The pay point types the caregiver's code and receives the refund it
    /// hands over in cash.
    pub fn redeem(env: Env, program: u32, agent: Address, code: Bytes) -> Result<i128, Error> {
        let member = active_member(&env, program, &agent)?;
        if member.role != Role::Agent {
            return Err(Error::NotApproved);
        }
        agent.require_auth();
        let code_hash = env.crypto().sha256(&code).to_bytes();
        let mut entry = storage::code(&env, program, &code_hash)?;
        if entry.state != CodeState::Claimable {
            return Err(Error::WrongState);
        }
        if env.ledger().timestamp() >= entry.deadline {
            return Err(Error::Expired);
        }
        entry.state = CodeState::Paid;
        storage::put(&env, &Key::Code(program, code_hash.clone()), &entry);
        let Program { token, amount, .. } = storage::program(&env, program)?;
        let mut funds = storage::funds(&env, program);
        funds.balance -= amount;
        funds.reserved -= amount;
        funds.paid += 1;
        storage::put(&env, &Key::Funds(program), &funds);
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &agent, &amount);
        events::Paid {
            program,
            agent,
            code_hash,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    /// Frees the money of a code nobody used in time. Anyone can call it.
    pub fn expire(env: Env, program: u32, code_hash: BytesN<32>) -> Result<(), Error> {
        let mut code = storage::code(&env, program, &code_hash)?;
        if !matches!(code.state, CodeState::Reserved | CodeState::Claimable) {
            return Err(Error::WrongState);
        }
        if env.ledger().timestamp() < code.deadline {
            return Err(Error::NotExpired);
        }
        code.state = CodeState::Expired;
        storage::put(&env, &Key::Code(program, code_hash.clone()), &code);
        release(&env, program, storage::program(&env, program)?.amount);
        events::CodeExpired { program, code_hash }.publish(&env);
        Ok(())
    }
}

/// A short list where each vaccine is named once.
fn check_list(vaccines: &Vec<Symbol>) -> Result<(), Error> {
    let repeated = || {
        vaccines
            .iter()
            .enumerate()
            .any(|(i, v)| vaccines.first_index_of(&v) != Some(i as u32))
    };
    if vaccines.len() > MAX_VACCINES || repeated() {
        return Err(Error::InvalidRequest);
    }
    Ok(())
}

fn check_name(name: &String) -> Result<(), Error> {
    if (1..=MAX_NAME).contains(&name.len()) {
        Ok(())
    } else {
        Err(Error::InvalidRequest)
    }
}

/// Empty, or an organisation's `https://` address without spaces.
fn check_website(donor: Donor, website: &String) -> Result<(), Error> {
    let len = website.len() as usize;
    if len == 0 {
        return Ok(());
    }
    const PREFIX: &[u8] = b"https://";
    if donor != Donor::Organization || len <= PREFIX.len() || len > MAX_WEBSITE {
        return Err(Error::InvalidRequest);
    }
    let mut bytes = [0u8; MAX_WEBSITE];
    website.copy_into_slice(&mut bytes[..len]);
    let text = &bytes[..len];
    if !text.starts_with(PREFIX)
        || text
            .iter()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
    {
        return Err(Error::InvalidRequest);
    }
    Ok(())
}

/// What a yes or a no means depends on whether the request was already accepted.
fn decided(now: Access, active: bool) -> Access {
    match (active, now) {
        (true, _) => Access::Active,
        (false, Access::Pending) => Access::Refused,
        (false, _) => Access::Suspended,
    }
}

fn new_center(
    env: &Env,
    program: u32,
    name: String,
    town: String,
    access: Access,
) -> Result<u32, Error> {
    storage::program(env, program)?;
    check_name(&name)?;
    check_name(&town)?;
    let mut ids = storage::center_ids(env, program);
    if access == Access::Pending {
        let mut waiting = 0;
        for id in ids.iter() {
            if storage::center(env, program, id)?.access == Access::Pending {
                waiting += 1;
            }
        }
        if waiting >= MAX_WAITING {
            return Err(Error::RegistryFull);
        }
    }
    if ids.len() >= MAX_CENTERS {
        return Err(Error::RegistryFull);
    }
    // Numbers only grow, so a refused clinic's number is not given again while
    // a later one exists.
    let id = ids.last().unwrap_or(0) + 1;
    ids.push_back(id);
    storage::put(env, &Key::Centers(program), &ids);
    let entry = Center {
        name,
        town,
        access,
        offered: Vec::new(env),
        announced: Map::new(env),
        kept: 0,
        broken: 0,
    };
    storage::put(env, &Key::Center(program, id), &entry);
    tell_center(env, program, id, &entry);
    Ok(id)
}

fn new_member(env: &Env, program: u32, who: Address, member: Member) -> Result<(), Error> {
    let admin = storage::program(env, program)?.admin;
    let mut members = storage::members(env, program);
    if who == admin || members.contains_key(who.clone()) {
        return Err(Error::AlreadyMember);
    }
    let waiting = members
        .values()
        .iter()
        .filter(|m| m.access == Access::Pending)
        .count();
    if waiting >= MAX_WAITING as usize || members.len() >= MAX_MEMBERS {
        return Err(Error::RegistryFull);
    }
    who.require_auth();
    tell_member(env, program, &who, &member);
    members.set(who, member);
    storage::put(env, &Key::Members(program), &members);
    Ok(())
}

fn tell_center(env: &Env, program: u32, center: u32, entry: &Center) {
    events::CenterChanged {
        program,
        center,
        name: entry.name.clone(),
        access: entry.access,
    }
    .publish(env);
}

fn tell_member(env: &Env, program: u32, member: &Address, entry: &Member) {
    events::MemberChanged {
        program,
        member: member.clone(),
        role: entry.role,
        center: entry.center,
        access: entry.access,
    }
    .publish(env);
}

fn active_member(env: &Env, program: u32, who: &Address) -> Result<Member, Error> {
    let member = storage::members(env, program)
        .get(who.clone())
        .ok_or(Error::NotApproved)?;
    if member.access != Access::Active {
        return Err(Error::NotApproved);
    }
    // Daily work only reads these; without this they would leave the ledger
    // after 30 calm days and take every clinic and member with them.
    storage::renew(env, &Key::Members(program));
    storage::renew(env, &Key::Program(program));
    if storage::get::<Vec<u32>>(env, &Key::Centers(program)).is_some() {
        storage::renew(env, &Key::Centers(program));
    }
    Ok(member)
}

/// The approved clinic this person runs.
fn manager(env: &Env, program: u32, who: &Address) -> Result<u32, Error> {
    let member = active_member(env, program, who)?;
    let running = member.role == Role::Manager
        && storage::center(env, program, member.center)?.access == Access::Active;
    if running {
        Ok(member.center)
    } else {
        Err(Error::NotApproved)
    }
}

/// The clinic this clerk or manager works for, after checking the signature.
fn desk(env: &Env, program: u32, by: &Address) -> Result<(u32, Center), Error> {
    let member = active_member(env, program, by)?;
    if member.role == Role::Agent {
        return Err(Error::NotApproved);
    }
    by.require_auth();
    Ok((member.center, storage::center(env, program, member.center)?))
}

/// A code this desk can still settle: its clinic's own, not settled yet, less than 24 hours old.
fn open_code(
    env: &Env,
    program: u32,
    by: &Address,
    hash: &BytesN<32>,
) -> Result<(u32, Center, Code), Error> {
    let (center, entry) = desk(env, program, by)?;
    let code = storage::code(env, program, hash)?;
    if code.center != center {
        return Err(Error::NotApproved);
    }
    if code.state != CodeState::Reserved {
        return Err(Error::WrongState);
    }
    if env.ledger().timestamp() >= code.deadline {
        return Err(Error::Expired);
    }
    Ok((center, entry, code))
}

fn stock_of(env: &Env, center: &Center, vaccine: &Symbol) -> StockView {
    let (state, since) = if !center.offered.contains(vaccine) {
        (Stock::NotOffered, 0)
    } else {
        match center.announced.get(vaccine.clone()) {
            None => (Stock::Unconfirmed, 0),
            Some(a) if !a.available => (Stock::Absent, a.at),
            Some(a) if center.access == Access::Active && env.ledger().timestamp() < a.at + DAY => {
                (Stock::Available, a.at)
            }
            Some(a) => (Stock::Unconfirmed, a.at),
        }
    };
    StockView { state, since }
}

fn release(env: &Env, program: u32, amount: i128) {
    let mut funds = storage::funds(env, program);
    funds.reserved -= amount;
    storage::put(env, &Key::Funds(program), &funds);
}

fn record_stock(
    env: &Env,
    program: u32,
    center: u32,
    entry: &mut Center,
    by: &Address,
    vaccine: Symbol,
    available: bool,
) {
    let at = match entry.announced.get(vaccine.clone()) {
        // A stockout is dated from its first day.
        Some(last) if !last.available && !available => last.at,
        _ => env.ledger().timestamp(),
    };
    entry
        .announced
        .set(vaccine.clone(), Announcement { available, at });
    events::StockChanged {
        program,
        center,
        by: by.clone(),
        vaccine,
        available,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
