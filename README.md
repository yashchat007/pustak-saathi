# Pustak Saathi

Pustak Saathi helps people finish and remember books in Hindi. Upload a PDF, read a short Hindi summary, and listen to it.

This is stage 1 of the Sarvam Year-End Hackathon entry (Read More Books track). Quiz, voice answers, grading, and saved review come in later stages.

## Sarvam products used

- Sarvam 105B (`sarvam-105b`) for the Hindi summary
- Bulbul v4 Flash (`bulbul:v4-flash`) for Hindi MP3 audio

Later stages add Saaras, Document AI, Sarvam Prism, and optional Mayura.

## Setup

1. Install Node.js 20 or newer.
2. Set `SARVAM_API_KEY` in the environment. On Grok Build Apps, add it in the app Secrets section. Do not commit the key.
3. Optional: set `DATABASE_URL` (or `POSTGRES_URL`) if you want summary and audio caching. The app still runs without a database.
4. Install and start:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Useful checks:

```bash
npm run lint
npm run typecheck
npm test
```

Progress is saved in the app's built-in Postgres database.

Live link: coming after publish.

Built with help from AI coding agents.
