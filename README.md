# Live Quote

A quote is a private web page that a seller and a client open at the same time. They see each other online, discuss each price and change the quote together until they agree.

**Try it: https://live-quote.onrender.com**

The site creates a sample quote for you. To play both sides, open the quote, click **Copy client link** and paste the link into a private window. Your normal window is the seller and the private one is the client.

## The problem

Small firms send a quote and then negotiate through days of emails. They cannot tell whether the client has read the quote, or what is stopping the sale.

Live Quote puts the quote, the discussion and the agreement on one page. It also shows the seller what the client is reading.

## How it works

In this example, Sam sells a website to Sarah.

### 1. Sam creates the quote

Sam fills in a form and checks the result. After this step the text and the items are fixed, but prices can still change.

![The review step, with a website for £4,000 and optional training for £500](docs/1-create.png)

### 2. Sam sends the link and sees Sarah reading

Sam copies a secret link and sends it to Sarah, for example by email. When Sarah opens it, Sam sees that she is online, which section she is reading and how long she has spent on pricing. A notice on the page tells Sarah what is tracked.

![Sam's page, showing that Sarah is online and reading pricing](docs/2-watch.png)

### 3. They negotiate

Sarah suggests £3,500 for the website and says that her budget is tight. Sam sees it without refreshing, and can approve it, reject it or counter with another price.

![Sam's page, showing Sarah's suggestion and a new message](docs/3-negotiate.png)

If Sam is not sure what to do, the **What should I do next?** button suggests an action and drafts a message. Only Sam sees this, and nothing is sent automatically.

![The suggested action: call to discuss what to remove, with a draft message](docs/suggested-action.png)

### 4. Sarah accepts

Sam counters with £3,700. Sarah removes the training and accepts. The quote is now locked for both of them, but they can still send messages.

![Sarah's page, showing the accepted quote at £3,700](docs/4-agree.png)

## Architecture

One Node server provides the pages, the API and the live updates. The data is in a Postgres database.

| Part | Built with | Folder |
|---|---|---|
| Pages | React, Vite | `web` |
| Server | Node, Express, `ws` for WebSockets | `server` |
| Database | Postgres, 6 tables | `server/schema.sql` |
| Suggested action | OpenAI | `server/playbook.ts`, `server/advice.ts` |
| Tests | Node's own test runner | `test` |

Everything is written in TypeScript. This is what happens when someone changes a quote:

1. The page sends the change to the server over HTTP.
2. The server checks the permission, saves the change and calculates the new total.
3. The server tells both pages that something changed, over a WebSocket (a connection that stays open).
4. Both pages load the latest quote.

## Key decisions

* **Save first, then announce.** The live message only says that something changed. If the connection drops, nothing is lost, because the page reconnects and loads the latest quote.
* **Nobody agrees to an old price.** Each quote has a version number, which goes up when a price, a quantity or an optional item changes. If Sarah accepts a version that is out of date, the server refuses.
* **The server decides.** It checks every permission and calculates every total, in whole pence to avoid rounding errors.
* **Fixed rules first, then AI.** Plain code finds which of 8 rules match, for example "the suggested price is more than 10 percent lower". The AI can only choose one of those rules and write a draft. The server refuses a draft that contains a price. If the AI fails or takes over 8 seconds, the seller sees the first matching rule.
* **No login.** A cookie in the browser identifies the seller. The secret link identifies the client.

All the product rules are in [CLAUDE.md](CLAUDE.md).

## Run it on your computer

You need Node 22.18 or a later version of Node 22, and an empty Postgres database.

1. Download the project and install its packages:

   ```
   git clone https://github.com/abdelmalek-maskri/live-quote.git
   cd live-quote
   npm ci
   ```

2. Copy the example settings with `cp .env.example .env`, then fill in `.env`:

   | Setting | Value |
   |---|---|
   | `DATABASE_URL` | The address of your database, such as `postgres://user:password@localhost:5432/livequote` |
   | `OPENAI_API_KEY` | Your OpenAI key. Without it, the suggested action uses only the fixed rules |
   | `AI_MODEL` | The OpenAI model to use |
   | `PORT` | The port of the site, 3000 in the example |

3. Build and start it. The server creates the tables itself.

   ```
   npm run build
   npm start
   ```

4. Open http://localhost:3000.

To run the tests, use `npm test`. They need Postgres installed on your computer, and they create their own temporary database, so they never touch yours.

## Limits

* **The link is the key.** Anyone who has the client link can act as the client.
* **The seller depends on one browser.** A seller who clears their cookies loses access to their quotes.
* **One server only.** The list of who is online is kept in the server's memory, so the app cannot yet run on several servers.
* **Tracking is approximate.** The page reports every 5 seconds, so a few seconds can be missed. A hidden tab counts as offline.
* **Pounds only, without VAT.**
* **Not included:** payments, sending emails, file uploads and user accounts.
