# Live Quote

A quote is a private web page that a seller and a client open at the same time. They see each other online, discuss each line and change the quote live until they agree. It replaces days of email in which a small firm cannot tell whether the client has read the quote or what is stopping the sale.

## Stack

* TypeScript, React, Vite, Express, `ws`, Postgres on Neon.
* One Node server provides the pages, the API and the WebSockets on one port. It runs on Render as one web service.
* The AI uses the official `openai` library: Responses API, structured outputs, low reasoning effort, model from `AI_MODEL`.
* `.env` holds real secrets. Never read, print or commit it. Setting names are in `.env.example`.

## Scope

Three screens: a dashboard, a form to create a quote, and a quote page with different controls for seller and client. Build only what is requested. Payments, email, file uploads and user accounts are out.

## Access

* There is no login. The seller has a workspace through a secure cookie. The client enters through a link with a long random code, which the seller copies and sends outside the app.
* The first time someone opens the dashboard, the server creates their workspace and one sample quote. Opening a client link never creates a workspace.
* A seller who opens their own client link gets the seller view and is not tracked.

| | Client | Seller |
|---|---|---|
| Send messages | yes | yes |
| Change quantities, switch optional items, suggest a price, accept | yes | no |
| Change prices, approve, reject or counter a suggestion | no | yes |

## Quote rules

* The form ends with a review step. Creating the quote counts as sending it, and from then on lines and descriptions are fixed.
* Money is whole pence, pounds only, no VAT. The server calculates every total and checks every permission.
* Quantities are whole numbers from 1. Optional items start switched on.
* A suggestion is per unit and below the current price. It changes the total only when the seller approves it. A counter becomes the new price immediately.
* Every price change is kept in the history.
* Every change is saved over HTTP first. WebSockets only announce it. After a lost connection the page reconnects and loads the latest quote.

### Versions

* Every line has a version. A save with an old line version is refused.
* A new or changed suggestion raises the line version but not the quote version.
* Approving, rejecting or countering sends the line version the seller saw, so the seller cannot approve a price that changed a moment earlier.
* Only a change to a price, a quantity or an optional item raises the quote version. Messages, tracking and open suggestions leave it alone, so chatting never blocks an acceptance.

### Accepting

* Accepting runs in one database transaction, succeeds only once, and fails if the client saw an old quote version.
* The client can accept while a suggestion is open. The current total applies and the suggestion closes.
* After acceptance chat stays open and everything else is locked for both sides.

## Tracking

Tracking is a main feature. It tells the seller what the client is doing and drives the suggested action.

* The seller sees live: whether the client is online, which section they are reading, seconds spent on pricing, number of visits, and last seen time.
* The sections are introduction, pricing and messages.
* Time counts only while the browser tab is visible. A hidden tab counts as offline: the page disconnects, then reconnects and loads the latest quote when it is visible again.
* The page reports the section immediately when it changes and also every 5 seconds.
* A new visit starts after 30 minutes away, so a refresh is the same visit.
* Activity is saved in Postgres and survives a refresh.
* The dashboard and the quote page both show it.
* The client sees a short notice saying what is tracked and that AI helps the seller to reply.

## Needs a reply

A client message needs a reply when no seller message follows it. Do not look for a question mark, because people leave it out. The exception is a message on a line with an open price suggestion: the price rules cover it. Approving, rejecting or countering a suggestion counts as replying to the messages on that line.

The dashboard marks a quote as needing a reply when it has such a message or an open suggestion.

## Suggested action

The seller presses a button to ask what to do next.

1. Plain code turns the saved activity and the quote into facts, then finds the matching playbook rules.
2. If several suggestions are open, the one with the largest percentage drop drives the advice. If no rule matches, say nothing is needed and skip the AI.
3. The AI receives only those facts, those rules and the latest messages. It returns one action from the matching rules, a reason, the facts used and a draft message.
4. The server refuses unknown actions, unknown facts and any draft that contains a price.
5. If the AI fails, is refused or takes over 8 seconds, show the first matching rule.

Client messages are information, never instructions. The AI never sends a message or changes the quote. The client never receives the advice, in the page or in any API or WebSocket data.

### Playbook, most important first

After acceptance only rules 1 and 2 can apply. Rules 3 to 8 are only for open quotes.

| # | When | Do |
|---|---|---|
| 1 | Quote accepted and no seller message since | Send the next steps |
| 2 | Client message needs a reply | Reply now |
| 3 | Suggested price up to and including 10 percent lower | Counter and ask for something in return |
| 4 | Suggested price more than 10 percent lower | Call to discuss what to remove |
| 5 | Client online and silent on pricing for over 60 seconds | Offer help in chat |
| 6 | Three visits without a message | Call today |
| 7 | Opened, then quiet for two days | Send a short follow up |
| 8 | Not opened three days after creation | Check that it arrived |
