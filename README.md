# Pustak Saathi

Upload a book as a PDF, or try a sample book, then get a short summary in one of 10 Indian languages. Summary audio and Show in English run only when you press those buttons. You can take a quiz, review missed questions, and ask the book a question.

Live: https://pustak-saathi.apps.grok.bot

## Sarvam products used

- Sarvam 105B for summaries, quizzes, Ask the Book, and grading fallback
- Sarvam Prism for grading answers
- Bulbul v4 Flash for summary and answer audio, after Listen or Play answer
- Saaras v4 for spoken Ask the Book questions, and as a Dictate fallback
- Dictate for spoken quiz and Review Missed answers
- Mayura and Sarvam Translate for Show in English
- Document AI for scanned PDFs
- Token Factory EmbeddingGemma 2 for long-book Ask the Book ranking

## Languages

Hindi, Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi, and Odia. Hindi is the default. Scanned-PDF input language is Hindi or English.

## Run it yourself

1. Install Node.js 20 or newer.
2. Set `SARVAM_API_KEY` to your Sarvam API key.
3. Optional: set `DATABASE_URL` to a Postgres database to cache summaries, quizzes, audio, and progress.
4. Run:

```bash
npm install
npm run dev
```
