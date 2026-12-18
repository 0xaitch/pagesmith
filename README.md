# Pagesmith

Builds sales one-pagers tailored to the reader, and reviews each draft before it reaches a buyer.

## What's here

`lib/onepager/` is the review step: a draft must pass 5 gates, then score 80/100 to ship.

- `rubric.ts`: the rubric as data (gates, criteria, weights, thresholds). The judge prompt is built from it.
- `types.ts`: intake, content library, and the draft as blocks on a page grid.
- `checks.ts`: code checks (no model).
- `judge.ts`: blind 5-second skim and judge prompts for a model.
- `review.ts`: runs code checks, calls the judge only if every gate passes, merges scores, decides.

`lib/ai/client.ts` is a provider-agnostic model interface. No provider is wired in yet.

## Not built yet

Model adapter, draft generator, renderer (PDF/page), calibration against human scores.

## Commands

    npm install
    npm test
    npm run typecheck
