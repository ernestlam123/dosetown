# Dosetown

**Crash-test dummies for medicine labels.** Six dummies live by a pill label for 72 simulated hours. An AI agent rewrites the label and tests it again, up to four rounds, or stops to ask a person.

**Live site:** https://dose-town.vercel.app

![Dosetown: a building with six rooms, where each dummy sees a different part of the same label](docs/cover.png)

> Educational prototype. Not clinically validated. Not for patient care or medical advice.

## The problem

In a study of 359 patients, 33% of low-literacy readers understood "Take two tablets by mouth twice daily." With "Take 2 pills in the morning and 2 pills in the evening." it was 76%. The dose is the same ([Davis et al., 2009](https://pmc.ncbi.nlm.nih.gov/articles/PMC2607498)). The words made the difference, and nothing on a printed label shows who will misread it. Dosetown shows what a test before printing could look like.

## How it works

```mermaid
flowchart TD
  L[Label] --> P[Gemini reads the plan]
  P --> C{{A person confirms it}}
  C --> M[Code hides words,<br>one rule per dummy]
  M --> G[Gemini acts on<br>what is left]
  G --> T[Code plays 72 hours<br>and checks each dose]
  T -->|all six right| S{{Stop: a pharmacist signs off}}
  T -->|someone failed| R[Gemini picks a fix<br>and rewrites]
  R --> F[Code checks the facts]
  F -->|passed| M
  F -->|failed once| R
  F -->|failed twice| H{{Ask a person}}
  R -->|clinical decision| H
```

- **The model is never told to imitate a barrier.** Code removes words, and the model acts as a reader who only sees what is left. The prompts are in [`lib/agent.js`](lib/agent.js).
- **Code decides what is right.** It checks missed doses, wrong totals, too many pills at once, doses too close together, and wrong number of days ([`lib/engine.js`](lib/engine.js)).
- **The fact lock protects the treatment.** A rewrite is refused if a number, unit, strength, clock time, food rule, warning, medicine name or number of days was lost, changed or invented.
- **The agent works alone inside those limits.** It looks at who failed, picks a fix, corrects itself when the fact lock refuses a draft, retests, remembers what earlier versions scored, and stops by itself.

| Dummy | What the code does |
|---|---|
| Control | Hides nothing |
| Limited vocabulary | Hides every word outside a list of common words |
| Digits and icons only | Hides everything except digits, ☀ and ☾ |
| Limited memory | Keeps 4 key words per line and 5 lines |
| Works nights | Hides nothing, but sleeps from 09:00 to 17:00 |
| Low vision | Hides every third word in lines over 24 characters |

## Run it

You need Node.js 22 or 24. There is nothing to install.

```
npm test            # 49 tests, no key needed
npm run dev:fake    # the site at http://localhost:3000 with a scripted stand-in, no key and no cost
```

For the real model, get a free key from [Google AI Studio](https://aistudio.google.com/api-keys), copy `.env.example` to `.env`, put the key in it, and run:

```
npm run dev         # the site with real Gemini, where you can test your own label
npm run record      # records the runs that play on the home page
npm run validate    # compares one dummy with the 359 patients (540 short model calls, can be continued the next day)
npm run gallery     # takes 3:2 screenshots with the Chrome or Edge on your computer
npm run preflight   # checks for placeholder data, leaked keys and broken links
```

Without billing on the Google project, this costs nothing. The scripts spread their calls out to stay inside the free quota. Google may use free-quota text to improve its products, so only enter made-up labels. The Gemini API is for people aged 18 or older, and Google does not offer it [everywhere](https://ai.google.dev/gemini-api/docs/available-regions).

The stand-in follows a few simple rules. It is not a language model, and the page marks its output as placeholder data.

## Deploy

Push to GitHub and import the repository in Vercel. No build settings and no environment variables are needed. Then run `npm run preflight -- https://your-site.vercel.app`.

**The public site only plays recorded runs.** It has no key, so there is nothing to leak and nothing to pay. The function answers every live request with "switched off".

To offer live tests to everyone, use a paid Gemini project (Google requires that for users in the European Economic Area, Switzerland and the UK), set `LIVE` to `true` in [`public/settings.js`](public/settings.js), update the privacy page, set a spend cap in Google AI Studio, add a Vercel Firewall rate limit for `/api/dosetown`, and set these variables in Vercel:

| Setting | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | none | Kept on the server only |
| `DOSETOWN_LIVE` | off | `on` allows live tests |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Any Gemini model with JSON output |
| `GEMINI_RPM` | no limit (12 on your computer) | Spreads calls out, in calls per minute |
| `LIMIT_PER_VISITOR_HOUR` | 200 | Model calls per visitor and hour. A full run uses up to 31, not counting retries |
| `LIMIT_PER_DAY` | 2000 | Model calls per server instance and day |

## How real are the dummies?

The page `/how-real` compares the "Limited vocabulary" dummy with the patients from the study, whatever the result is.

- The dummy misses each uncommon word as often as the middle of the patient's REALM band missed its words: 4%, 20% and 67%. Nothing is fitted to the study's results.
- We first planned to tune this rate on the three atenolol labels. We dropped that before the test, because the dose still looked clear to us with their uncommon words hidden. The dummy was not changed after the result was known.
- Every possible mask of the ten labels (27 texts) is read 20 times and weighted by its exact probability.
- The main comparison uses the seven metformin and glyburide labels in three reading groups: 21 points. It reports Spearman correlation and mean absolute error, next to the error of a constant guess.

**The result was poor.** With `gemini-3.5-flash-lite`, the dummy was 21.6 points away from the patients on average, and the rank correlation was 0.20. Guessing 82% every time would have been 13.7 points away, so a constant guess did better than the dummy.

It goes wrong in both directions. "Take 1 pill by mouth every 12 hours." confused the most patients, but all its words are common, so the dummy always reads it right. With "tablet" hidden, "Take one ▢ by mouth once daily." was read wrong 20 out of 20 times, although 74% of the low readers in the study understood the full label. A dummy that fails points to a word worth checking. It does not predict how many people will misread a label.

## Limits

- One medicine in tablets, pills or capsules, with a fixed dose. No discharge sheets, no several medicines, no "as needed" doses, no advice on when to get help. English only.
- The dummies are simple rules, not people. Only one of the six has been compared with patient data, and it matched poorly. The other five are assumptions.
- Each dummy reads each version once, and a language model does not always answer the same way. A pass can be luck.
- The study measured understanding, not what patients did at home. The model may have read the paper during training.
- The fact lock compares text. It cannot judge whether a label is medically right.
- "Morning" and "evening" can be a clinical choice. Dosetown lists every time of day that a rewrite adds, so that a pharmacist can confirm it.

## Security and privacy

- No accounts, cookies, database, analytics or third-party requests.
- The public site has no key and sends nothing to an AI service. Live tests are off by default on the server too.
- The label is treated as data: markers are stripped, answers must match a schema, and code checks them again.
- Only error codes are logged, never text from a visitor or a message from Google.
- Strict security headers with no inline code. See [`vercel.json`](vercel.json) and the [privacy page](public/privacy.html).

## Use of AI

- **Gemini** (`gemini-3.5-flash-lite`) is the model inside Dosetown. It reads the plan, acts for the dummies and rewrites labels.
- **Claude** helped with the idea, the code, the design, the tests and the texts.

## Credits

- Patient data: Davis TC, Federman AD, Bass PF, et al. Improving patient understanding of prescription drug label instructions. *J Gen Intern Med.* 2009;24(1):57-62.
- Fonts: Atkinson Hyperlegible Next and Mono, SIL Open Font License ([`OFL.txt`](public/fonts/OFL.txt)).

Built for the AI for Humanity hackathon, December 2026.
