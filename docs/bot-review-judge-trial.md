# Bot review judge trial

An offline comparison of three judges for the nightly bot thread review:
Gemini Flash-Lite (what runs today), GPT-6.2 Sol and GPT-6.3 Astra. It measures
which one agrees most often with a person, and what each costs. It does not
touch live replies or the nightly review.

## Run it

Show the plan and the most it could cost, without calling a model:

```bash
npm run judge:trial -- run
```

Test Flash-Lite alone on the 20 synthetic threads:

```bash
npm run judge:trial -- run --live --models none
```

Test all three on the synthetic threads:

```bash
npm run judge:trial -- run --live
```

`GEMINI_API_KEY` is needed for every live run, and
`JUDGE_TRIAL_OPENAI_API_KEY` for Sol and Astra. The trial never reads a general
OpenAI key, so an unrelated one cannot be spent by accident. Results go to
`scratch/judge-trial/<time>/`, which git ignores: `report.md`, `lessons.md` and
`results.jsonl`.

## Budget and fallback

- The cap defaults to $2 (`--budget`, at most $15) and applies to one run. A call
  starts only if its worst case still fits, so the run cannot pass the cap at the
  listed prices. The worst-case plan is far above the likely cost.
- A call that dies without a bill is charged at its worst case.
- Rate limits and server errors are retried once. A bad key, empty credits or
  three failures in a row stop that model for the rest of the run.
- A thread a model could not judge takes Flash-Lite's verdict, then the
  transcript rules. The report counts these separately from quality.

## Before using real conversations

1. Mark about 50 threads good or bad in Admin → Bot replies, at least 15 of each,
   including some from the Passed filter. That page shows Flash-Lite's verdict,
   so decide before reading it, or the labels will lean towards Flash-Lite.
2. Export one account's labelled threads. This only reads the database:

   ```bash
   npm run judge:trial -- export --account <account-uuid>
   ```

3. Read `scratch/judge-trial/labelled-reviews.json`. Contact and team names,
   links, numbers and emails are masked; addresses, other people's names and
   similar details are not.
4. Check each point below, then record it in a clearance file:

   ```json
   {
     "approvedBy": "",
     "approvedOn": "YYYY-MM-DD",
     "pricingCheckedOn": "YYYY-MM-DD",
     "accountIds": ["<account-uuid>"],
     "openAiDataSharingOff": false,
     "clientTermsAllowOpenAi": false,
     "processingOutsideIndiaAccepted": false,
     "transcriptsReadForPersonalDetails": false
   }
   ```

5. Run it:

   ```bash
   npm run judge:trial -- run --live --budget 10 --dataset scratch/judge-trial/labelled-reviews.json --clearance scratch/judge-trial/clearance.json
   ```

### What was checked on 23 December 2026

Read through web search summaries of the official pages, not the pages
themselves. Check them again before clearing real threads.

| Point                     | Finding                                                                                                                             | Source                                                                                                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prices per million tokens | Flash-Lite $0.25 in, $1.50 out. Sol $2, $10. Astra $8, $40. OpenAI cache writes cost 1.25 times input                               | [OpenAI](https://developers.openai.com/api/docs/pricing), [Gemini](https://ai.google.dev/gemini-api/docs/pricing)                                                                                                                                               |
| Training                  | OpenAI does not train on API data unless the organisation opts in to sharing                                                        | [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)                                                                                                                                                                                 |
| Retention                 | Abuse-monitoring logs are kept up to 30 days by default, even with `store: false`                                                   | same                                                                                                                                                                                                                                                            |
| Free credits              | Subscription credits and the free tokens given for sharing data are separate offers. Do not use the second for client conversations | [Credits](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions), [Sharing](https://help.openai.com/en/articles/10306912-sharing-feedback-evaluation-and-fine-tuning-data-and-api-inputs-and-outputs-with-openai) |
| Processing in India       | Offered for GPT-6 Luna only, so Sol and Astra process outside India                                                                 | [Data residency](https://developers.openai.com/api/docs/guides/data-residency)                                                                                                                                                                                  |
| Client terms              | Not checked. The owner has to confirm that clients' agreements allow another AI provider                                            | –                                                                                                                                                                                                                                                               |

## Reading the result

- **Agreement** is how often the model's own score lands on the same side of the
  pass mark as the person, with a 95% range.
- **Ranking** ignores the pass mark, which was set with Flash-Lite in mind: 1.00
  means every bad thread scored below every good one.
- A dearer model is suggested only when it beats the cheaper choice at p < 0.05
  on at least 40 shared threads, 15 of each label. Fifty threads only reveal
  large differences, so "keep Flash-Lite" can also mean "too close to tell".
- Synthetic threads prove that the trial works. Their faults are obvious, so
  they say nothing about which model is better.

## Teaching the bot

`lessons.md` opens with the suggestions people left on single messages in
Admin → Bot replies (change, remove, add after). It then lists replies the judges faulted in threads a person marked bad:
the customer's message, the bot's reply and what was wrong. A person writes the
better reply, then either adds a bot rule in Settings or fixes the code and
saves the thread as a regression fixture. The trial never changes the bot.

Fine-tuning a model on past chats is not planned. Most reviewed threads failed,
so training on them would teach the same mistakes, and there are no approved
better replies to learn from yet. The replies written here could become that
set.

## After the trial

Each starts small and needs its own go-ahead:

1. Recheck a small batch of old failures and turn confirmed ones into fixtures.
2. A second pass on listings Flash found hard, checked against the saved listing.
3. A blind comparison of listing descriptions.
4. The daily conversation sweep.
