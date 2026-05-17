# WhatsApp AI Assistant (Production-Ready)

A minimal Node.js backend: **WhatsApp text in → Gemini AI → WhatsApp text out**.

| Layer | Technology |
|-------|------------|
| Server | Node.js + Express |
| HTTP client | Axios |
| AI | Google Gemini `gemini-1.5-flash` |
| Messaging | Meta WhatsApp Cloud API |

No frontend. No database. Single file: `index.js`.

---

## How it works

```
User (WhatsApp)
    → Meta Cloud API
    → POST /webhook (your server)
    → generateGeminiResponse(message)
    → sendWhatsAppMessage(user, reply)
    → User receives AI reply
```

---

## Prerequisites

- **Node.js 18+**
- **Google Gemini API key** — [Google AI Studio](https://aistudio.google.com/apikey)
- **Meta Developer account** — [developers.facebook.com](https://developers.facebook.com/)
- **HTTPS URL** for webhooks (ngrok for local dev, or a deployed host for production)

---

## Step 1 — Install

```bash
cd whatsapp-ai-app
npm install
```

---

## Step 2 — Environment variables

Copy the example file:

```bash
# Windows
copy .env.example .env

# macOS / Linux
cp .env.example .env
```

Edit `.env`:

```env
GEMINI_API_KEY=AIza...
WHATSAPP_TOKEN=EAAx...
VERIFY_TOKEN=my_secret_verify_string_123
PHONE_NUMBER_ID=123456789012345
PORT=3000
```

| Variable | Description | Where to find it |
|----------|-------------|------------------|
| `GEMINI_API_KEY` | Google AI API key | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| `WHATSAPP_TOKEN` | Permanent or temporary access token | Meta App → WhatsApp → API Setup |
| `VERIFY_TOKEN` | Any secret string **you choose** | Must match Meta webhook config exactly |
| `PHONE_NUMBER_ID` | WhatsApp phone number ID (not the phone number itself) | Meta App → WhatsApp → API Setup |
| `PORT` | Server port (optional, default `3000`) | — |
| `GRAPH_API_VERSION` | Meta Graph API version (optional, default `v21.0`) | — |

---

## Step 3 — Create Meta WhatsApp app

1. Go to [Meta for Developers](https://developers.facebook.com/) → **My Apps** → **Create App**.
2. Choose **Business** (or an app type that supports WhatsApp).
3. Add product **WhatsApp** → click **Set up**.
4. Open **WhatsApp** → **API Setup**:
   - Copy **Phone number ID** → `PHONE_NUMBER_ID`
   - Copy **Temporary access token** (testing) → `WHATSAPP_TOKEN`
5. Under **Send and receive messages**, add your personal phone as a **test recipient** (required for the test number).

---

## Step 4 — Run the server

```bash
node index.js
```

Expected output:

```
[Server] Listening on http://localhost:3000
[Server] Webhook: http://localhost:3000/webhook
[Server] Health:  http://localhost:3000/health
```

Verify health: open `http://localhost:3000/health` → `{"status":"ok",...}`

---

## Step 5 — Expose localhost (development)

Meta requires **HTTPS** for webhooks. Use ngrok:

```bash
ngrok http 3000
```

Copy the **HTTPS** URL, e.g. `https://a1b2c3.ngrok-free.app`.

Your webhook callback URL is:

```
https://a1b2c3.ngrok-free.app/webhook
```

> Keep `node index.js` and `ngrok` running while testing.

---

## Step 6 — WhatsApp webhook setup (Meta dashboard)

1. Meta App → **WhatsApp** → **Configuration** (or **Webhook** under API Setup).
2. Click **Edit** next to Webhook.
3. Fill in:
   - **Callback URL:** `https://YOUR-PUBLIC-URL/webhook`
   - **Verify token:** exact same string as `VERIFY_TOKEN` in `.env`
4. Click **Verify and save**.
   - Meta sends `GET /webhook?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...`
   - Your server returns the `hub.challenge` if the token matches.
5. Under **Webhook fields**, subscribe to:
   - **messages** ✓

### Verification checklist

| Check | Expected |
|-------|----------|
| Server running | `node index.js` with no startup errors |
| Public HTTPS URL | ngrok or deployed host |
| Callback URL ends with `/webhook` | Yes |
| `VERIFY_TOKEN` matches Meta | Character-for-character |
| **messages** field subscribed | Yes |
| Terminal on verify | `[Webhook] Verification successful` |

---

## Step 7 — Test end-to-end

1. From your phone, send a **text** message to the WhatsApp Business test number.
2. Watch server logs:

```
[Webhook] Incoming POST
[Message] From 91xxxxxxxxxx: Hello
[Gemini] Response generated
[WhatsApp] Message sent
[Message] Reply delivered to 91xxxxxxxxxx
```

3. You should receive the Gemini reply on WhatsApp within a few seconds.

**Supported:** text messages only.  
**Ignored:** images, audio, video, stickers, documents, etc.

---

## Production deployment

1. Deploy `index.js` to any Node host (Railway, Render, Fly.io, VPS, etc.).
2. Set all env variables in the host dashboard (never commit `.env`).
3. Set Meta webhook **Callback URL** to:
   ```
   https://your-domain.com/webhook
   ```
4. Replace the **temporary** WhatsApp token with a **System User** long-lived token.
5. Use `GET /health` for uptime monitoring.

### Built-in production behaviors

- Immediate `200` on webhook POST (prevents Meta retries from blocking)
- In-memory **duplicate message** skip (handles Meta retries, no DB)
- **4096 character** limit enforced for WhatsApp text
- Request **timeouts** on external APIs
- **Graceful shutdown** on `SIGTERM` / `SIGINT`
- User-friendly fallback message on errors

---

## Web chat UI

A ChatGPT-style dark mode chat runs in the browser.

### Setup

1. Ensure `GEMINI_API_KEY` is set in `.env`
2. Start the server: `node index.js`
3. Open **http://localhost:3001** (or your `PORT`)

### File structure

```
whatsapp-ai-app/
├── index.js              # Express backend + API routes
├── public/
│   ├── index.html        # Chat UI
│   ├── css/style.css     # Dark mode styles
│   └── js/app.js         # Frontend logic
├── package.json
├── .env.example
└── README.md
```

### API

| Method | Path | Body | Response |
|--------|------|------|----------|
| `POST` | `/chat` | `{ "message": "Hello" }` | `{ "success": true, "reply": "..." }` |

## Project structure

```
whatsapp-ai-app/
├── index.js          # Full backend (run with: node index.js)
├── public/           # Chat frontend
├── package.json
├── .env.example      # Template — copy to .env
├── .env              # Your secrets (gitignored)
├── .gitignore
└── README.md
```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| `Missing env variables` on start | Create `.env` from `.env.example` and fill all four required keys |
| Webhook verify fails (403) | `VERIFY_TOKEN` must match Meta exactly; restart server after `.env` change |
| No POST logs when messaging | Subscribe to **messages** webhook field; URL must be HTTPS |
| Gemini error / empty response | Invalid `GEMINI_API_KEY`; check quota at Google AI Studio |
| WhatsApp send fails | Token expired → regenerate; wrong `PHONE_NUMBER_ID` |
| Duplicate replies | Should not happen — dedup is enabled; report if it persists |
| ngrok URL changed | Update Callback URL in Meta dashboard |

---

## API reference (this server)

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/` | Service info JSON |
| `GET` | `/health` | Health check for monitors |
| `GET` | `/webhook` | Meta webhook verification |
| `POST` | `/webhook` | Receive WhatsApp messages |

---

## License

MIT
