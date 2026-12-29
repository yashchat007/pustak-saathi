# Pustak Saathi

**Read the book while you hear it, in your own language, then prove you remember it.**

Most "AI book" apps replace reading with a summary. Pustak Saathi keeps the book itself on the page. You open a real chapter, read along while Bulbul narrates it sentence by sentence, switch any page into your language in one click, tap a paragraph you did not follow, ask the book questions by voice or text, and then check what stayed with you through a spoken chapter retelling and a quiz.

**Live app:** https://pustak-saathi.apps.grok.bot

**Watch Pustak Saathi in action:** https://youtu.be/OgFVZAHZXGs

Sarvam Year-End Hackathon 2026 | Track: **Resolution 01: Read More Books** - Build something that helps people read more and remember it.

## Try it in one minute

No login and no upload needed. Open the sample story directly:

**[Open Eidgah (Premchand) in the reader](https://pustak-saathi.apps.grok.bot/?book=eidgah)**

1. Press play on the audio deck at the bottom. The sentence being spoken is highlighted as you read, and you can change the speed (0.85x, 1x, 1.25x, 1.5x).
2. Use the **मूल | हिन्दी में पढ़ें** (Original | Read in [Language]) toggle to switch the page between the original text and your language.
3. Tap any paragraph and choose **सरल भाषा में समझाएँ** (Explain in simple words) to get a simpler explanation of just that paragraph.
4. Open the companion panel (**साथी**) and ask the book a question by typing or speaking. The answer comes with a quote from the book.
5. In **दोहराव** (Recall), retell the chapter in your own words by voice or text and get a score out of 100 with what you remembered and missed.
6. Open **सार** (Recap) to generate a short recap on demand, then take the 5-question quiz and retry misses in Review Missed.
7. Switch the language at the top. All 10 languages work the same way.

You can also upload your own PDF from the home page, or open the English sample, *Pride and Prejudice (opening)*.

## Screenshots

![Pustak Saathi landing page with the golden native-script halo around the book emblem, the 10-language selector, the Eidgah and Pride and Prejudice sample books, and the PDF upload bar](docs/screenshots/landing.png)

*Landing page: the golden native-script halo, the 10-language selector, both sample books, and PDF upload.*

![Pustak Saathi book reader showing Eidgah in Hindi with the active Hindi language pill, the reader top bar, and the floating Ink Black audio deck](docs/screenshots/book-view.png)

*Book reader: Eidgah in Hindi, with the active Hindi language pill and the floating Ink Black audio deck ready for read-along playback.*

## Why

Two things stop many Indian readers from finishing books:

- **Language.** Many good books are not available in the reader's own language, and reading a second language is tiring.
- **Reading without remembering.** People finish a chapter and cannot say what happened in it.

Summaries solve neither problem well, because the reader never actually reads. Pustak Saathi is built around reading itself: hearing the narration while following the text helps with pace and pronunciation, one-click translation removes the language barrier without hiding the original, and active recall turns reading into remembering.

## What it does

| Feature | What the reader gets |
| --- | --- |
| **Read while hearing** | A chapter-by-chapter reader with a contents list, page navigation, and a persistent audio deck. The sentence being narrated is highlighted live, finished sentences stay marked, and the page follows the voice. |
| **Playback speed** | 0.85x, 1x, 1.25x and 1.5x, shared across the audio controls and remembered between visits. |
| **Saved reading position** | Each book remembers its chapter and page, so the reader continues where they stopped. |
| **1-click language switch** | Toggle any page between **Original** and **Read in [Language]** across 10 Indian languages. |
| **Tap a paragraph** | Explain just that paragraph in simpler words, translate it, or ask a question about it. Notes clear when the reader moves to another page or chapter. |
| **Ask the Book** | Grounded answers by voice or text, with a source quote from the book that ends on a clean sentence boundary. If the book does not answer the question, the app says so. |
| **Talk to a character** | Chat with a character from the book, in that character's voice, limited to what has happened up to the reader's current position so later events are not revealed. |
| **Recall** | Retell the chapter by voice or text. Sarvam 105B grades the retelling from 0 to 100 and lists what was remembered and the key points that were missed. |
| **Quiz and Review Missed** | A 5-question quiz answered by typing or speaking, graded correct, partly or wrong, with Review Missed to retry anything not fully correct. |
| **Reading habits** | A daily reading goal, a daily reading streak, and a "chapter done" stamp for finished chapters. |
| **Optional recap** | A short summary, generated only when the reader asks for it, so the recap never replaces reading. |
| **Scanned PDFs** | PDFs without a text layer are read with Sarvam Document AI. |

The design is a single editorial theme: Warm Ivory Paper, Ink Black and Rich Gold, with a slowly rotating golden native-script halo on the landing page. Headings use Noto fonts for all 10 scripts, so no language shows missing-character boxes.

## How it works

```mermaid
flowchart LR
  U[Upload a PDF or open a sample] --> T{Text layer?}
  T -->|yes| P[Read in the browser with PDF.js]
  T -->|no, scanned| D[Document AI<br/>sarvam-vision-v1]
  P --> C[Split into chapters, pages and paragraphs]
  D --> C
  C --> R[Reader page]
  R -->|listen| B[Bulbul v4 Flash<br/>narration + sentence highlight]
  R -->|Original / Read in language| TR[Sarvam Translate<br/>Mayura as fallback]
  R -->|tap paragraph: explain| L[Sarvam 105B<br/>explain mode]
  R -->|ask by voice| S[Saaras v4] --> Q[Sarvam 105B<br/>grounded answer + quote]
  E[Embeddings<br/>embeddinggemma-2] --> Q
  R -->|recall retelling| RC[Sarvam 105B<br/>score out of 100]
  R -->|quiz answer by voice| DI[Dictate<br/>Saaras as fallback] --> G[Sarvam Prism<br/>grade answer]
  G -->|unavailable| L2[Sarvam 105B<br/>fallback grader]
```

- **The book stays the source.** Ask the Book answers are checked against the book text, and the quote shown to the reader must come from the book.
- **Recaps are on demand.** Nothing is summarized until the reader asks, and the quiz is built from that recap.
- **Caching protects credits.** Audio, translations, quizzes, embeddings and progress are cached, so the same page or question is not paid for twice.

## How Sarvam AI is used

Sarvam is at the heart of the product: narration, translation, explanation, question answering, recall grading, quiz grading, speech input and scanned-PDF reading all run on Sarvam.

| Product | Model or API | What it does in Pustak Saathi | Called from |
| --- | --- | --- | --- |
| Bulbul v4 Flash | `bulbul:v4-flash` | Narrates reader pages for read-while-hearing, and speaks Ask the Book answers and recaps | `POST /api/tts` via `lib/tts.ts` and `lib/sarvam.ts`; audio served from `GET /api/audio` |
| Sarvam 105B | `sarvam-105b` | Explains a tapped paragraph, answers Ask the Book questions with a quote, replies in character chat, grades chapter Recall, writes the recap and the 5 quiz questions, and grades quiz answers when Prism is unavailable | `POST /api/ask` (`lib/qa.ts`), `POST /api/recall` (`lib/recall.ts`), `POST /api/summarize` (`lib/summarize.ts`), `POST /api/quiz` (`lib/quiz.ts`), `POST /api/grade` (`lib/grade.ts`) |
| Sarvam Translate | `sarvam-translate:v1` | Powers the 1-click Original / Read in [Language] page toggle across 10 languages | `POST /api/translate` via `lib/translate.ts` |
| Mayura | `mayura:v1` | Fallback translator when Sarvam Translate is unavailable | Same `POST /api/translate` path in `lib/translate.ts` |
| Sarvam Prism | `sarvam-prism` | First-pass grader for quiz and Review Missed answers: correct, partly or wrong | `POST /api/grade` via `lib/grade.ts` and `lib/sarvam.ts` |
| Document AI | `sarvam-vision-v1` | Extracts text from scanned PDFs that have no text layer | `POST /api/doc`, `POST /api/doc/start`, `GET /api/doc/status` via `lib/doc-route.ts` and `lib/doc-parse.ts` |
| Saaras v4 | `saaras:v4` | Transcribes spoken Ask the Book questions, and spoken quiz answers if Dictate cannot | `POST /api/transcribe` via `lib/stt.ts` |
| Dictate | `/v2/dictate` | Transcribes spoken quiz and Review Missed answers | `POST /api/transcribe` via `lib/dictate.ts` |
| Embeddings | `embeddinggemma-2` | Ranks book passages by meaning so Ask the Book can search long books | `POST /api/prepare-ask` and `POST /api/ask` via `lib/embeddings.ts` and `lib/qa.ts` |

## Track alignment

Resolution 01 asks for something that helps people **read more** and **remember it**.

- **Read more.** Real chapters stay on the page. Read-while-hearing, one-click translation into 10 languages, and tap-to-explain make longer reading easier, including for readers who find a second language hard.
- **Remember it.** Chapter Recall scores the reader's own retelling, the quiz and Review Missed test understanding, and the daily goal and streak bring the reader back the next day.

## Originality

Pustak Saathi is a reading companion, not a summarizer. It combines synced read-along narration, a one-click language toggle that keeps the original one tap away, paragraph-level explanations, grounded voice questions, spoiler-safe character chat, and a scored chapter retelling in one reader. Summaries are kept as an optional recap.

## Languages

Hindi (default), Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi and Odia.

## Limits

- Text PDFs: up to 25 MB, read in the browser.
- Scanned PDFs: up to 4 MB and 20 pages, read with Document AI.
- Book text: up to 200,000 characters.
- The quiz is generated from the on-demand recap, so the recap has to be generated before the quiz opens.

## Run locally

Requires Node.js 20 or newer.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SARVAM_API_KEY` | Yes | Sarvam API key used by every Sarvam call |
| `DATABASE_URL` | No | Postgres URL for caching audio, translations, quizzes, embeddings and progress. Without a database, the cache stays in memory for the current process |
| `APP_HOST` | No | Extra allowed host for same-app request checks in production |

```bash
export SARVAM_API_KEY=your_sarvam_api_key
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

## Built with

Next.js, React, TypeScript, PDF.js, Postgres and Sarvam AI.

Summaries, translations, quizzes and audio are cached in Postgres, keyed by a hash of the book file, so a book is only processed once.
