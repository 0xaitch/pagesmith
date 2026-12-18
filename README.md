# Pagesmith

**One-pagers that survive the skim. Written for each buyer, sourced claim by claim, scored before they ship.**

When a buyer asks for a one-pager, they usually get a generic brochure, skim it for five seconds and move on. Pagesmith starts from the reader instead: who they are, what hurts, what they'll object to, and what the page has to do for them. It then refuses to let a draft through until it would hold up in front of that reader.

> **Status:** early. The review engine (rubric, code checks and model judge) is built and tested. The draft generator and renderer are next. See [Roadmap](#roadmap).

## How it works

```mermaid
flowchart LR
    I[Intake<br/>buyer, role, job, pain] --> G[Generator]
    L[Content library<br/>approved, sourced facts] --> G
    G --> D[Draft<br/>blocks on a page grid]
    D --> C{Code checks<br/>free, no model}
    C -- a gate fails --> X[Regenerate]
    C -- gates pass --> S[Blind 5-second skim]
    S --> J[Model judge]
    J --> R{Score / 100}
    R -- 80 or more --> Ship
    R -- 65 to 79 --> V[Revise the weak criteria]
    R -- under 65 --> X
    V --> G
    X --> G
```

1. **Intake.** Who reads the page (a CFO, a CISO, an engineer, procurement), what job it does for them (champion kit, comparison, executive brief, technical fit, recap), their pain, their likely objection, and why now.
2. **Content library.** Every number, customer and quote the page can use, each with its source. Nothing outside the library can appear as a claim.
3. **Draft.** Blocks with a role, a place on the page, a type size and the library items they cite. That makes placement and sourcing checkable before anything is rendered.
4. **Review.** Free code checks run first. Only drafts that pass every gate are sent to the model, which first skims the page blind, then scores it.

## The rubric

### Gates: any one fails the draft

| | Gate | Checked by |
|---|---|---|
| G1 | Fits on one page | Code |
| G2 | Every number appears in the content library | Code |
| G3 | Exactly one ask | Code + judge |
| G4 | No invented customers, quotes or uncited proof | Code |
| G5 | Right buyer: company, role and industry | Code |

### Score: 100 points, 80 to ship

Each criterion scores 0, 1 or 2 and earns its full weight at 2, half at 1. Buyer fit and message carry 60 points, so a polished page with the wrong angle still fails.

| Group | Points | What it rewards |
|---|---:|---|
| **A. Buyer fit** | 30 | Headline names the buyer's pain, written for their role, answers their objection, serves the job |
| **B. Message** | 30 | Bottom line first, three clean points, a sourced outcome metric, peer proof, a reason to act now |
| **C. Language** | 10 | The buyer's words, more "you" than "we", no filler ("seamless", "world-class") |
| **D. Design** | 20 | Passes a 5-second skim, headline and key number where the eye lands, one focal point, white space, legible |
| **E. Action** | 10 | One specific next step: what, with whom, and when |

20 points are checked by code alone, 68 by the model judge, and 12 by both (the lower score wins). The judge must quote the text behind every score and give one concrete fix for anything below 2.

**The 5-second test** is run blind: a separate model call sees only the top of the page and the call to action, with no intake, and says what it thinks is offered, to whom, and what to do next. The judge then checks that reading against what the page was meant to say.

The full rubric, with what a 0 and a 2 look like for each criterion, lives in [`lib/onepager/rubric.ts`](lib/onepager/rubric.ts). The judge prompt is built from it, so the two can't drift apart.

## Quick start

Requires Node 22 or later.

```sh
npm install
npm test
npm run typecheck
```

### Check a draft without a model

```ts
import { autoChecks } from "./lib/onepager/checks";

const { gates, scores } = autoChecks(draft, intake, library);
// gates:  [{ id: "G2", pass: false, reason: "Not in the library: 73 in k" }, ...]
// scores: [{ id: "C3", score: 1, reason: "Filler: seamless, robust", fix: "..." }, ...]
```

### Full review with a model

```ts
import { reviewOnePager } from "./lib/onepager/review";

const review = await reviewOnePager(draft, intake, library, llm);
// review.decision:  "ship" | "revise" | "regenerate"
// review.total:     0–100
// review.reviseIds: the criteria to fix, e.g. ["A1", "E1"]
```

`llm` is anything that implements the small interface in [`lib/ai/client.ts`](lib/ai/client.ts). No provider is wired in yet.

## Project layout

```
lib/
├── ai/
│   └── client.ts         model interface (provider-agnostic)
└── onepager/
    ├── rubric.ts         gates, criteria, weights, thresholds
    ├── types.ts          intake, content library, draft blocks
    ├── checks.ts         code checks: no model needed
    ├── judge.ts          blind-skim and judge prompts
    ├── review.ts         runs it all and decides
    └── onepager.test.ts
```

## Roadmap

- [x] Rubric, code checks and model judge
- [ ] Model adapter
- [ ] Draft generator: intake and library in, blocks out
- [ ] Renderer: blocks to PDF and a shareable page, measuring page count and white space
- [ ] Calibration: compare judge scores with human scores on 10–20 real one-pagers
- [ ] Variants: one deal, a page for each person on the buying committee
