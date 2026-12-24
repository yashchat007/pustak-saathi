# Rules for coding agents

- Never use on-screen browser, computer-use or visual testing helpers.
- Never open or test the live site (pustak-saathi.apps.grok.bot).
- Never make real Sarvam API calls. Use mocked fetch in tests.
- Test only with: npm run lint, npm run typecheck, npm test.
- When republishing, only use the specific model named in the config, and never call any other model, sub-agent or helper.
- Never push to main. Work on a new branch and open a pull request.
- Do nothing on publish or deploy events. Only act when asked.
