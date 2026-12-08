# open-deal-kit

**Open-source deal analysis for buying a small business — score a listing against your buy box, check debt coverage, draft an offer. Works as a library, a CLI, and an MCP tool for AI agents.**

You found a business for sale. Before you spend a week on it, three questions:

1. **Does it fit what I am looking for?** → `score`
2. **Can the earnings pay the loan?** → `analyze`
3. **What would a fair first offer look like?** → `loi`

And one more, when you have a pile of listings: **what are sellers asking in this market?** → `stats`

Everything runs on your machine. No account, no API key, no network calls.

> Not financial or legal advice. The kit does arithmetic on the numbers you give it. Check everything with your lender, accountant and lawyer.

---

## 30-second quick start

Needs Node 20 or newer.

```bash
git clone https://github.com/moran-droid/open-deal-kit.git
cd open-deal-kit
npm install            # installs and builds

npx open-deal-kit score   examples/listing-hvac.json examples/buybox.json
npx open-deal-kit analyze examples/deal.json
npx open-deal-kit loi     examples/deal.json --buyer "Your Name"
npx open-deal-kit stats   examples/market-listings.json
```

Add `--json` to any command for machine-readable output.

Every file in `examples/` is invented ("Sample HVAC Co"). Copy one, put your own numbers in, run it again.

---

## Why "unknown is not zero" matters

Most listings hide something. Price "on request". Earnings "after NDA". A blank field.

A simple screen treats a blank as `0`. Then a business that hides its earnings looks like a business with **no** earnings, and it drops to the bottom of your list. Those are often the good ones.

This kit never does that. Every rule has three answers:

| Answer | Meaning | What happens |
|---|---|---|
| **pass** | The number is there and it fits | Counts for the listing |
| **fail** | The number is there and it does not fit | Counts against it |
| **unknown** | The number is not there | Not counted as zero. The listing is flagged for a person to look at. |

How it shows up:

- A score comes with **coverage**: how much of your buy box could be checked. A score of 100 at 30% coverage means "nothing contradicts you yet", not "great fit".
- Hard rules (wrong state, over your maximum price) reject only on a **definite** fail. An unknown state is never a rejection.
- `null`, `""`, `"N/A"`, `"on request"` and `0` are all read as "not disclosed". (Nobody sells a business for zero dollars. A `0` is a blank field.)
- A number with no currency is not assumed to be dollars. You get a warning.
- In `analyze`, a missing SDE gives the verdict **UNKNOWN**, never **NO GO**.

One honest exception, so you are not surprised: when a listing hides its SDE but shows an asking price, the scorer **estimates** SDE as asking price ÷ 3 to decide if the listing is worth a question to the broker. The reason line says it is an estimate ("SDE undisclosed — estimated $250k from the $750k asking price at 3x… Confirm with the broker"). An estimate can pass the SDE rule, but an estimate **below** your minimum never rejects a listing. It holds it for review. The estimate is never used by `analyze`.

---

## What each tool does

### 1. `score` — does this listing fit my buy box?

```bash
npx open-deal-kit score examples/listing-hvac.json examples/buybox.json
```

```text
Sample HVAC Co
Status:   QUALIFIED — fits the buy box
Score:    100 / 100
Coverage: 100% of the buy box could be checked

Why:
  - HVAC is a target sector
  - Tampa (FL) is within your FL/GA focus
  - Asking price $1.45M is in range
  - Revenue $3.1M is in range
  - SDE $480k is in range
  - Asking price is 3.0x SDE — a believable range
```

Now a listing that hides its price and its earnings:

```bash
npx open-deal-kit score examples/listing-undisclosed.json examples/buybox.json
```

```text
Sample Plumbing & Drain Co
Status:   NEEDS REVIEW — a key number is missing or odd; a person should look
Score:    100 / 100
Coverage: 61% of the buy box could be checked

Why:
  - Plumbing is a target sector
  - Atlanta (GA) is within your FL/GA focus
  - Revenue $2.4M is in range
  - Asking price is available on request
  - SDE is not disclosed

Unknown (not counted as zero):
  - asking_price: Asking price is available on request
  - sde: SDE is not disclosed
```

Not rejected. Not ranked last. Flagged, with the exact questions to ask.

The four statuses:

| Status | Meaning |
|---|---|
| `qualified` | Score is 70 or more and nothing important is missing |
| `needs_review` | Looks fine so far, but a key number is missing or the numbers contradict each other |
| `scored` | Checked, below the bar |
| `rejected` | Fails a hard rule: wrong country or state, an excluded industry or word, over your maximum price, or simply not the kind of business you named |

It also catches numbers that cannot both be true (an asking price that is 0.2x earnings is a typo, not a bargain) and sends them to review.

A buy box is a small JSON file, in plain dollars:

```json
{
  "countries": ["US"],
  "states": ["FL", "GA"],
  "sectors": ["hvac", "plumbing", "electrical"],
  "excludedKeywords": ["franchise resale"],
  "currency": "USD",
  "price": { "min": 500000, "max": 2500000 },
  "revenue": { "min": 1000000 },
  "sde": { "min": 250000 }
}
```

`sectors` must come from this list (a typo gives a clear error, not a silent mismatch):

`agriculture`, `automotive`, `beauty-personal-care`, `construction`, `hvac`, `plumbing`, `electrical`, `landscaping`, `cleaning`, `pest-control`, `education-children`, `entertainment-recreation`, `financial-services`, `healthcare`, `fitness`, `manufacturing`, `media-communication`, `online-technology`, `ecommerce`, `saas-software`, `pet-services`, `restaurants-food`, `bars-taverns`, `retail`, `convenience-gas`, `services`, `transport-logistics`, `moving-storage`, `travel`, `wholesale-distribution`, `real-estate`, `laundry-drycleaning`, `unclassified`

If what you want is narrower than a sector ("marketing agencies for dentists"), use `keywords`. A keyword counts when the listing says that is what the business **is** — in its title, its category or its opening line. A passing mention ("we do some marketing") does not count.

The industry is read from the listing's `category` (or `sectors`), never guessed from the title. If the category is missing or not recognised and you gave no keywords, the industry is **unknown**: the listing goes to review, it is not rejected.

### 2. `analyze` — can the earnings pay the loan?

```bash
npx open-deal-kit analyze examples/deal.json
```

```text
Sample HVAC Co
Verdict:  GO  (GO needs DSCR of 1.50x or more)

Price:                $1,450,000 (asking)
SDE:                  $453,000 (adjusted)
Multiple:             3.20x
DSCR:                 1.69x
Annual debt service:  $268,084
Cash flow after debt: $184,916
Cash to close:        $225,000

Financing:
  Bank / SBA loan   $1,160,000  (80%, 11%, 10 yrs)  $15,979/mo
  Seller note       $145,000  (10%, 5%, 2 yrs)  $6,361/mo
  Buyer equity      $145,000  (10%)

Add-backs:
  Base earnings $300,000 + allowed add-backs $153,000 = adjusted SDE $453,000
  Seller's stated SDE: $480,000  (differs — ask why)
  DSCR band: 1.52x conservative · 1.69x base · 1.86x optimistic

Highest price these earnings support at 1.50x: about $1,633,000

Scenarios:
  Offer at 1.3M: price $1,300,000 · DSCR 1.88x · cash flow after debt $212,649 · cash to close $210,000 · GO
  More seller note: price $1,450,000 · DSCR 1.94x · cash flow after debt $219,549 · cash to close $225,000 · GO
  25-year loan (with real estate): price $1,450,000 · DSCR 2.13x · cash flow after debt $240,232 · cash to close $225,000 · GO
```

In plain words:

- **SDE** (seller's discretionary earnings) is what the business earns for one owner before debt.
- **DSCR** (debt service coverage ratio) is SDE divided by one year of loan payments. 1.0x means every dollar of earnings goes to the bank.
- **Default financing** is an SBA-style 80% loan / 10% seller note / 10% your cash, at 11% over 10 years. These are assumptions, not a lender's quote. Change any of them in `terms`.
- **GO** means DSCR is 1.5x or more. That bar is conservative on purpose; many lenders quote a lower minimum. Set `terms.goThreshold` to yours.
- **Cash to close** is your equity plus working capital plus legal and accounting fees — what you really need in the bank.
- **Add-backs**: give `baseEarnings` (profit before add-backs) and a list of add-backs, each marked `yes`, `partial` or `no` (would a lender allow it?). The kit does the sum itself: yes in full, partial at half, no not at all. It does not trust a stated "adjusted SDE".
- **DSCR band**: add-back calls are judgement. The kit also runs the strict case (only `yes`) and the generous case (all `partial` counted in full). If the answer flips between them, the verdict is **BORDERLINE** and a person decides.
- **Scenarios**: try a lower offer, more seller note, a longer term. Each one is recomputed from scratch.
- **This model is simple.** It does not subtract a salary for you, taxes or equipment spending from SDE. Real lenders do. Treat a GO as "worth the next step", not as an approval.

A deal with no SDE:

```text
Sample Plumbing & Drain Co
Verdict:  UNKNOWN — a number is missing; this is not a 'no'  (GO needs DSCR of 1.50x or more)

Price:                $1,200,000 (asking)
SDE:                  unknown
DSCR:                 unknown
```

### 3. `loi` — draft a first offer

```bash
npx open-deal-kit loi examples/deal.json --buyer "Your Name"
```

Prints a non-binding letter of intent in markdown: 11 numbered sections, with the price, the financing split and the DSCR taken from the analysis. Full sample: [`examples/expected/loi.md`](examples/expected/loi.md).

The idea behind it: **protect yourself with terms, not with a low price.** List the deal's risks in the deal file and each one becomes a standard, reasonable term:

| Risk in your deal file | Term in the letter |
|---|---|
| `owner_license` | Part of the price held in escrow until the license transfers |
| `key_person` | Retention agreement with key employees as a closing condition |
| `owner_dependent` | Longer seller transition, with customer introductions |
| `customer_concentration` | Customer-level revenue check in due diligence |
| `aggressive_add_backs` | Earnings verification and a working-capital true-up |
| `contractor_exposure` | Worker classification review, with indemnity |
| `lease` | Landlord consent and an acceptable lease term as a closing condition |

A seller transition period and a non-compete are always included. The letter is from you personally. It is a template, built without AI, the same every time for the same inputs. Have a lawyer read it before you send it.

### 4. `stats` — what are sellers asking?

```bash
npx open-deal-kit stats examples/market-listings.json      # or a .csv file
```

```text
Asking prices and multiples — 66 listings (USD), as of 2026-01-31
67 supplied · cross-listings removed: 1 · asking-price data errors dropped: 1
Any cell with fewer than 15 listings is not shown. These are asking prices, not sale prices.

All time (2025-08-07 to 2026-01-31):
  All listings             n   66 · median asking $837,500 ($637,500–$1,132,500) · asking/SDE 3.00x (n 54) · asking/revenue 0.80x (n 49)
  83.3% of listings disclose SDE

  By sector
  Construction             n   49 · median asking $987,500 ($761,250–$1,241,250) · asking/SDE 3.00x (n 40) · asking/revenue 0.80x (n 37)
  Home services            n   17 · median asking $562,500 ($431,250–$693,750) · asking/SDE: too few · asking/revenue: too few
```

(The sample file is invented, generated by `scripts/make-market-sample.mjs`. The numbers above describe that sample, not any real market.)

Give it a JSON array or a CSV with columns `title, description, category, country, state, currency, askingPrice, sde, revenue, source, firstSeen`. The rules:

- **Fewer than 15 listings in a group → that group is not shown.** A "median" of four listings is noise, and small groups can point at one real business.
- Medians and quartiles, never averages. One huge listing would move an average.
- The same business listed twice (same title, same state, price within 1%) is counted once.
- Impossible multiples (below 0.5x or above 15x SDE) are treated as data errors and left out, and the count left out is shown.
- A blank cell is "not disclosed". It is never read as zero.
- These are **asking** prices. Sale prices are usually different.

---

## Use it from an AI agent (MCP)

The kit ships an [MCP](https://modelcontextprotocol.io) server over stdio with four tools:

| Tool | What it does |
|---|---|
| `score_listing` | Score one listing against a buy box |
| `analyze_deal` | DSCR, loan sizing, add-back band, scenarios |
| `draft_loi` | Letter of intent draft from a deal's numbers |
| `asking_multiples` | Asking-price statistics across a list of listings |

All four are read-only. They compute and return; they do not touch files or the network.

**Claude Code**

```bash
claude mcp add open-deal-kit -- node /absolute/path/to/open-deal-kit/dist/mcp.js
```

**Claude Desktop** — add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "open-deal-kit": {
      "command": "node",
      "args": ["/absolute/path/to/open-deal-kit/dist/mcp.js"]
    }
  }
}
```

Run `npm install` in the folder first, so `dist/` exists. Then ask: *"Here is a listing I found and my buy box. Does it fit? Can it carry an SBA loan at the asking price?"*

### Claude skill

`skill/deal-analyst/` is a ready-made skill that tells an agent how to turn a pasted listing or CIM numbers into the kit's inputs, and how to report unknowns honestly. Copy it to your skills folder:

```bash
cp -r skill/deal-analyst ~/.claude/skills/
```

---

## Use it as a library

```ts
import { scoreListing, analyzeDeal, draftLoi, askingMultiples } from "open-deal-kit";

const fit = scoreListing(
  { title: "Sample HVAC Co", category: "HVAC", country: "US", state: "FL",
    currency: "USD", askingPrice: 1450000, revenue: 3100000, sde: null },
  { countries: ["US"], states: ["FL"], sectors: ["hvac"], currency: "USD",
    price: { max: 2500000 }, sde: { min: 250000 } },
);
// fit.status, fit.score, fit.coverage, fit.reasons, fit.unknowns

const deal = analyzeDeal({ name: "Sample HVAC Co", askingPrice: 1450000, sde: 480000 });
// deal.dscr, deal.verdict, deal.financing, deal.maxPriceAtThreshold

const letter = draftLoi(
  { name: "Sample HVAC Co", askingPrice: 1450000, sde: 480000, risks: ["key_person"] },
  { buyerName: "Your Name", today: "2026-01-15" },
);
// letter.markdown, letter.open_items

const market = askingMultiples(listings, { asOf: "2026-01-31" });
```

TypeScript types are included. The lower-level pieces are exported too: `computeFinancialModel`, `computeDscrBand`, `maxPriceForDscr`, `runScenarios`, `score`, `loadScoringConfig`, `mapRawSector`, `parseMoneyText`.

To change rule weights or switch a hard rule off, pass a config as the third argument to `scoreListing` (see `DEFAULT_SCORING_CONFIG`). Every rule must say what to do when its number is missing (`ignore`, `penalize`, `needs_review` or `reject`); a config that leaves that out will not load.

---

## What this kit is not

- It does not find listings, contact brokers or read documents for you. It analyses a deal you already have.
- It does not value a business. It tells you whether a price fits your buy box and whether the stated earnings cover the debt.
- It does not replace a lender's underwriting, a quality-of-earnings review or a lawyer.

---

## Roadmap

- More sectors and better category mapping
- Currencies other than the dollar in the money formatting
- Owner salary, taxes and capital spending in the DSCR
- SBA guarantee fee and closing costs in cash to close
- Earn-outs and standby seller notes in scenarios
- A sensitivity table (price × rate) in `analyze`
- Publishing to npm, so `npx open-deal-kit` works anywhere

Ideas and pull requests are welcome.

---

## Contributing

```bash
npm install
npx vitest run        # tests
npx tsc --noEmit      # types
npm run examples      # rebuild examples/expected after a change to the output
```

A few house rules:

1. **Unknown is never zero.** No `?? 0` on a money figure. If a number is missing, carry `null` and say so.
2. **Every result explains itself** in plain English.
3. **Invented data only.** Fixtures and examples must not contain a real business, person or listing.
4. **Pure functions.** No network, no database, no clock inside the maths (pass dates in).
5. Write the test first.

---

## License

MIT. See [LICENSE](LICENSE).

---

## Built by Acquisitions.com

The scoring rules and the debt-coverage maths come from the analysis core we use at [Acquisitions.com](https://acquisitions.com); the CLI, the MCP server and the letter template were written for this kit. Our hosted platform does the deal finding and the outreach to brokers. This kit is the part that analyses a deal you already have, and it is free to use, change and build on.
