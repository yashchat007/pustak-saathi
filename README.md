# Pustak Saathi

Pustak Saathi helps people read more books and remember them. Upload a PDF, or open a built-in sample, then get a short summary, natural spoken audio, a comprehension quiz with Review Missed, and voice or text Ask the Book in 10 Indian languages.

**Live app:** https://pustak-saathi.apps.grok.bot

Sarvam Year-End Hackathon | Track: Resolution 01: Read More Books - Build something that helps people read more and remember it

## Track alignment

Resolution 01 asks for something that helps people **read more** and **remember it**. Pustak Saathi covers both.

**Read more.** A reader can upload any PDF book, or open Eidgah or Pride and Prejudice, and get a concise summary in one of 10 Indian languages. Listen turns that summary into native spoken audio, so the book can be finished by reading or by ear.

**Remember it.** After the summary, the reader takes a 5-question comprehension quiz, retries misses in Review Missed, and can ask the book a follow-up by voice or text. Those steps turn a finished summary into active recall.

## Does it work

Try the full flow at https://pustak-saathi.apps.grok.bot

1. Choose an output language (Hindi is the default). Upload a PDF, or open a sample book. Text PDFs are read in the browser. Scanned PDFs go through Document AI.
2. Request the summary. Read the short summary with A-/A+ text sizing and the scroll-progress bar, press Listen in the top audio player, or press Show in English.
3. Track your Read -> Listen -> Ask -> Quiz progress in the compact book rail, and switch between all 10 languages or open another book anytime.
4. Ask the Book by typing or speaking. Read the grounded answer and source quote, press Explain this for a simpler answer, or press Play answer.
5. Answer the 5 quiz questions by typing or speaking, retake the quiz after finishing, and open Review Missed to retry anything marked partly or wrong.

![Landing screen with interactive open book, language picker, PDF upload, and sample books](docs/screenshots/landing.png)

Landing screen. Choose a language, upload a PDF, or start with a sample book.

![Book view showing a Hindi summary of Eidgah, top audio player, progress rail, Ask the Book, and quiz](docs/screenshots/book-view.png)

Book view after the summary is ready. The audio player sits at the top of the summary, the Read -> Listen -> Ask -> Quiz rail tracks progress, and Ask the Book sits above the quiz on the right.

## How Sarvam AI is used

Sarvam is at the heart of the project. Summaries, OCR, speech, translation, grading, and long-book search all call Sarvam. Each row maps a product to its role and the repo path that calls it.

| Product | Model or API | Role in the user flow | Called from |
| --- | --- | --- | --- |
| Sarvam 105B | `sarvam-105b` | Writes summaries, quiz questions, and Ask the Book answers. Also grades when Prism is unavailable, or when Prism returns wrong. | `POST /api/summarize` via `lib/summarize.ts`; `POST /api/quiz` via `lib/quiz.ts`; `POST /api/ask` via `lib/qa.ts`; `POST /api/grade` via `lib/grade.ts`. Chat calls live in `lib/sarvam.ts`. |
| Sarvam Prism | `sarvam-prism` | First-pass grader for quiz and Review Missed. Returns correct, partly, or wrong. | `POST /api/grade` via `lib/grade.ts` and `gradeWithPrism` in `lib/sarvam.ts`. |
| Document AI | `sarvam-vision-v1` | Reads scanned PDFs that have no extractable text layer. | `POST /api/doc` and `POST /api/doc/start` via `lib/doc-route.ts` and `lib/doc-parse.ts`; job polling on `GET /api/doc/status`. |
| Saaras v4 | `saaras:v4` | Transcribes spoken Ask the Book questions. Also used if Dictate cannot transcribe a spoken quiz or Review Missed answer. | `POST /api/transcribe` via `lib/stt.ts`. Ask the Book uses engine `saaras`. Dictate fallback is in `lib/dictate.ts`. |
| Dictate | `/v2/dictate` | Transcribes spoken quiz and Review Missed answers. | `POST /api/transcribe` with engine `dictate`, via `lib/dictate.ts`. |
| Bulbul v4 Flash | `bulbul:v4-flash` | Speaks the summary after Listen, and speaks Ask the Book answers after Play answer. | `POST /api/tts` via `lib/tts.ts` and `synthesizeMp3` in `lib/sarvam.ts`. Audio parts are served from `GET /api/audio`. |
| Sarvam Translate | `sarvam-translate:v1` | Translates the summary into English on Show in English. | `POST /api/translate` via `lib/translate.ts`. |
| Mayura | `mayura:v1` | Fallback translator if Sarvam Translate fails. | Same `POST /api/translate` path in `lib/translate.ts`. |
| Embeddings | `embeddinggemma-2` | Ranks book chunks by meaning so Ask the Book can search long books (over 60,000 characters). | `POST /api/prepare-ask` and `POST /api/ask` via `lib/qa.ts` and `lib/embeddings.ts`. |

## Originality

Pustak Saathi is a zero-friction Indian-language book companion: Document AI for scanned PDFs, localized summaries with native audio and A-/A+ sizing, a Read -> Listen -> Ask -> Quiz progress rail with a persistent reading streak, active-recall quizzes with Retake Quiz and Review Missed, and voice Q&A grounded in the book. The reader can start from any PDF or a sample, stay in one of 10 Indian languages, and move from reading to remembering without leaving the page.

## Languages

Hindi (default), Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi, and Odia.

Scanned PDFs can be read in English or any of those 10 languages.

## Limits

- Text PDFs: up to 25 MB.
- Scanned PDFs: up to 4 MB and 20 pages.
- Book text: up to 200,000 characters.

## Run locally

Requires Node.js 20 or newer.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `SARVAM_API_KEY` | Yes | Sarvam API key used by every Sarvam call. |
| `DATABASE_URL` | No | Postgres URL for caching summaries, quizzes, audio, embeddings, and progress. If unset, the app also checks `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `DATABASE_URL_UNPOOLED`, and `POSTGRES_URL_NON_POOLING`. Without a database, cache stays in memory for the current process. |
| `APP_HOST` | No | Extra allowed host for same-app request checks, for example `pustak-saathi.apps.grok.bot`. Local `npm run dev` does not need this. `NEXT_PUBLIC_APP_URL` is accepted as an alternate. |

Set the required key in the shell, or in a local `.env` file that Next.js will load:

```bash
export SARVAM_API_KEY=your_sarvam_api_key
# optional
export DATABASE_URL=postgres://user:password@localhost:5432/pustak_saathi
```

### Start the app

```bash
npm install
npm run dev
```

Open http://localhost:3000.

### Checks

```bash
npm run lint
npm run typecheck
npm test
```
