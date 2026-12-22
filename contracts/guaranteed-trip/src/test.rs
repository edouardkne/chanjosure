extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{
        storage::Instance as _, storage::Persistent as _, Address as _, Events as _, Ledger,
    },
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

const MEASLES: Symbol = symbol_short!("measles");
const BCG: Symbol = symbol_short!("bcg");
const MALARIA: Symbol = symbol_short!("malaria");
const START: u64 = 1_797_552_000; // 2026-12-18 00:00 UTC

struct Setup {
    env: Env,
    client: GuaranteedTripClient<'static>,
    program: u32,
    admin: Address,
    token: Address,
    center: u32,
    manager: Address,
    clerk: Address,
    agent: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let client = GuaranteedTripClient::new(&env, &env.register(GuaranteedTrip, ()));
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let manager = Address::generate(&env);
    let clerk = Address::generate(&env);
    let agent = Address::generate(&env);
    let text = |t: &str| String::from_str(&env, t);
    let program = client.create_program(
        &admin,
        &token,
        &10,
        &2,
        &text("Demo program"),
        &Donor::Individual,
        &text(""),
    );
    let center =
        client.register_center(&program, &manager, &text("Demo clinic"), &text("Demo town"));
    client.set_center(&program, &center, &true);
    client.join_center(&program, &center, &clerk, &Role::Clerk);
    client.set_member(&program, &manager, &clerk, &true);
    client.register_agent(&program, &agent, &text("Demo agent"));
    client.set_member(&program, &admin, &agent, &true);
    client.set_offered(&program, &manager, &vec![&env, BCG, MEASLES]);
    Setup {
        env,
        client,
        program,
        admin,
        token,
        center,
        manager,
        clerk,
        agent,
    }
}

impl Setup {
    fn text(&self, t: &str) -> String {
        String::from_str(&self.env, t)
    }
    fn access(&self, who: &Address) -> Option<Access> {
        let members = self.client.overview(&self.program).members;
        members.get(who.clone()).map(|m| m.access)
    }
    /// A second clinic, approved, with its own manager.
    fn other_center(&self) -> (u32, Address) {
        let manager = Address::generate(&self.env);
        let id = self.client.register_center(
            &self.program,
            &manager,
            &self.text("Other clinic"),
            &self.text("Other town"),
        );
        self.client.set_center(&self.program, &id, &true);
        (id, manager)
    }
    fn pay_point(&self) -> Address {
        let agent = Address::generate(&self.env);
        self.client
            .register_agent(&self.program, &agent, &self.text("Other agent"));
        self.client
            .set_member(&self.program, &self.admin, &agent, &true);
        agent
    }
    fn none(&self) -> Vec<Symbol> {
        Vec::new(&self.env)
    }
    fn only(&self, vaccine: Symbol) -> Vec<Symbol> {
        vec![&self.env, vaccine]
    }
    fn both(&self) -> Vec<Symbol> {
        vec![&self.env, BCG, MEASLES]
    }
    fn ask(&self, vaccines: &Vec<Symbol>, children: u32, n: u8) -> Result<(), Error> {
        match self.client.try_take_code(
            &self.program,
            &self.center,
            vaccines,
            &children,
            &self.hash(n),
        ) {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn announce(&self, available: bool) {
        let (here, gone) = if available {
            (self.only(MEASLES), self.none())
        } else {
            (self.none(), self.only(MEASLES))
        };
        self.client
            .announce(&self.program, &self.clerk, &here, &gone);
    }
    fn stock(&self) -> Stock {
        self.view().state
    }
    fn view(&self) -> StockView {
        self.client.stock(&self.program, &self.center, &MEASLES)
    }
    fn fund(&self, amount: i128) {
        let donor = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token).mint(&donor, &amount);
        self.client.fund(&self.program, &donor, &amount);
    }
    fn hash(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    fn take(&self, n: u8) -> Result<(), Error> {
        self.ask(&self.only(MEASLES), 1, n)
    }
    fn funds(&self) -> (i128, i128) {
        let f = self.client.funds(&self.program);
        (f.balance, f.reserved)
    }
    fn advance(&self, seconds: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + seconds);
    }
}

#[test]
fn create_program_rejects_zero_amount() {
    let s = setup();
    let result = s.client.try_create_program(
        &s.admin,
        &s.token,
        &0,
        &2,
        &s.text("Program"),
        &Donor::Individual,
        &s.text(""),
    );
    assert_eq!(result, Err(Ok(Error::InvalidAmount)));
}

#[test]
fn each_program_gets_its_own_number() {
    let s = setup();
    assert_ne!(
        s.client.create_program(
            &s.admin,
            &s.token,
            &10,
            &2,
            &s.text("Program"),
            &Donor::Individual,
            &s.text("")
        ),
        s.program
    );
}

#[test]
fn unapproved_center_cannot_confirm() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let result = s
        .client
        .try_announce(&s.program, &stranger, &s.only(MEASLES), &s.none());
    assert_eq!(result, Err(Ok(Error::NotApproved)));
}

#[test]
fn confirmed_vaccine_is_available() {
    let s = setup();
    s.announce(true);
    assert_eq!(s.stock(), Stock::Available);
}

#[test]
fn absent_vaccine_is_absent() {
    let s = setup();
    s.announce(true);
    s.announce(false);
    assert_eq!(s.stock(), Stock::Absent);
}

#[test]
fn never_confirmed_is_unconfirmed() {
    assert_eq!(setup().stock(), Stock::Unconfirmed);
}

#[test]
fn stock_at_86399s_available_at_86400s_unconfirmed() {
    let s = setup();
    s.announce(true);
    s.advance(86_399);
    assert_eq!(s.stock(), Stock::Available);
    s.advance(1);
    assert_eq!(s.stock(), Stock::Unconfirmed);
}

#[test]
fn confirm_requires_center_auth() {
    let s = setup();
    s.announce(true);
    assert_eq!(s.env.auths()[0].0, s.clerk);
}

#[test]
fn fund_moves_tokens() {
    let s = setup();
    let donor = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token).mint(&donor, &150);
    s.client.fund(&s.program, &donor, &100);
    let token = TokenClient::new(&s.env, &s.token);
    assert_eq!(token.balance(&donor), 50);
    assert_eq!(token.balance(&s.client.address), 100);
    assert_eq!(s.funds(), (100, 0));
}

#[test]
fn fund_rejects_zero() {
    let s = setup();
    assert_eq!(
        s.client.try_fund(&s.program, &s.admin, &0),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn take_code_reserves_amount() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!(s.take(1), Ok(()));
    assert_eq!(s.funds(), (100, 10));
    let code = s.client.code(&s.program, &s.hash(1));
    assert_eq!(code.state, CodeState::Reserved);
    assert_eq!(code.center, s.center);
    assert_eq!(code.deadline, START + 86_400);
}

#[test]
fn caregiver_signs_nothing() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!(s.take(1), Ok(()));
    assert!(s.env.auths().is_empty());
}

#[test]
fn no_code_when_absent() {
    let s = setup();
    s.fund(100);
    s.announce(false);
    assert_eq!(s.take(1), Err(Error::NotAvailable));
}

#[test]
fn no_code_when_unconfirmed() {
    let s = setup();
    s.fund(100);
    assert_eq!(s.take(1), Err(Error::NotAvailable));
}

#[test]
fn third_code_same_day_hits_cap() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!(s.take(1), Ok(()));
    assert_eq!(s.take(2), Ok(()));
    assert_eq!(s.take(3), Err(Error::CapReached));
}

#[test]
fn cap_resets_next_utc_day() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!((s.take(1), s.take(2)), (Ok(()), Ok(())));
    s.advance(86_400);
    s.announce(true);
    assert_eq!(s.take(3), Ok(()));
}

#[test]
fn no_code_beyond_free_funds() {
    let s = setup();
    s.fund(15);
    s.announce(true);
    assert_eq!(s.take(1), Ok(()));
    assert_eq!(s.take(2), Err(Error::InsufficientFunds));
}

#[test]
fn same_hash_twice_rejected() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!(s.take(1), Ok(()));
    let first = s.client.code(&s.program, &s.hash(1));
    s.advance(60);
    assert_eq!(s.take(1), Err(Error::CodeTaken));
    assert_eq!(s.client.code(&s.program, &s.hash(1)), first);
    assert_eq!(s.funds(), (100, 10));
}

const DAY_S: u64 = 86_400;

/// A funded program where code "7K3QX9MZ4T" was taken this morning.
struct Trip {
    s: Setup,
    code: Bytes,
    hash: BytesN<32>,
}

fn trip() -> Trip {
    let s = setup();
    s.fund(100);
    s.announce(true);
    let code = Bytes::from_slice(&s.env, b"7K3QX9MZ4T");
    let hash = s.env.crypto().sha256(&code).to_bytes();
    s.client
        .take_code(&s.program, &s.center, &s.only(MEASLES), &1, &hash);
    Trip { s, code, hash }
}

impl Trip {
    fn vaccinated(&self) {
        self.s
            .client
            .mark_vaccinated(&self.s.program, &self.s.clerk, &self.hash);
    }
    fn wasted(&self) {
        self.s.client.mark_wasted_trip(
            &self.s.program,
            &self.s.clerk,
            &self.hash,
            &self.s.only(MEASLES),
        );
    }
    fn redeem(&self) -> Result<i128, Error> {
        match self
            .s
            .client
            .try_redeem(&self.s.program, &self.s.agent, &self.code)
        {
            Ok(v) => Ok(v.unwrap()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn expire(&self) -> Result<(), Error> {
        match self.s.client.try_expire(&self.s.program, &self.hash) {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn state(&self) -> CodeState {
        self.s.client.code(&self.s.program, &self.hash).state
    }
    fn record(&self) -> (u32, u32) {
        let r = self.s.client.center(&self.s.program, &self.s.center);
        (r.kept, r.broken)
    }
}

#[test]
fn vaccinated_releases_reserve() {
    let t = trip();
    t.vaccinated();
    assert_eq!(t.s.funds(), (100, 0));
    assert_eq!(t.record(), (1, 0));
    assert_eq!(t.state(), CodeState::Vaccinated);
    assert_eq!(t.redeem(), Err(Error::WrongState));
}

#[test]
fn wasted_trip_sets_stock_absent() {
    let t = trip();
    t.wasted();
    assert_eq!(t.s.stock(), Stock::Absent);
    assert_eq!(t.record(), (0, 1));
    assert_eq!(t.s.funds(), (100, 10));
}

#[test]
fn code_taken_before_absent_still_pays() {
    let t = trip();
    t.s.announce(false);
    t.wasted();
    assert_eq!(t.redeem(), Ok(10));
}

#[test]
fn redeem_pays_agent_once() {
    let t = trip();
    t.wasted();
    assert_eq!(t.redeem(), Ok(10));
    assert_eq!(t.redeem(), Err(Error::WrongState));
    assert_eq!(
        TokenClient::new(&t.s.env, &t.s.token).balance(&t.s.agent),
        10
    );
    assert_eq!(t.s.funds(), (90, 0));
    assert_eq!(t.state(), CodeState::Paid);
}

#[test]
fn cannot_mark_twice() {
    let t = trip();
    t.vaccinated();
    let again =
        t.s.client
            .try_mark_wasted_trip(&t.s.program, &t.s.clerk, &t.hash, &t.s.only(MEASLES));
    assert_eq!(again, Err(Ok(Error::WrongState)));
    assert_eq!(t.record(), (1, 0));
}

#[test]
fn cannot_redeem_reserved_code() {
    assert_eq!(trip().redeem(), Err(Error::WrongState));
}

#[test]
fn unknown_code_is_not_found() {
    let t = trip();
    let wrong = Bytes::from_slice(&t.s.env, b"0000000000");
    let result = t.s.client.try_redeem(&t.s.program, &t.s.agent, &wrong);
    assert_eq!(result, Err(Ok(Error::NotFound)));
}

#[test]
fn unapproved_agent_rejected() {
    let t = trip();
    t.wasted();
    let stranger = Address::generate(&t.s.env);
    let result = t.s.client.try_redeem(&t.s.program, &stranger, &t.code);
    assert_eq!(result, Err(Ok(Error::NotApproved)));
}

#[test]
fn mark_after_24h_rejected() {
    let t = trip();
    t.s.advance(DAY_S);
    let result =
        t.s.client
            .try_mark_wasted_trip(&t.s.program, &t.s.clerk, &t.hash, &t.s.only(MEASLES));
    assert_eq!(result, Err(Ok(Error::Expired)));
}

#[test]
fn redeem_after_7_days_rejected() {
    let t = trip();
    t.wasted();
    t.s.advance(7 * DAY_S);
    assert_eq!(t.redeem(), Err(Error::Expired));
}

#[test]
fn redeem_just_before_7_days_pays() {
    let t = trip();
    t.wasted();
    t.s.advance(7 * DAY_S - 1);
    assert_eq!(t.redeem(), Ok(10));
}

#[test]
fn expire_before_deadline_rejected() {
    let t = trip();
    t.s.advance(DAY_S - 1);
    assert_eq!(t.expire(), Err(Error::NotExpired));
}

#[test]
fn expire_releases_reserve_once() {
    let t = trip();
    t.s.advance(DAY_S);
    assert_eq!(t.expire(), Ok(()));
    assert_eq!(t.s.funds(), (100, 0));
    assert_eq!(t.state(), CodeState::Expired);
    assert_eq!(t.expire(), Err(Error::WrongState));
}

#[test]
fn unclaimed_refund_expires_after_7_days() {
    let t = trip();
    t.wasted();
    t.s.advance(7 * DAY_S);
    assert_eq!(t.expire(), Ok(()));
    assert_eq!(t.s.funds(), (100, 0));
}

#[test]
fn every_step_is_visible_on_chain() {
    let t = trip();
    let count = || {
        t.s.env
            .events()
            .all()
            .filter_by_contract(&t.s.client.address)
            .events()
            .len()
    };
    assert_eq!(count(), 1); // taken
    t.wasted();
    assert_eq!(count(), 2); // wasted, then stock
    t.redeem().unwrap();
    assert_eq!(count(), 1); // paid
    t.s.announce(true);
    assert_eq!(count(), 1); // stock
}

#[test]
fn marking_and_paying_need_the_right_signature() {
    let t = trip();
    t.wasted();
    assert_eq!(t.s.env.auths()[0].0, t.s.clerk);
    t.redeem().unwrap();
    assert_eq!(t.s.env.auths()[0].0, t.s.agent);
}

#[test]
fn absent_lasts_until_the_vaccine_is_back() {
    let s = setup();
    s.announce(false);
    s.advance(48 * DAY_S);
    assert_eq!(s.stock(), Stock::Absent);
    s.announce(true);
    assert_eq!(s.stock(), Stock::Available);
}

#[test]
fn stockout_length_counts_from_its_first_day() {
    let s = setup();
    s.announce(false);
    s.advance(21 * DAY_S);
    s.announce(false);
    assert_eq!(s.view().since, START);
    s.announce(true);
    s.advance(DAY_S);
    s.announce(false);
    assert_eq!(s.view().since, START + 22 * DAY_S);
}

#[test]
fn second_wasted_trip_does_not_restart_the_stockout() {
    let t = trip();
    let code = t.s.hash(9);
    t.s.client
        .take_code(&t.s.program, &t.s.center, &t.s.only(MEASLES), &1, &code);
    t.wasted();
    let since = t.s.view().since;
    t.s.advance(3_600);
    t.s.client
        .mark_wasted_trip(&t.s.program, &t.s.clerk, &code, &t.s.only(MEASLES));
    assert_eq!(t.s.view().since, since);
}

#[test]
fn never_announced_has_no_date() {
    assert_eq!(
        setup().view(),
        StockView {
            state: Stock::Unconfirmed,
            since: 0
        }
    );
}

#[test]
fn a_clinic_lists_only_the_vaccines_of_its_area() {
    let s = setup();
    assert_eq!(s.client.center(&s.program, &s.center).offered, s.both());
    assert_eq!(
        s.client.stock(&s.program, &s.center, &MALARIA).state,
        Stock::NotOffered
    );
    let result = s
        .client
        .try_announce(&s.program, &s.clerk, &s.only(MALARIA), &s.none());
    assert_eq!(result, Err(Ok(Error::NotOffered)));
}

#[test]
fn one_signature_announces_the_whole_day() {
    let s = setup();
    s.client
        .announce(&s.program, &s.clerk, &s.only(BCG), &s.only(MEASLES));
    assert_eq!(s.env.auths().len(), 1);
    assert_eq!(
        s.client.stock(&s.program, &s.center, &BCG).state,
        Stock::Available
    );
    assert_eq!(s.stock(), Stock::Absent);
}

#[test]
fn removing_a_vaccine_does_not_erase_its_stockout() {
    let s = setup();
    s.announce(false);
    s.advance(DAY_S);
    s.client.set_offered(&s.program, &s.manager, &s.only(BCG));
    assert_eq!(s.stock(), Stock::NotOffered);
    s.client.set_offered(&s.program, &s.manager, &s.both());
    assert_eq!(s.view().since, START);
}

#[test]
fn a_family_takes_one_code_and_gets_one_refund() {
    let s = setup();
    s.fund(100);
    s.client
        .announce(&s.program, &s.clerk, &s.both(), &s.none());
    assert_eq!(s.ask(&s.both(), 3, 1), Ok(()));
    assert_eq!(s.funds(), (100, 10));
    let code = s.client.code(&s.program, &s.hash(1));
    assert_eq!((code.children, code.vaccines), (3, s.both()));
}

#[test]
fn a_code_covers_one_to_five_children() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    let measles = s.only(MEASLES);
    assert_eq!(s.ask(&measles, 0, 1), Err(Error::InvalidRequest));
    assert_eq!(s.ask(&measles, 6, 1), Err(Error::InvalidRequest));
    assert_eq!(s.ask(&measles, 5, 1), Ok(()));
}

#[test]
fn a_code_needs_vaccines_that_are_all_there() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    assert_eq!(s.ask(&s.none(), 1, 1), Err(Error::InvalidRequest));
    assert_eq!(s.ask(&s.both(), 1, 1), Err(Error::NotAvailable));
    assert_eq!(s.ask(&s.only(MALARIA), 1, 1), Err(Error::NotAvailable));
    assert_eq!(s.funds(), (100, 0));
}

#[test]
fn only_the_missing_vaccine_becomes_absent() {
    let s = setup();
    s.fund(100);
    s.client
        .announce(&s.program, &s.clerk, &s.both(), &s.none());
    assert_eq!(s.ask(&s.both(), 2, 1), Ok(()));
    s.client
        .mark_wasted_trip(&s.program, &s.clerk, &s.hash(1), &s.only(BCG));
    assert_eq!(
        s.client.stock(&s.program, &s.center, &BCG).state,
        Stock::Absent
    );
    assert_eq!(s.stock(), Stock::Available);
    assert_eq!(
        s.client.code(&s.program, &s.hash(1)).state,
        CodeState::Claimable
    );
}

#[test]
fn a_refund_names_a_vaccine_promised_on_the_code() {
    let t = trip();
    for missing in [t.s.none(), t.s.only(BCG), t.s.both()] {
        let result =
            t.s.client
                .try_mark_wasted_trip(&t.s.program, &t.s.clerk, &t.hash, &missing);
        assert_eq!(result, Err(Ok(Error::InvalidRequest)));
    }
    assert_eq!(t.state(), CodeState::Reserved);
}

#[test]
fn a_suspended_clinic_promises_nothing_new_but_settles_what_it_promised() {
    let t = trip();
    t.s.client.set_center(&t.s.program, &t.s.center, &false);
    assert_eq!(t.s.env.auths()[0].0, t.s.admin);
    assert_eq!(t.s.stock(), Stock::Unconfirmed);
    assert_eq!(t.s.take(2), Err(Error::NotApproved));
    let announce =
        t.s.client
            .try_announce(&t.s.program, &t.s.clerk, &t.s.only(MEASLES), &t.s.none());
    assert_eq!(announce, Err(Ok(Error::NotApproved)));
    t.wasted();
    assert_eq!(t.redeem(), Ok(10));
    t.s.client.set_center(&t.s.program, &t.s.center, &true);
    t.s.announce(true);
    assert_eq!(t.s.take(2), Ok(()));
}

#[test]
fn the_donor_changes_the_daily_limit() {
    let s = setup();
    s.fund(100);
    s.announce(true);
    s.client.set_daily_cap(&s.program, &1);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.client.overview(&s.program).program.daily_cap, 1);
    assert_eq!(s.take(1), Ok(()));
    assert_eq!(s.take(2), Err(Error::CapReached));
}

#[test]
fn programs_do_not_share_funds_nor_members() {
    let s = setup();
    s.fund(100);
    let (donor, text) = (Address::generate(&s.env), s.text("Other"));
    let other = s.client.create_program(
        &donor,
        &s.token,
        &10,
        &2,
        &text,
        &Donor::Individual,
        &s.text(""),
    );
    let id = s.client.register_center(&other, &s.manager, &text, &text);
    assert_eq!(
        s.client.try_set_offered(&other, &s.manager, &s.both()),
        Err(Ok(Error::NotApproved))
    );
    s.client.set_center(&other, &id, &true);
    assert_eq!(s.env.auths()[0].0, donor);
    s.client.set_offered(&other, &s.manager, &s.both());
    s.client
        .announce(&other, &s.manager, &s.only(MEASLES), &s.none());
    let result = s
        .client
        .try_take_code(&other, &id, &s.only(MEASLES), &1, &s.hash(1));
    assert_eq!(result, Err(Ok(Error::InsufficientFunds)));
    let clerk = s
        .client
        .try_announce(&other, &s.clerk, &s.only(MEASLES), &s.none());
    assert_eq!(clerk, Err(Ok(Error::NotApproved)));
}

#[test]
fn nothing_can_join_a_missing_program() {
    let s = setup();
    let (who, text) = (Address::generate(&s.env), s.text("Ghost"));
    assert_eq!(
        s.client.try_register_center(&999, &who, &text, &text),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(
        s.client.try_register_agent(&999, &who, &text),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(
        s.client.try_overview(&999).err().unwrap(),
        Ok(Error::NotFound)
    );
}

#[test]
fn a_clinic_waits_for_the_donor() {
    let s = setup();
    let manager = Address::generate(&s.env);
    let id = s
        .client
        .register_center(&s.program, &manager, &s.text("New"), &s.text("Town"));
    assert_eq!(s.env.auths()[0].0, manager);
    assert_eq!(s.client.center(&s.program, &id).access, Access::Pending);
    assert_eq!(
        s.client.try_set_offered(&s.program, &manager, &s.both()),
        Err(Ok(Error::NotApproved))
    );
    let clerk = Address::generate(&s.env);
    assert_eq!(
        s.client
            .try_join_center(&s.program, &id, &clerk, &Role::Clerk),
        Err(Ok(Error::NotApproved))
    );
    s.client.set_center(&s.program, &id, &true);
    assert_eq!(s.env.auths()[0].0, s.admin);
    s.client.set_offered(&s.program, &manager, &s.both());
}

#[test]
fn a_refused_request_leaves_no_trace_and_can_be_made_again() {
    let s = setup();
    let (manager, text) = (Address::generate(&s.env), s.text("New"));
    let id = s.client.register_center(&s.program, &manager, &text, &text);
    s.client.set_center(&s.program, &id, &false);
    assert_eq!(
        s.client.try_center(&s.program, &id).err().unwrap(),
        Ok(Error::NotFound)
    );
    assert_eq!(s.access(&manager), None);
    s.client.register_center(&s.program, &manager, &text, &text);

    let agent = Address::generate(&s.env);
    s.client.register_agent(&s.program, &agent, &text);
    s.client.set_member(&s.program, &s.admin, &agent, &false);
    assert_eq!(s.access(&agent), None);
}

#[test]
fn the_donor_adds_a_clinic_then_approves_its_manager() {
    let s = setup();
    let id = s
        .client
        .add_center(&s.program, &s.text("Added"), &s.text("Town"));
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.client.center(&s.program, &id).access, Access::Active);
    let manager = Address::generate(&s.env);
    s.client
        .join_center(&s.program, &id, &manager, &Role::Manager);
    assert_eq!(s.env.auths()[0].0, manager);
    let offer = || s.client.try_set_offered(&s.program, &manager, &s.both());
    assert_eq!(offer(), Err(Ok(Error::NotApproved)));
    s.client.set_member(&s.program, &s.admin, &manager, &true);
    assert_eq!(offer(), Ok(Ok(())));
}

#[test]
fn only_the_clinic_s_own_manager_approves_its_clerks() {
    let s = setup();
    let (_, other) = s.other_center();
    let clerk = Address::generate(&s.env);
    s.client
        .join_center(&s.program, &s.center, &clerk, &Role::Clerk);
    for by in [&s.admin, &other, &s.clerk, &clerk, &s.agent] {
        assert_eq!(
            s.client.try_set_member(&s.program, by, &clerk, &true),
            Err(Ok(Error::NotApproved))
        );
    }
    let announce = || {
        s.client
            .try_announce(&s.program, &clerk, &s.only(BCG), &s.none())
    };
    assert_eq!(announce(), Err(Ok(Error::NotApproved)));
    s.client.set_member(&s.program, &s.manager, &clerk, &true);
    assert_eq!(s.env.auths()[0].0, s.manager);
    assert_eq!(announce(), Ok(Ok(())));
    s.client.set_member(&s.program, &s.manager, &clerk, &false);
    assert_eq!(announce(), Err(Ok(Error::NotApproved)));
}

#[test]
fn only_the_donor_approves_managers_and_pay_points() {
    let s = setup();
    let (manager, agent) = (Address::generate(&s.env), Address::generate(&s.env));
    s.client
        .join_center(&s.program, &s.center, &manager, &Role::Manager);
    s.client
        .register_agent(&s.program, &agent, &s.text("Point"));
    for who in [&manager, &agent] {
        for by in [&s.manager, &s.clerk, who] {
            assert_eq!(
                s.client.try_set_member(&s.program, by, who, &true),
                Err(Ok(Error::NotApproved))
            );
        }
    }
}

#[test]
fn one_key_holds_one_role() {
    let s = setup();
    let text = s.text("Again");
    for who in [&s.admin, &s.manager, &s.clerk, &s.agent] {
        assert_eq!(
            s.client.try_register_agent(&s.program, who, &text),
            Err(Ok(Error::AlreadyMember))
        );
        assert_eq!(
            s.client
                .try_join_center(&s.program, &s.center, who, &Role::Clerk),
            Err(Ok(Error::AlreadyMember))
        );
        assert_eq!(
            s.client.try_register_center(&s.program, who, &text, &text),
            Err(Ok(Error::AlreadyMember))
        );
    }
}

#[test]
fn nobody_joins_a_clinic_as_a_pay_point() {
    let s = setup();
    let who = Address::generate(&s.env);
    assert_eq!(
        s.client
            .try_join_center(&s.program, &s.center, &who, &Role::Agent),
        Err(Ok(Error::InvalidRequest))
    );
}

#[test]
fn a_new_manager_replaces_a_lost_phone() {
    let s = setup();
    let new = Address::generate(&s.env);
    s.client
        .join_center(&s.program, &s.center, &new, &Role::Manager);
    s.client.set_member(&s.program, &s.admin, &new, &true);
    assert_eq!(s.access(&s.manager), Some(Access::Suspended));
    assert_eq!(
        s.client.try_set_offered(&s.program, &s.manager, &s.both()),
        Err(Ok(Error::NotApproved))
    );
    s.client.set_offered(&s.program, &new, &s.both());
    s.client.set_member(&s.program, &new, &s.clerk, &false);
    assert_eq!(s.access(&s.clerk), Some(Access::Suspended));
}

#[test]
fn a_manager_can_do_the_clerk_s_work() {
    let t = trip();
    t.s.client
        .announce(&t.s.program, &t.s.manager, &t.s.both(), &t.s.none());
    t.s.client
        .mark_vaccinated(&t.s.program, &t.s.manager, &t.hash);
    assert_eq!(t.record(), (1, 0));
}

#[test]
fn a_clerk_cannot_change_the_area_list() {
    let s = setup();
    assert_eq!(
        s.client.try_set_offered(&s.program, &s.clerk, &s.only(BCG)),
        Err(Ok(Error::NotApproved))
    );
}

#[test]
fn another_clinic_cannot_settle_a_code() {
    let t = trip();
    let (_, other) = t.s.other_center();
    let wasted =
        t.s.client
            .try_mark_wasted_trip(&t.s.program, &other, &t.hash, &t.s.only(MEASLES));
    let vaccinated =
        t.s.client
            .try_mark_vaccinated(&t.s.program, &other, &t.hash);
    assert_eq!(wasted, Err(Ok(Error::NotApproved)));
    assert_eq!(vaccinated, Err(Ok(Error::NotApproved)));
}

#[test]
fn a_suspended_pay_point_is_not_paid_but_another_can_pay() {
    let t = trip();
    t.wasted();
    let (s, agent) = (&t.s, t.s.agent.clone());
    s.client.set_member(&s.program, &s.admin, &agent, &false);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.access(&agent), Some(Access::Suspended));
    assert_eq!(t.redeem(), Err(Error::NotApproved));
    let other = s.pay_point();
    assert_eq!(s.client.redeem(&s.program, &other, &t.code), 10);
    assert_eq!(s.client.overview(&s.program).funds.paid, 1);
}

#[test]
fn clerks_and_managers_cannot_pay_refunds() {
    let t = trip();
    t.wasted();
    for who in [&t.s.clerk, &t.s.manager, &t.s.admin] {
        assert_eq!(
            t.s.client.try_redeem(&t.s.program, who, &t.code),
            Err(Ok(Error::NotApproved))
        );
    }
}

#[test]
fn strangers_cannot_be_approved() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.client
            .try_set_member(&s.program, &s.admin, &stranger, &true),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(
        s.client.try_set_center(&s.program, &99, &true),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn names_are_short_and_not_empty() {
    let s = setup();
    let who = Address::generate(&s.env);
    let long = s.text(&"x".repeat(61));
    for name in [s.text(""), long] {
        assert_eq!(
            s.client.try_register_agent(&s.program, &who, &name),
            Err(Ok(Error::InvalidRequest))
        );
        assert_eq!(
            s.client.try_add_center(&s.program, &name, &s.text("Town")),
            Err(Ok(Error::InvalidRequest))
        );
    }
}

#[test]
fn a_flood_of_requests_does_not_stop_the_donor() {
    let s = setup();
    let text = s.text("Spam");
    let ask = || {
        let who = Address::generate(&s.env);
        s.client.try_register_center(&s.program, &who, &text, &text)
    };
    for _ in 0..20 {
        assert!(ask().is_ok());
    }
    assert_eq!(ask().err().unwrap(), Ok(Error::RegistryFull));
    s.client
        .add_center(&s.program, &s.text("Real"), &s.text("Town"));
}

#[test]
fn one_call_shows_the_whole_program() {
    let t = trip();
    let o = t.s.client.overview(&t.s.program);
    assert_eq!(o.program.admin, t.s.admin);
    assert_eq!((o.funds.balance, o.funds.reserved), (100, 10));
    assert_eq!(o.centers.len(), 1);
    let center = o.centers.get(0).unwrap();
    assert_eq!(
        (center.id, center.name),
        (t.s.center, t.s.text("Demo clinic"))
    );
    assert_eq!(center.stock.get(MEASLES).unwrap().state, Stock::Available);
    assert_eq!(center.stock.get(BCG).unwrap().state, Stock::Unconfirmed);
    assert_eq!(o.members.len(), 3);
    let clerk = o.members.get(t.s.clerk.clone()).unwrap();
    assert_eq!(
        (clerk.role, clerk.center, clerk.access),
        (Role::Clerk, t.s.center, Access::Active)
    );
}

/// Rent is paid on every byte kept alive, and the contract's code is large:
/// ordinary writes must not lengthen its life, and entries are renewed rarely.
#[test]
fn writes_do_not_pay_rent_for_the_contract_code() {
    let s = setup();
    let id = s.client.address.clone();
    let instance = || {
        s.env
            .as_contract(&id, || s.env.storage().instance().get_ttl())
    };
    let before = instance();
    let seq = s.env.ledger().sequence();
    s.env.ledger().set_sequence_number(seq + 100);
    s.announce(true);
    assert_eq!(instance(), before - 100);
}

#[test]
fn an_entry_is_renewed_only_when_its_life_runs_short() {
    let s = setup();
    let id = s.client.address.clone();
    let key = storage::Key::Center(s.program, s.center);
    let ttl = || {
        s.env
            .as_contract(&id, || s.env.storage().persistent().get_ttl(&key))
    };
    let start = ttl();
    let seq = s.env.ledger().sequence();
    s.env.ledger().set_sequence_number(seq + 10 * 17_280);
    s.announce(true);
    assert_eq!(ttl(), start - 10 * 17_280);
    s.env.ledger().set_sequence_number(seq + start - 3 * 17_280);
    s.announce(true);
    assert_eq!(ttl(), 30 * 17_280);
}

#[test]
fn records_that_daily_work_only_reads_are_kept_alive_too() {
    let s = setup();
    let id = s.client.address.clone();
    let ttl = |key: &storage::Key| {
        s.env
            .as_contract(&id, || s.env.storage().persistent().get_ttl(key))
    };
    let program = storage::Key::Program(s.program);
    let members = storage::Key::Members(s.program);
    let centers = storage::Key::Centers(s.program);
    let start = ttl(&program).min(ttl(&members)).min(ttl(&centers));
    let seq = s.env.ledger().sequence();
    s.env.ledger().set_sequence_number(seq + start - 3 * 17_280);
    s.announce(true);
    assert_eq!(ttl(&program), 30 * 17_280);
    assert_eq!(ttl(&members), 30 * 17_280);
    assert_eq!(ttl(&centers), 30 * 17_280);
}

#[test]
fn an_organisation_can_show_its_public_website() {
    let s = setup();
    let site = s.text("https://example.org/vaccines");
    let id = s.client.create_program(
        &s.admin,
        &s.token,
        &10,
        &2,
        &s.text("Program"),
        &Donor::Organization,
        &site,
    );
    let program = s.client.overview(&id).program;
    assert_eq!(
        (program.donor, program.website),
        (Donor::Organization, site)
    );
    assert_eq!(
        s.client.overview(&s.program).program.donor,
        Donor::Individual
    );
}

#[test]
fn a_website_must_be_an_organisation_s_secure_address() {
    let s = setup();
    let open = |donor: Donor, site: &str| {
        s.client.try_create_program(
            &s.admin,
            &s.token,
            &10,
            &2,
            &s.text("Program"),
            &donor,
            &s.text(site),
        )
    };
    let refused = Err(Ok(Error::InvalidRequest));
    // A private person gives nothing that could point to them.
    assert_eq!(open(Donor::Individual, "https://example.org"), refused);
    assert_eq!(open(Donor::Organization, "http://example.org"), refused);
    assert_eq!(open(Donor::Organization, "https://exa mple.org"), refused);
    assert_eq!(open(Donor::Organization, "https://"), refused);
    let long = std::format!("https://{}.org", "a".repeat(100));
    assert_eq!(open(Donor::Organization, &long), refused);
    assert!(open(Donor::Organization, "").is_ok());
}
