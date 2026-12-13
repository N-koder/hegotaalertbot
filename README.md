# Hegotá Mascot Tracker & Telegram Bot

Live dashboard and Telegram alert bot for monitoring the Ethereum Magicians thread **Mascot needed for Hegotá upgrade** (`t/28327`, EIP-8066).

## Features
- Tracks Post #1 wiki shortlist edits, new replies, and official EIP-8066 polls.
- Sends instant Telegram alerts to the admin chat whenever changes or polls are detected.
- Supports Telegram bot commands (`/start`, `/status`, `/check`, and admin-only `/users`).
- Configurable background check interval (default: `60` seconds).
- Zero external npm dependencies (built on Node.js 22+).

## Local Run
```bash
npm start
```
Then open `http://127.0.0.1:3456`.

## Deploy on Render (Free Tier)
1. Push this repo to GitHub (never commit `data/`).
2. Stop any local instance using the same `TELEGRAM_BOT_TOKEN` (Telegram only allows one polling instance per bot).
3. In Render: **New + → Web Service** (or Blueprint using `render.yaml`).
   - **Runtime:** Node
   - **Build Command:** *(empty)*
   - **Start Command:** `npm start`
4. Set environment variables in Render:
   - `TELEGRAM_BOT_TOKEN` — your bot token from `@BotFather`
   - `TELEGRAM_CHAT_ID` — your admin Telegram Chat ID
   - `CHECK_INTERVAL_SECONDS` — `60` (or `30`)
   - `LOCK_SETTINGS` — `true` (prevents public visitors from viewing or editing bot settings)
5. Optional: Add a free UptimeRobot / cron-job.org ping every 5 minutes to `https://<your-service>.onrender.com/api/health` so the free Render service doesn't sleep after 15 minutes of inactivity.
