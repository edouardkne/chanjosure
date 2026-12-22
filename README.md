# ChanjoSure

**Know the vaccine is there before you travel. If the clinic's promise turns out wrong, your transport is paid back.**

*Chanjo* means "vaccine" in Swahili. Built on Stellar (Soroban, testnet) for Stellar Hacks: Full Orbit.

- **Live app:** https://edouardkne.github.io/chanjosure/ (French and English)
- **Contract (testnet):** [`CDTGOFLPNW5KXKO6AAL6G7KAIRZKTDTGTKTR7GQ7N4AOUQ4ALDKM72O2`](https://stellar.expert/explorer/testnet/contract/CDTGOFLPNW5KXKO6AAL6G7KAIRZKTDTGTKTR7GQ7N4AOUQ4ALDKM72O2)
- **Status:** working prototype on testnet. Everything below that is fictional or not built yet is listed in [What is real, what is not](#what-is-real-what-is-not).

## The problem

In eastern DR Congo, parents often travel to a health centre, wait in line, and learn that the vaccine is not there. They have paid for transport for nothing, and they may not come back.

- In the Nyantende health zone (South Kivu), a survey of 423 children found that a vaccine stockout was the most cited reason for missing vaccination, ahead of forgetting and lack of money. *Mahuno Masheka Victor, Université Officielle de Bukavu, 2026; cited with the author's permission.*
- On 18 December 2026 we interviewed three health workers and three mothers in three neighbourhoods near Bukavu. All three centres had run out of BCG that month. All three mothers had already gone home without a vaccine, one of them three times. The two who paid for transport spent 2,000 Congolese francs on the return trip. None had a reliable way to know before leaving. Six interviews are clues, not statistics; no names are published.

## What ChanjoSure does

1. **A chain of trust.** A donor opens a program and funds it. The donor approves each clinic and each mobile money agent. A clinic's manager approves its own clerks. Nobody acts in a role without approval, and the contract enforces it, not just the screen.
2. **The clinic promises.** On vaccination days, the clerk ticks which vaccines are there and announces once. "Available" lasts 24 hours. "Missing" stays, dated from its first day, until the vaccine is back.
3. **The family checks before leaving.** No account, no name, no phone number. The caregiver picks the clinic, says how many children (1 to 5) and each child's next appointment from the national schedule, and sees what is there today. One free slip covers the whole trip: one fare, one refund. One dollar is reserved in the contract at that moment.
4. **The trip is settled at the clinic.** Everyone vaccinated: the money goes back to the fund. A promised vaccine is missing: the refund opens for 7 days, and that vaccine is shown as missing to everyone.
5. **An approved agent pays the family back** in cash or mobile money, in francs, dollars or euros, and the contract repays the agent at once.
6. **The donor sees everything**: money held and paid, kept and broken promises per clinic, stockouts and how long they last, an alert when a clinic wastes too many trips. The donor can suspend a clinic or an agent, but can never cancel a slip already taken.

**Who it is for:** families who pay transport to reach a clinic, clinics that want families to trust their announcements, and donors and health programs who want a public, checkable record of stockouts and of where every dollar went.

## Why Stellar

- The refund is locked in the contract **before** the family leaves home. Nobody can quietly cancel it.
- A one-dollar refund costs almost nothing to send.
- Every promise, stockout and payment is a public transaction that any donor can check.
- No personal data goes on chain: a slip is published only as the SHA-256 hash of its 10-character code; clinics and agents are named, people are not.

## Try it in 5 minutes, alone

1. Open the [live app](https://edouardkne.github.io/chanjosure/) and choose **Open a trial program**.
2. Name the program, choose a 6-digit PIN. This creates a donor account on testnet and funds the program with 50 test dollars.
3. Press **Create trial members**. A fictional clinic with its manager, a clerk and an agent are created and approved, each through the same contract calls as real members (about 30 seconds).
4. Follow the five steps shown. Each role opens in its own tab: the clerk announces, a caregiver takes a slip, the clerk ticks a missing vaccine, the agent pays.
5. Every step has a **Check it on Stellar** link.

To try the approvals with real people, copy the **Link to the program** and send it to someone else: they register as manager, clerk or agent, read their check code aloud to you, and you approve them.

## How to run

Requirements: **Node.js 22.12 or newer**. For the contract, **Rust** with the `wasm32v1-none` target and **stellar-cli 30**.

The one command that starts the demo, from the repository root:

```bash
npm --prefix web ci && npm --prefix web run dev
```

Then open http://localhost:5173. It uses the contract above on testnet; no keys or secrets are needed. Accounts are created with Friendbot.

### Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `VITE_CONTRACT_ID` | no | Use another deployment of the contract instead of the one above. |

### Tests

```bash
cargo test                          # contract: unit tests
cd web
npm test                            # client: unit and screen tests
npm run smoke                       # the whole story on testnet, through the contract
npm run build && npm run e2e        # real browsers on 360 px phones, against testnet
npm run e2e -- https://edouardkne.github.io/chanjosure/   # same, on the live site
```

GitHub Actions runs all of these on every push, deploys a fresh copy of the contract to testnet and plays the full demo against it.

### Deploy your own contract

```bash
stellar contract build
stellar keys generate me --fund --network testnet
stellar contract deploy --wasm target/wasm32v1-none/release/guaranteed_trip.wasm --source-account me --network testnet
VITE_CONTRACT_ID=<the id printed> npm --prefix web run dev
```

## Sample transactions

From an automated run of the full story on the contract above:

| Step | Transaction |
|---|---|
| A donor opens a program | [caafb431…](https://stellar.expert/explorer/testnet/tx/caafb43197362fe0e6f8c4c1452d2de890c1720bdd400e1ec6c640b5fdf6d92a) |
| The donor approves a clinic | [7a8f26f8…](https://stellar.expert/explorer/testnet/tx/7a8f26f88884721761a67048a016e87dbd5a81dce8cf993bc9fbca483f4c2666) |
| A clerk announces the day | [a42bfebe…](https://stellar.expert/explorer/testnet/tx/a42bfebe49ff4e0cfe23d715b53c04f6cfb59bb3d287145e3b6e2fe7f7b7907c) |
| A family takes one slip for 3 children | [71c634c5…](https://stellar.expert/explorer/testnet/tx/71c634c552c4e475ed31c2d67d79eb185532b92528e615a1a53ee1805e51fc43) |
| BCG is missing, the refund opens | [f8fa3114…](https://stellar.expert/explorer/testnet/tx/f8fa31140f415adc1d0ce67bf33e30bbcc756ee79736516026bcd1afd7409549) |
| An agent pays the family back | [e49b48f5…](https://stellar.expert/explorer/testnet/tx/e49b48f5797d6c9c88b5461668e6d03153dda43937c17e904769d1e4675ab3c0) |

Testnet is reset from time to time; if a link is gone, run `npm run smoke` to create new ones.

## How it is built

```
contracts/guaranteed-trip   Soroban contract (Rust): registry, approvals, announcements, slips, refunds
web                         React 19 + TypeScript + Vite + Tailwind; talks to the contract with @stellar/stellar-sdk
web/scripts                 smoke test on testnet, end-to-end browser test
.github/workflows           contract, web, and Pages (build, deploy, replay the demo on the live site)
```

- **Contract rules:** one key holds one role per program; refused requests are erased; at most 20 requests wait at once, so a flood cannot block the donor; a new manager replaces a lost phone; a suspended clinic makes no new promise but settles the slips it gave; a daily limit of slips per clinic.
- **Client:** the public state is read with one `overview` call; recent public events give the history and who did what. Every phone refreshes by itself every few seconds.
- **Accounts:** a key is created on the phone and sealed with the PIN (PBKDF2, 600,000 rounds, AES-GCM). Five wrong PINs lock the account for 1, then 5, then 30 minutes; it locks after 10 idle minutes.

## What is real, what is not

- **Testnet only.** "Dollars" are test XLM: 1 test XLM stands for 1 US dollar. Franc and euro amounts use a fixed indicative rate of the Central Bank of the Congo (December 2026).
- **The agent pays the family by hand**, in cash or with their own mobile money. Paying mobile money accounts directly from the contract is not built (it needs a licensed payout partner and a server).
- **Clinics, programs and agents in the demo are fictional.** No real health centre has joined yet.
- **A PIN cannot be recovered.** The account lives on one phone; losing it means registering again and being approved again.
- **Families without a smartphone** would rely on a community health worker; that path is described, not built.
- **Fraud by collusion** between a clerk and families cannot be fully prevented by code. The design limits it (approvals, daily limit, public record per clerk, alert to the donor) and leaves the last word to people.
- The vaccine schedule follows [UNICEF DR Congo](https://www.unicef.org/drcongo/calendrier-vaccinal-enfants-rdc). Malaria vaccine is off by default because not every province has it yet.

## Credits

Built by Edouard Kiza Ndengo (public health, Bukavu) with the help of an AI coding assistant (Claude). Field interviews by Edouard. Survey data from Mahuno Masheka Victor's thesis, with permission.

Licensed under [Apache-2.0](LICENSE).
