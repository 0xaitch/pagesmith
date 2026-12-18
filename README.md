# Pagesmith

**One-pagers that survive the skim. Written for each buyer, sourced claim by claim, scored before they ship.**

When a buyer asks for a one-pager, they usually get a generic brochure, skim it for five seconds and move on. Pagesmith starts from the reader instead: who they are, what hurts, what they'll object to, and what the page has to do for them. It then refuses to let a draft through until it would hold up in front of that reader.

> **Status:** early. The generator, the review (rubric, code checks and model judge), the PDF renderer, the Claude connection and a Telegram mini app are built and tested against a fake model. It hasn't had a real run or been deployed yet. See [Roadmap](#roadmap).

## How it works

```mermaid
flowchart LR
    O[Offer<br/>seller, product] --> G[Generator]
    I[Intake<br/>buyer, role, job, pain] --> G
    L[Content library<br/>approved, sourced facts] --> G
    G --> D[Draft<br/>blocks on a page grid]
    D --> C{Code checks<br/>free, no model}
    C -- a gate fails --> X[Start again,<br/>told why]
    C -- gates pass --> S[Blind 5-second skim]
    S --> J[Model judge]
    J --> R{Score / 100}
    R -- 80 or more --> Ship
    R -- 65 to 79 --> V[Revise only the<br/>weak criteria]
    R -- under 65 --> X
    V --> D
    X --> G
```

**Inputs**

1. **Offer.** Who is selling what: the seller, the product, a one-line summary, the brand colour.
2. **Intake.** Who reads the page (a CFO, a CISO, an engineer, procurement), what job it does for them (champion kit, comparison, executive brief, technical fit, recap), their pain (in their own words if you have them), their likely objection, why now, and the next step you want to propose.
3. **Content library.** Every number, customer and quote the page can use, each with its source. Nothing outside the library can appear as a claim.

**Steps**

1. **Write.** Claude writes the whole page as blocks: what each says, where it sits, its type size and colours, and which library items it cites. Its instructions are built from the same rubric the review uses. The buyer's details are taken from the intake, never from the model.
2. **Check.** The draft is laid out on an A4 page and measured: how many pages it needs and how much of the page is empty. Then free code checks run. A draft that fails a gate (an unsourced number, an invented quote, two asks) is discarded without paying for a review, and the next attempt is told why.
3. **Skim.** A separate Claude call sees only the headline, the key number and the call to action, and says what it thinks is offered, to whom, and what to do next.
4. **Judge.** Claude scores the rest against the rubric, quoting the text behind every score and suggesting one fix for each weak point.
5. **Decide.** 80 or more ships. 65 to 79 goes back with only the weak criteria and their fixes, up to 2 times. Under 65 starts over. After 2 attempts, the best draft is returned, marked as not shipped.

You get back the final draft, its score and reasons, and every draft and review along the way. The renderer turns the final draft into a PDF.

**The PDF.** The layout is worked out once and used both to measure the page for the review and to draw it, so what gets scored is what gets printed. Rows run top, middle, bottom; within a row, full-width blocks come first, then left and right side by side. On a one-page layout the bottom row, with the call to action, sits just above the footer. It uses PDF's built-in Helvetica for now, which covers Western European text only, and comparison pages print as lists rather than tables.

## Use it from Telegram

Pagesmith runs as a Telegram mini app. Open the bot, tap **Open Pagesmith**, and a form opens inside Telegram:

- **Offer & library:** your offer and content library, entered once and reused for every one-pager.
- **New one-pager:** who's reading it and what they care about. Tap **Make the one-pager**.
- **Runs:** each one-pager's progress. A run that stopped can carry on from its last step.

A few minutes later the bot sends the PDF to your chat, with its score.

**Login.** Telegram tells the app who opened it, signed with the bot's key; the server checks the signature on every request. There are no passwords. Only Telegram accounts on the allowlist (`ALLOWED_TELEGRAM_IDS`) get in; anyone else who messages the bot is told their Telegram id, to send to you if they should have access.

**Who does the writing.** Making a one-pager takes 3 to 18 model calls. Pagesmith can get them done two ways:

- **A Claude Code scheduled task (no API key).** Submitting the form saves the request and fires a [Claude Code scheduled task](https://code.claude.com/docs/en/routines.md), which runs in the cloud on your Claude plan. The session works through [`agent/INSTRUCTIONS.md`](agent/INSTRUCTIONS.md): the script [`scripts/agent.ts`](scripts/agent.ts) runs the same pipeline, and whenever it needs the model it writes the request to a file and the session answers. The blind skim and the judge are answered by fresh subagents that never saw how the draft was written. The task also runs every hour, to pick up anything the fire missed. Each run uses your plan's Claude Code usage.
- **The Claude API (paid per call).** Each request makes one model call (write, skim, judge or revise), saves the run's progress and starts the request for the next step, so none comes near the hosting time limit.

Either way, progress is saved to the database after every step. If a run stops, the bot says why and offers **Try again**, which carries on from the last saved step.

```mermaid
sequenceDiagram
    participant U as You (Telegram)
    participant A as Mini app
    participant DB as Database
    participant W as Claude Code task
    U->>A: Make the one-pager
    A->>DB: save request
    A->>W: fire the task
    A-->>U: "On it"
    loop until nothing is waiting
        W->>DB: pick up a request, save each step
    end
    W-->>U: PDF and score
```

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

The tests use a fake model, so they make no API calls and cost nothing.

### Connect Claude

Pagesmith uses Claude Opus 5.5 through the official Anthropic SDK.

```sh
ant auth login   # or set ANTHROPIC_API_KEY
export AI_PROVIDER=anthropic
export ANTHROPIC_MODEL=claude-opus-5-5   # optional; this is the default
```

If Claude declines a request, it is retried automatically on a fallback model in the same call (Anthropic's server-side fallbacks).

### Try it on the sample

```sh
npm run sample
```

Makes one one-pager for a fictional buyer from the sample inputs in [`lib/onepager/fixtures.ts`](lib/onepager/fixtures.ts). It prints each draft's score and what fell short as it goes, then the final page block by block. It saves the page to `runs/` as a PDF, with every draft and review beside it as JSON. It uses Claude directly, so `AI_PROVIDER` isn't needed, but credentials are, and it costs real model calls (see Cost below).

### Make a one-pager

```ts
import { getLLM } from "./lib/ai/client";
import { makeOnePager } from "./lib/onepager/pipeline";

const result = await makeOnePager({
  offer, intake, library,
  llm: getLLM()!,
  onStep: (s) => console.log(s.kind, s.review.total, s.review.decision),
});
// result.status: "ship" | "best_effort"
// result.draft:  the page as blocks
// result.review: score, gate results, every criterion with its reason
// result.steps:  every draft and review along the way
```

See [`lib/onepager/fixtures.ts`](lib/onepager/fixtures.ts) for a complete sample offer, intake and library.

**Cost:** a draft that passes first time takes 3 model calls (write, skim, judge). Each revision adds 3. The worst case, 2 attempts with 2 revisions each, is 18.

### Turn a draft into a PDF

```ts
import { writeFileSync } from "node:fs";
import { renderPdf } from "./lib/onepager/render";

const { pdf, layout } = await renderPdf(result.draft);
writeFileSync("one-pager.pdf", pdf);
// layout.pageCount, layout.whitespaceRatio
```

Rendering needs no model and costs nothing.

### Run the Telegram app

It's hosted on Vercel with a Neon Postgres database (both have free plans), needs a Telegram bot, and uses a Claude Code scheduled task to do the writing (needs a Claude Pro, Max, Team or Enterprise plan; no API key). Telegram only opens mini apps from a public `https` address, so it has to be deployed to be used from Telegram.

1. **Create the bot.** In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and follow the steps. Keep the token it gives you secret.
2. **Create the database.** Make a project on [Neon](https://neon.tech), copy its connection string, then create the tables:
   ```sh
   cp .env.example .env.local   # fill in DATABASE_URL
   npm run db:setup
   ```
3. **Set up the worker.** At [claude.ai/code](https://claude.ai/code):
   1. Create a cloud environment. Set network access to **Limited**, and add `*.neon.tech` and `api.telegram.org` under allowed domains. Add the environment variables `DATABASE_URL` and `TELEGRAM_BOT_TOKEN`.
   2. Create a scheduled task at [claude.ai/code/routines](https://claude.ai/code/routines) with this repository, that environment, an **hourly** schedule, and this prompt:
      > Read agent/INSTRUCTIONS.md in this repository and follow it exactly.
   3. Add an **API** trigger to the task and generate its token. Keep the URL and the token (shown once) for the next step.
4. **Deploy.** Import the repo into [Vercel](https://vercel.com) and add the settings from [`.env.example`](.env.example) under *Project Settings → Environment Variables*:

   | Setting | What it is |
   |---|---|
   | `CLAUDE_TASK_FIRE_URL` | The task's API trigger URL |
   | `CLAUDE_TASK_TOKEN` | The task's API trigger token |
   | `TELEGRAM_BOT_TOKEN` | From BotFather |
   | `TELEGRAM_WEBHOOK_SECRET` | Any long random string |
   | `ALLOWED_TELEGRAM_IDS` | Telegram user ids allowed in, comma separated |
   | `DATABASE_URL` | Neon connection string |
   | `APP_URL` | The deployed address, e.g. `https://pagesmith.vercel.app` |
   | `STEP_SECRET` | Any long random string |

   To use the Claude API instead of a scheduled task, set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in place of the two `CLAUDE_TASK_` settings, and skip step 3.

5. **Connect the bot to the app.** With the same values in `.env.local`:
   ```sh
   npm run bot:setup
   ```
6. **Try it.** Send `/start` to your bot. If it says Pagesmith is invite-only, add the id it shows to `ALLOWED_TELEGRAM_IDS` and redeploy.
7. **Give the bot its profile** (optional). This sets the description people see before pressing Start, the one-line profile text and the `/start` and `/help` commands, plus the profile picture if you pass a JPG:
   ```sh
   npm run bot:profile                  # texts and commands
   npm run bot:profile -- avatar.jpg    # and the profile picture
   ```
   Everything the bot says, including the contact for access requests, is in [`lib/telegram/copy.ts`](lib/telegram/copy.ts). After changing it, rerun `bot:profile` for the profile texts, and redeploy for the chat replies. The logo is [`app/icon.svg`](app/icon.svg); Telegram wants the picture as a JPG, and crops it to a circle.

**Local development.** `npm run dev` starts the app at `http://localhost:3000`. Outside Telegram there's no login, so set `DEV_TELEGRAM_ID` in `.env.local` to an allowlisted id to use the form in a normal browser (ignored in production builds). Add `?theme=dark` or `?theme=light` to the address to check either theme. To do the writing yourself from a local Claude Code session, with `DATABASE_URL` and `TELEGRAM_BOT_TOKEN` in `.env.local`, ask it to follow `agent/INSTRUCTIONS.md`.

### Check a draft without a model

```ts
import { autoChecks } from "./lib/onepager/checks";

const { gates, scores } = autoChecks(draft, intake, library);
// gates:  [{ id: "G2", pass: false, reason: "Not in the library: 73 in k" }, ...]
// scores: [{ id: "C3", score: 1, reason: "Filler: seamless, robust", fix: "..." }, ...]
```

## Project layout

```
app/
├── page.tsx                 the mini app: offer & library, buyer form, runs
└── api/
    ├── profile/             load and save your offer and library
    ├── runs/                start a one-pager, list runs, retry one
    ├── runs/step/           internal: does one step of a run
    └── telegram/webhook/    messages and button taps sent to the bot
agent/INSTRUCTIONS.md        what the Claude Code task does on each run
db/schema.sql                users, profiles, runs
scripts/agent.ts             the worker's commands: next step, give up
scripts/bot-profile.ts       the bot's description, commands and picture
lib/
├── db.ts                    database queries
├── runs.ts                  starts work (task or API), API step runner, PDF to the chat
├── session.ts               who is calling: Telegram login and allowlist
├── telegram/
│   ├── auth.ts              checks Telegram's signed login data
│   ├── bot.ts               Bot API calls: messages, documents, webhook, profile
│   └── copy.ts              everything the bot says
├── ai/
│   ├── client.ts            model interface; picks the provider from AI_PROVIDER
│   └── providers/
│       ├── anthropic.ts     Claude API: structured output, refusal fallback
│       └── handoff.ts       a Claude Code session answering through files
└── onepager/
    ├── types.ts             offer, intake, content library, draft blocks
    ├── generate.ts          writes and revises drafts
    ├── rubric.ts            gates, criteria, weights, thresholds
    ├── checks.ts            code checks: no model needed
    ├── judge.ts             blind-skim and judge prompts
    ├── review.ts            code checks, then the judge, then the decision
    ├── pipeline.ts          the loop as resumable steps: write, skim, judge, revise
    ├── render.ts            lays out and measures the page, draws the PDF
    ├── fixtures.ts          sample inputs used by the tests
    └── *.test.ts
```

## Roadmap

- [x] Rubric, code checks and model judge
- [x] Claude adapter
- [x] Draft generator and the write–review–revise loop
- [ ] First real run, and tuning the prompts from what it produces
- [x] Telegram mini app: login, allowlist, saved offer and library, PDF to the chat
- [ ] Deploy to Vercel and Neon
- [x] PDF renderer, with real page count and white space feeding the review
- [ ] A nicer embedded font, and proper tables for comparison pages
- [ ] Calibration: compare judge scores with human scores on 10–20 real one-pagers
- [ ] Variants: one deal, a page for each person on the buying committee
