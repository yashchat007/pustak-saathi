# Pustak Saathi

Upload a book as a PDF, get a short Hindi summary, and listen to it.

Live: https://pustak-saathi.apps.grok.bot

## Sarvam products used

- Sarvam 105B for the Hindi summary
- Bulbul v4 Flash for the Hindi audio
- Sarvam 105B for the quiz questions
- Sarvam Prism for grading answers
- Saaras for voice answers and questions

## Run it yourself

1. Install Node.js 20 or newer.
2. Set `SARVAM_API_KEY` to your Sarvam API key.
3. Optional: set `DATABASE_URL` to a Postgres database to cache summaries and audio.
4. Run:

```bash
npm install
npm run dev
```
