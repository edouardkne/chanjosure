use soroban_sdk::{contracterror, contracttype, Address, Map, String, Symbol, Vec};

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    NotApproved = 2,
    InvalidAmount = 3,
    NotAvailable = 4,
    CapReached = 5,
    InsufficientFunds = 6,
    CodeTaken = 7,
    WrongState = 8,
    Expired = 9,
    NotExpired = 10,
    /// The clinic does not give this vaccine.
    NotOffered = 11,
    /// A number of children, a list or a name that makes no sense.
    InvalidRequest = 12,
    /// One key holds one role in a program.
    AlreadyMember = 13,
    RegistryFull = 14,
}

/// What a caregiver sees for one vaccine at one clinic.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Stock {
    Available,
    Absent,
    /// Never announced, or announced 24 hours ago or more.
    Unconfirmed,
    /// Not given by this clinic, so nobody should wait for it.
    NotOffered,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Program {
    pub name: String,
    pub admin: Address,
    pub token: Address,
    /// Fixed refund for one wasted trip.
    pub amount: i128,
    /// Codes one clinic can give per UTC day.
    pub daily_cap: u32,
    pub donor: Donor,
    /// An organisation's public website, or empty.
    pub website: String,
}

/// Who opened a program. A private person gives nothing that could point to them.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Donor {
    Organization,
    Individual,
}

/// Where a clinic or a member stands in a program.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Access {
    /// Asked to join. Can do nothing yet.
    Pending,
    Active,
    Suspended,
    /// Only seen in events: a refused request is erased.
    Refused,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Role {
    /// Runs a clinic: approves its clerks and lists its vaccines.
    Manager,
    /// Announces vaccines and settles codes for one clinic.
    Clerk,
    /// A pay point, such as a mobile money agent.
    Agent,
}

/// One key, one role. Never a person's name.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Member {
    pub role: Role,
    /// 0 for a pay point.
    pub center: u32,
    /// Public name of a pay point, empty for others.
    pub name: String,
    pub access: Access,
}

/// A clinic. Suspended, it makes no new promise but settles the ones it made.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Center {
    pub name: String,
    pub town: String,
    pub access: Access,
    /// The vaccines given in its area.
    pub offered: Vec<Symbol>,
    /// Last announcement for each vaccine, kept even when it is no longer offered.
    pub announced: Map<Symbol, Announcement>,
    /// Trips where every promised vaccine was there.
    pub kept: u32,
    /// Trips where one was missing.
    pub broken: u32,
}

/// A clinic as everyone sees it now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CenterView {
    pub id: u32,
    pub name: String,
    pub town: String,
    pub access: Access,
    pub offered: Vec<Symbol>,
    pub stock: Map<Symbol, StockView>,
    pub kept: u32,
    pub broken: u32,
}

/// Everything public about a program, in one call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Overview {
    pub program: Program,
    pub funds: Funds,
    pub centers: Vec<CenterView>,
    pub members: Map<Address, Member>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct StockView {
    pub state: Stock,
    /// Last announcement, or the first day of the stockout when absent.
    /// 0 if never announced.
    pub since: u64,
}

/// Last announcement made by a clinic for a vaccine.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Announcement {
    pub available: bool,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Funds {
    pub balance: i128,
    /// Part of the balance already promised to codes in progress.
    pub reserved: i128,
    /// Trips paid back so far.
    pub paid: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CodeState {
    /// Taken before the trip.
    Reserved,
    /// The child was vaccinated: nothing to pay.
    Vaccinated,
    /// The trip was wasted: a pay point can refund it.
    Claimable,
    Paid,
    Expired,
}

/// A guarantee code for one family trip: one fare, so one refund, however many
/// children travel. It is linked to a clinic and vaccines, never to a person.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Code {
    pub center: u32,
    pub vaccines: Vec<Symbol>,
    pub children: u32,
    pub state: CodeState,
    pub deadline: u64,
}
