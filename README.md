# Dan: customer ordering

The site a shop's customers order from. They open the shop's link (or scan its QR code), see the bilingual menu with allergens, order for collection (or, from a table's QR code, to eat in), pay by card or at the counter, and follow their order live until it is ready.

One copy of this site serves every shop. Every shop can always be ordered from at `https://order.dan.partners/<shop>` (its address name, for example `https://order.dan.partners/goldendragon`), and also at its own address (`https://<shop>.dan.partners`, or the shop's own domain). It talks to the [Dan cloud](https://github.com/DanPartners/cloud)'s one address, `https://cloud.dan.partners`, naming the shop it was opened for; that shop's own **public API** (the shop's rules, which the cloud runs for every shop) answers (DAN-45). The owner's side is the [dashboard](https://github.com/DanPartners/dashboard).

This repository is open source (MIT). It holds no secrets and needs none.

It has its own look (RK, 2 Dec 2026, DAN-100): warm paper, white cards, the shop's colour leading, and things that move as they change, with page transitions. Since DAN-114 its look and motion follow the wiki's UI and Motion Standard, the rules taken from the counter demo on the Dan website: see [Motion](#motion). The basket is a **paper bill** (DAN-101): it peeks from the bottom of the menu, slides up to be read, confirmed and paid, and once it is sent lifts away onto the order's own page; see [The paper bill](#the-paper-bill). The demo shops come from the Dan cloud like any shop (DAN-110): **Takoyaki Party** at `order.dan.partners/demo`, **Pearl Party** at `/pearl-party` and **Golden Dragon** at `/golden-dragon`; see [The demo shops](#the-demo-shops).

## Run

```bash
npm install
```

```bash
NEXT_PUBLIC_DAN_CLOUD_URL=http://localhost:2290 NEXT_PUBLIC_DAN_SHOP=goldendragon npm run dev
```

Open [http://localhost:3001](http://localhost:3001). `NEXT_PUBLIC_DAN_CLOUD_URL` is a Dan cloud (here one run locally); `NEXT_PUBLIC_DAN_SHOP` names the shop, by its address name, since `localhost` names none. When it is set, the site works as on a shop's own address: no shop in the path.

To try the shared address locally, leave `NEXT_PUBLIC_DAN_SHOP` out and name `localhost:3001` as the shared host:

```bash
NEXT_PUBLIC_DAN_CLOUD_URL=http://localhost:2290 NEXT_PUBLIC_DAN_ORDER_HOST=localhost:3001 npm run dev
```

Then open `http://localhost:3001/goldendragon`. The cloud must accept this site as the shop's own (`DAN_SHOP_SITE=http://localhost:3001`). Without `NEXT_PUBLIC_DAN_CLOUD_URL` every shop's pages say the site is not connected to a shop yet, the demo shops' too, and the site's security policy lets it call no API.

```bash
npm test          # basket, API client, live channel, colour rules, checkout steps
npm run lint
npm run build
```

The end-to-end tests are under [Tests](#tests).

**The demo shops** come from the cloud like any shop (DAN-110): a Dan cloud makes Takoyaki Party (`demo`), Pearl Party (`pearl-party`) and Golden Dragon (`golden-dragon`) when it starts (DAN-105). With a local cloud running and the site on the shared host as above, open `http://localhost:3001/demo`. The cloud must accept this site for every shop (`DAN_ORDER_SITE=http://localhost:3001`).

## Deploy

**On Vercel (how shops run it, DAN-45).** One Vercel project for every shop, with `NEXT_PUBLIC_DAN_CLOUD_URL=https://cloud.dan.partners` and nothing else needed. Its domains are `order.dan.partners` (the shared ordering address), `*.dan.partners` (every shop's address) and each shop's own domain. Ryan creates the project, and the DNS and domains are in the cloud's DEPLOY.md, step 7. Nothing is set per shop.

**Shop addresses.** The site finds its shop in one of two ways:

- **On the shared host** (`NEXT_PUBLIC_DAN_ORDER_HOST`, default `order.dan.partners`; compared without caring about capitals, and with the port if you give one) the shop is the first part of the path, its address name: lowercase letters, digits and hyphens. The pages are `/<shop>` (menu), `/<shop>/checkout` and `/<shop>/order/<token>`. The site's proxy ([`src/proxy.ts`](src/proxy.ts)) serves them from the ordinary pages, so every link the site makes keeps the `/<shop>` part. The cloud is asked for the bare address name.
- **On any other address** (`<shop>.dan.partners`, or a shop's own domain) the shop is the host name, as before, with nothing added to the path. The cloud knows a subdomain only when its owner has switched it on, and an own domain once it is added.

On the shared host, `/` with a `table` in the link (the website's old demo QR code, `order.dan.partners/?table=5`) goes to `/demo` without the table, since the demo takes collection orders only (DAN-93); any other part of the link is kept. A plain `/` goes to `https://dan.partners`. A first part that is not a valid address name shows the not-found page. An address that is no page of a shop shows "Not on the menu" in that shop's own frame, in both languages, with the way back to its menu (DAN-114). The cloud accepts calls from `https://order.dan.partners` for every shop.

**Card payments** use Stripe Connect: the shop's API gives Dan's platform publishable key and the shop's connected account, and Stripe's card form opens on that account, so the money goes to the shop.

**Order numbers:** the cloud numbers an order when it reaches the shop: an order paid in person as soon as it is placed, one paid by card or bank transfer once it is paid. Until then the order page says "Number given once paid", and the number arrives live.

## What a customer sees

| Screen | What it does |
| --- | --- |
| Menu | The shop at the top on its own colour: its name, whether it is open, what to expect. Then every category on one page, with tabs that stay at the top, light the section in view and bring a section into view when tapped. Items in English and Chinese, each with its price ("from" where a choice costs more). A card is the item's photo, number, name, price and a **+**, with a small "Allergens" mark where the item, or a choice it offers, lists any (DAN-114); the list itself, a set meal's contents and the choices are on the item's sheet. A category where any item has a photo shows cards with pictures; one with none shows rows, which also carry the item's description. Sold-out items are shown but cannot be added. Tapping an item opens it in a sheet (from the bottom on a phone): its picture large (without one, a short band in the shop's colour, so the choices come sooner), its allergens, its choices as cards, side by side where they fit, how many, and Add with the price, said once, on the button (just "Add" on a phone narrower than 360px, so the price is never cut off). The sheet leaves the way it came. An item with options or extras opens its sheet before it is added; on one without, the **+** adds one a tap, the card says how many are in the order ("2 in your order"), and one is taken off on the bill: see [Options and add-ons](#options-and-add-ons). A shop not taking orders says so once, above the menu, in amber. Photos come from the Dan cloud, under the shop (`/shops/<shop>/images/...`, DAN-45); none is shown if it cannot load. The paper bill peeks from the foot of a phone's screen with the count and the total, and sits beside the menu on a wide screen: see [The paper bill](#the-paper-bill). |
| Checkout | On the paper bill, one section at a time, each the whole bill (DAN-76, DAN-101): see [The checkout, step by step](#the-checkout-step-by-step). `/checkout` opens the menu with the bill up. First the bill, editable: each line with what was chosen for it, the shop's add-ons for the bill, and the total. Then how to get it, where there is a choice or an address to give. Then every allergen in the order, including those inside set meals and those a chosen option brings, and a box to confirm they have been checked (the server refuses an order without it). A shop that has switched the allergens group off (its `on` in `constraintGroups`; on for a new shop) gets no such step and no box. Allergens are one of the shop's **groups of constraints** (DAN-69); a shop can have its own beside it (Legal with 18+, say), and each group that applies to the order gets its own page, with what in the order it is about and the shop's own sentence to tick: see [Constraints](#constraints). Then name, phone, a note. Last, pay by card or at the counter, the total, and the button that sends the order. |
| Order | The private link. A card order is paid on the bill; one left unpaid is paid here instead: the amount large, and Stripe's card form until it is paid. To pay at the counter (DAN-118), the top says what to do now: **Pay at the counter**, the amount, "Go to the counter and complete your payment." and "Show your order number at the counter. The shop starts your order once you have paid.", and the stage reads "Sent. Pay at the counter and the shop will start it." Once the shop marks it paid, that folds away and the bill shows the payment, "Paid at the shop", as for a card. Then the order number, the stage (received, being prepared, ready to collect, collected; one set of columns for every shop since DAN-118), with a picture of what is happening, the order's **stations** (its stages as stops on a line that fills as far as the one it has reached, DAN-101), the bill with what was chosen and the add-ons, the total, and how it is paid. Updates arrive live. Where the order carries an estimate (when the shop's owner shows the wait, DAN-58), a ring counts the minutes down, the figure shown once, inside it, with the time it should be ready by beside it. At a demo shop a note says the order can be seen from the shop's side, or moves on by itself within about a minute (DAN-110), with **Open the shop's dashboard**, which opens the demo's board in a new tab as its visitor (DAN-111). Just sent from the bill, the page comes up under the stamped bill as it lifts away (DAN-114). When the order turns ready (DAN-89): a **Ready** banner in the shop's colour drops in at the top with the number to show at the counter (**On its way**, for eat in) while the picture of the wait folds away; the tab's title says it (`Ready · #12`), and the phone buzzes where it can. Every part of the page that comes or goes opens or closes its own space; nothing pops. No text, email or notification. |
| Your order | Above the menu, while this phone has an order on its way at this shop (DAN-89): its number and stage, live, linking back to its page. It opens and closes its own space, keeps shut while the bill is being filled in or paid, and takes the shop's colour once the order is ready (DAN-114). Kept in the browser (`dan.latest`, per shop) from the checkout or any visit to an order's page, and forgotten once the order is collected, cancelled, rejected or expired. |

English or Traditional Chinese, switched in the header and remembered on the phone.

### What the shop offers

The site offers only what the owner switched on (the shop's `ordering`): collection, delivery (address and UK postcode, the shop's fee added, its minimum order checked), and eat-in from a table's link; and the ways to pay that are on: card, at the counter (for collection and tables; paid first, DAN-118), and bank transfer. A delivery is paid online: cash on delivery is off (DAN-118), and the cloud no longer offers it. The cloud refuses anything else, whatever the page sends.

- The owner closed the shop for now (DAN-88; `ordering { open: false }`): the menu can be browsed, the top says "Closed for now", with "The shop is closed for now. You can still look at the menu; please order again later." and no Add buttons. The cloud closes a shop by itself when no dashboard has been open for 5 minutes. A cloud from before open and closed is asked without it.
- No online methods on: the menu can be browsed, with "This shop is not taking online orders right now" and no Add buttons.
- A table's card while table ordering is off: the menu says the shop is not taking orders from tables right now, with "Order for collection" if collection is on; otherwise no order from that card.
- **Turned down:** when the shop rejects an order while it is New (DAN-131), the order page says "Sorry, the shop could not take your order this time." A card payment is refunded in full: the page says it is being refunded, still being sent by Stripe (which can take a few days), refunded, or failed, and follows it live until it is done. Dan never holds a card payment: the card is charged when the customer orders, and a reject gives it back.
- **Bank transfer:** the order page shows the shop's account name, sort code, account number, the amount and a reference to use, and says the order is not confirmed until the shop sees the money. It updates live when the shop marks it paid, or says the transfer was not received. Unpaid for 30 minutes, it lapses.

### Options and add-ons

A shop's owner can give an item **options** and the shop **add-ons** (in the dashboard). The site shows what the owner set, for online orders only.

- **Options** are groups of choices on an item: "Size", "Extras". A group is choose one (the first is ticked to begin with) or choose any. Each choice says what it adds to the price and the allergens it brings, before it is chosen. Such an item's **+** opens its sheet: the choices, the add-ons for an item, and how many. The same item taken two ways is two lines of the order.
- **Add-ons** are named amounts, at three levels (DAN-86). An **extra** is on items: the owner sets it on one item (extra cheese) or on a category (a dip with every starter; or every category), and it is offered when an item that has it is chosen, under **Extras**. A **charge or discount** is on the whole bill (a service charge, a carrier bag, an offer) and is at the checkout. The owner decides which are ticked to begin with and which are **required**. A required one cannot be unticked: on an item it is shown ticked and "Included", on the bill it is simply a line.
- **The bill is the shop's.** Where a shop has add-ons, the checkout asks the cloud what the order comes to (`quote`) each time the order changes, and shows the cloud's own figures: each line, each add-on, the total. The site does not work add-ons out itself, so the menu's basket bar shows no figure for such a shop. Until the server has answered, the total reads "…" and the order cannot be sent; if it cannot answer, the page says so with **Try again**. Where a shop has no add-ons, the total is the items with their choices, added up here as before.
- **What is sent** is still only what was chosen: item numbers, quantities, the ids of the choices and of the add-ons ticked. Never a price. The server prices the order again when it is placed, and a card is charged that.
- **If the menu changes under an order** (a choice removed, an add-on withdrawn), the line that no longer fits is left out of the basket rather than sent to be refused, and a refusal from the server (`bad_options`, `bad_addon`) reloads the menu.
- A basket saved in the browser before options (item number to quantity) is still read.
- A shop with no options and no add-ons gets orders exactly as before. A cloud from before levels answers with `scope` alone: an add-on on items is then offered with every item, as it was. The other way round, a copy of this site older than levels offers every extra with every item, and the cloud refuses one an item does not have: update the site with the cloud.

### Table cards

Each table on the shop's floor plan has its own QR card (RK, 8 Dec 2026, DAN-130). The card opens `https://order.yourshop.example/t/<code>`, or on the shared host `https://order.dan.partners/yourshop/t/<code>`, where the code is 8 letters and digits the shop's Dan cloud gave the table. The site joins the table with the code ([`src/components/table-join.tsx`](src/components/table-join.tsx)) and goes on to the menu at `/?t=<table>&k=<key>`. The header then says **Eat in · Table 3**, the order is sent as eat-in with this phone's own token (never the table's name), and the order page reads "on its way to your table" and "served" instead of "ready to collect" and "collected". A table pays at the counter first, like collection (DAN-118): "Pay at the counter after you order", and the shop starts the order once it is paid.

- **The first scan opens the table**, and the rest of the party join with the same card. Where the shop has **Staff open each table** on, the phone says the table is not open yet, and carries on by itself once staff open it on the floor plan (it tries every 30 seconds, or at once with **Try again**).
- **The table is followed live** ([`src/lib/table.ts`](src/lib/table.ts)). While the bill is out the table is paying: the menu says so and new orders wait until staff take orders again. Once the table is marked paid, closed by staff or moved, or the shop closes, the phone goes back to the menu with "This table is closed. Scan the code on your table to order again."
- **Kept for this browser tab only** (sessionStorage, per shop), with why the phone is not at a table, so someone who scanned a table's code and later orders from home is not still at the table. The header has "Not at a table? Order for collection" to leave it.
- **Old links stop.** A link or screenshot of the menu's address works until the shop gives the card a new key; then the menu says the code is not the table's now. The printed card keeps working. A card or link from before with `?table=3` orders nothing at a table: the menu says to scan the code on the table, and offers collection.
- **Limits**, the cloud's: 6 orders in 10 minutes and £400 for one sitting at a table, and 30 joins in 10 minutes from one address.
- **One cart for the table** (RK, 9 Dec 2026, DAN-136; [`src/lib/table-cart.ts`](src/lib/table-cart.ts), [`src/lib/use-order-basket.ts`](src/lib/use-order-basket.ts), [`src/components/table-cart.tsx`](src/components/table-cart.tsx)). Every phone at a table adds to one bill, which the shop's Dan cloud keeps with the table's sitting; a phone's own basket is for collection and delivery only. What one phone adds is on every other phone at once, the bill's peek saying "+ 1 × Egg fried rice · Guest 1". Guests are numbered in the order they joined, **Guest 1, 2, 3**, and on the bill each can give a first name of up to 20 characters ("Add your name"; Enter saves the name and never sends the order). Each line says who added it ("Added by you", "Added by Ben"), and anyone at the table changes or removes any line; the bill says "Everyone at this table adds to this bill, and anyone can send it." Each change names the cart's version: a change to a cart that has moved on is refused (`cart_changed`), and the phone reads the cart again. An add then tries once more by itself, since adding never undoes another guest's change; a change of quantity does not, and the bill's peek says "Someone at your table changed the order. Check it and try again." Anyone sends the whole cart, in the table's usual way: paid at the counter afterwards, or by card when the table pays first, the sender paying for all of it. The sender confirms the allergens and gives the details as before. While one phone sends, the others say "Ana is sending the order now." and cannot change or send it. Paid by card (RK, 9 Dec 2026, DAN-145), the cart waits for the payment: until Ana has paid, the other phones say "Ana is paying for the table's order." on the bill and its peek, and cannot change or send it. Ana has 5 minutes to pay, and **Back to the bill** under the card form: the shop cancels the payment, the cart is as it was on every phone, and Ana is back at the bill's first page. If the shop could not stop the payment just then it says "Could not go back just now. Try again."; if it had gone through, the bill is stamped Paid as usual. When the 5 minutes run out the payment step says "The time to pay ran out, so nothing was charged. The order is back on the table's bill." and Back to the bill takes Ana there. A payer who closed the bill meanwhile sees "You are paying for this order. Go back to the bill to change it." at the checkout, with the same Back to the bill. Once sent (paid, for a card) the cart is empty on every phone; the sender follows the order, and the others have "Ben sent the table's order, number 12." at the foot of the screen, where the bill was, until someone adds again or they close it. Limits, the cloud's, on top of the table's own: 30 lines (`cart_full`), 20 of one item on a line, and £500 in all (`too_large_order`); 120 changes in 10 minutes from one phone and 300 from one address. A typed `?table=` on a demo shop keeps the phone's own basket.
- **Call staff** (RK, 8 Dec 2026, DAN-132; [`src/components/call-staff.tsx`](src/components/call-staff.tsx), [`src/lib/calls.ts`](src/lib/calls.ts)). Where the shop is on Dan Pro and takes calls, a phone at a table has **Call staff** above the menu, on every page of the shop. It opens a sheet with what the shop offers: Water, Cutlery, Napkins, Someone to come over, and **Ask for the bill** on its own at the foot. Nothing to type. A call reads "Water · Sent" under the button until staff tap Seen on the floor plan, then "Water · Staff have seen it" for ten minutes. Asking for the bill only tells staff: the table keeps ordering until staff print the bill, and while the table is paying the bill is not offered again. A call of a kind already waiting adds nothing. What the table can call for comes live with the table, so a call the owner switches off goes from the sheet at once, and calls off take the button away. Limits, the cloud's: 10 calls in 10 minutes from one phone and 60 from one address (`errCallsLimited`), 100 for one sitting.
- **A shop that has just joined.** A new shop starts with no items (DAN-93), and until it adds some the page says the menu is on its way. A shop or item named in one language shows that name once, in either language; an address not yet filled in is left out.

## Constraints

What a customer reads and confirms before ordering (DAN-69), in groups the shop sets: [`src/lib/constraints.ts`](src/lib/constraints.ts).

- The shop's groups load with the shop and the menu, in one request (`constraintGroups`). Each has a name, entries, the sentence the customer agrees to, `on`, and `ask`: `every_order`, or `when_tagged` (only when something in the order carries one of its entries).
- An item and an option choice carry entries as `group/entry` (`constraints`). What an item carries from the shop's own groups is said on its menu card, and on a choice before it is chosen.
- At checkout every group that is on and applies gets its own page (DAN-76), with one box and one tick. What applies is worked out from the order: the items, the items inside a set meal, and the choices taken. The order is not sent until each is ticked; the ids ticked go as `confirmed`, and the shop checks them again and refuses the order without them (`constraints_unconfirmed`, or `allergens_unconfirmed` for allergens). If the shop changed its groups after the page loaded, the refusal reloads them and takes the customer to the page of the one not ticked.
- A tick is the customer's own word. Nothing here checks an age.
- A cloud from before groups answers the first request with an error: it is asked again without them, has the allergens alone, switched on, and is sent `allergensConfirmed` as before.

## The words

Every shop has the same words (DAN-93): **Menu**, **Item**, **Items** and **Being prepared**, in Chinese 餐牌, 項目, 項目 and 準備中. They are written into the copy in [`src/lib/i18n.ts`](src/lib/i18n.ts), in both languages, and nothing is loaded for them: the site does not ask the shop's API for words. A test keeps any `{catalog}`, `{item}`, `{items}` or `{preparing}` from being left in the copy. Whether customers check allergens is the allergens group's `on` (see [Constraints](#constraints)).

## How it talks to the shop

- **Queries over HTTPS** to `<cloud>/graphql?shop=<this shop>` (the address name from the path on the shared host, otherwise this site's address): the shop, the menu with the shop's add-ons, what a basket comes to (`quote`), placing an order. The contract is [`server/public.graphql`](https://github.com/DanPartners/cloud/blob/main/server/public.graphql) in the cloud's repository; this side is [`src/lib/api.ts`](src/lib/api.ts).
- **Live over a WebSocket** at `<cloud>/graphql/ws?shop=<this shop>` (`graphql-transport-ws`): the order page subscribes to its own order and gets each change as it happens. It reconnects by itself, and the subscription always starts with the order as it is now, so nothing is missed. [`src/lib/live.ts`](src/lib/live.ts) is the same client the dashboard uses.
- **Nothing polls.** The menu is loaded once per visit. If an item sells out in the meantime, the server refuses the order with `sold_out` and the checkout reloads the menu.
- **Prices are the server's.** The site sends item numbers, quantities and what was chosen. Where a shop has add-ons the totals shown are the server's own (`quote`); otherwise they are added up here for the customer's convenience. Either way the server prices the order itself when it is placed.

## The bill, the success moment and the bottom bar

The order page shows the bill in two parts (DAN-66, `src/components/bill.tsx`, `src/lib/bill.ts`). The bill itself, always: a slip with the shop, the order's number and time, what was ordered and the total. It is not proof of payment and says so. Payment details, for an order paid online by card through Dan, and since DAN-118 for one the shop marked paid at the counter ("Paid at the shop"). One still to pay at the counter has no such part (the top of the page says to pay there); a bank transfer has none either, and how it is paid is said in a line beside the bill.

- **Save as image**: the bill is drawn on the phone itself (`src/lib/bill-image.ts`, a canvas at three times the size, in the page's own typeface so Chinese names come out right) and saved as a PNG, through the phone's share sheet where it has one.
- **Email it**: shown where the shop can email (`shop.emailBills`). The address typed is sent once to the cloud (`emailBill`), which sends the bill from the shop's name at `receipt@dan.partners`. It is not kept, and the field is cleared once sent.
- **The moment an order goes through** (DAN-101, DAN-114): on the paper bill the one button at its foot turns to a spinner, then a tick on green ("Paid", or "Sent" for pay at the counter), and a PAID or SENT stamp lands. A second later the bill lifts up and away while the order's page comes up under it: a copy of the bill is held over both pages as they change ([`src/lib/slip.ts`](src/lib/slip.ts)), and the order page starts from the order the bill already holds (`handOver` in [`src/lib/placed.ts`](src/lib/placed.ts)), so the menu never shows through and no frame is empty. With reduced motion the order page is simply there. An order to pay at the counter shows as paid on the order page when the shop marks it paid while the page is open (DAN-118): the pay-at-the-counter panel folds away and the bill gains its payment details.
- **App-like layout**: on the bill the total and the button that goes on ("Confirm" on the bill, "Continue", and on the last step the one that sends the order) stay at its foot, and going on with something missing brings the first problem into view. On the menu the category tabs stay at the top while the list scrolls. The peeking bill marks itself (`data-bottom-bar`) so the page's footer clears it.

## The paper bill

The basket is a bill (RK, 2 Dec 2026, DAN-101): [`src/components/bill-sheet.tsx`](src/components/bill-sheet.tsx).

- **On a phone** it peeks from the bottom of the menu: paper with a torn top edge, the count, the total, and what was just added printed on it for a moment. Peeking, it shows its head only; the checkout under it is hidden until the bill comes up, so nothing is cut at the screen's edge. A drag up or a tap brings it up; a drag down, its close button, Escape or the phone's back takes it down. While it is up the menu under it is out of reach. Empty, it goes away.
- **On a wide screen** (1024px or more) it sits beside the menu, a whole slip torn at both ends, always up. It eases to each step's height and never grows past the foot of the screen.
- **Adding and removing**: an item added is printed on the bill, "+ 1 × Original Osaka" for a moment where the bill's hint was, as on the website's demo (DAN-114), while the count and the total roll and its line prints onto the paper; nothing flies across the page. A line taken off fades as its space closes.
- **The checkout is on it**, one section at a time (below). When the order is placed the bill keeps it: a card order is paid on the bill ([`src/components/pay.tsx`](src/components/pay.tsx)), then a PAID stamp lands (SENT, for pay at the counter) and the bill lifts up and away, which means it has gone to the shop, with the order's page already under it. Closed while a card payment waits, the order is paid from its own page, which the menu leads back to.
- **Not a modal dialog**: the bill is a panel, so Stripe's 3-D Secure window can show above it.

## The checkout, step by step

The checkout shows one section at a time, and each section is the whole bill (DAN-76, DAN-101): one heading, one job, one button at the bill's foot beside the total ([`src/components/bill-foot.tsx`](src/components/bill-foot.tsx)), and a quiet "Back" at the top. The bill always says where the customer is ("Step 2 of 4"), once, in words that roll; the total is said once too, at the bill's foot.

| Step | What it asks | Left out when |
| --- | --- | --- |
| Your order | The basket and the add-ons for the bill. | Never. |
| How to get it | Collection or delivery, and for a delivery the address. | There is one way and no address to give: a table's order, or a shop with collection alone. |
| Checks | Each group the customer confirms, a page for each. | No group applies to the order. |
| Your details | Name, phone, a note; or **Skip and pay online** (below). | Never. |
| Payment | How to pay, the total, and the button that sends the order. | Never. |

- **Which steps there are**, which comes next and before, and which step a problem belongs to, are worked out in [`src/lib/checkout-steps.ts`](src/lib/checkout-steps.ts), which knows nothing of the page.
- **The step is in the address**, after "#": `/#details`, and on the shared host `/goldendragon#details` ([`src/lib/use-checkout-step.ts`](src/lib/use-checkout-step.ts)). A step named there means the bill is up; none, and it is down. `/checkout` still works: it opens the menu with the bill up. Only what follows "#" is written, so the shop's part of the path stays and the server is not asked for anything. Each step gone to is an entry of the browser's history: the browser's back and forward move between steps, and the page's own "Back" is the browser's back wherever that leads to the step before. What was typed stays, as the page is never left. It is kept in the page only, never on the phone, so loading the page again starts the details afresh.
- **A step is not passed with something missing.** "Continue" says what is missing under its own field. An address that names a later step (a link, or the page loaded again half way) shows the earliest step that still has something to do.
- **A refusal from the shop when the order is sent** is said on the step that fixes it, and the customer is taken there: an item sold out or changed, to the order; a way of ordering switched off, the address, the delivery price or minimum, to how to get it; a check not confirmed, to that check's page; a phone number the courier cannot call, or details needed to pay in person, to the details; the terms of payment, and anything else (the shop is busy), stay on the payment step to send again.
- **Skipping your details** (RK, 3 Dec 2026, DAN-117). The details step has **Skip and pay online** (略過並於網上付款) when the order is not a delivery and this way of ordering takes a way to pay settled when the order is placed: card, or bank transfer ([`canSkipDetails`](src/lib/ordering.ts)). Skipped, no name and no phone are sent (a note still is), and the payment step offers only those ways, with "You skipped your details, so pay online now. Go back to add them and pay another way." and **Add your details**. Continue on the details step ends a skip, and asks for both again. The cloud enforces it: an order with neither that would be paid in person, or delivered, is refused (`details_needed`, said on the details step). A shop or a way taking payment in person only (Golden Dragon) has no Skip.
- **Uber's price** is asked for with the address, and Uber wants the number its courier calls, so on that step the phone number is asked for too; "Your details" shows it again, filled in. Parked (RK, 1 Dec 2026, DAN-89): the Dan cloud never offers Uber now, so this and the order page's courier panel stay in the code but are never shown.
- **What is sent to the shop is unchanged**: the steps are only how the page asks.

## Payment per way of ordering

Each way of ordering has its own payments (DAN-63): a table may take card and the counter while collection takes card alone. Paying at the counter is always paid first (DAN-118): the order waits in the shop's New column until the shop marks it paid. The shop says what each takes now (`shop.ordering.payments`), and the checkout offers those for the way chosen (`payWaysFor` in `src/lib/ordering.ts`); the shop refuses anything else. A way with no payment that can be used yet is not offered. A cloud from before is asked without the field, and every way then takes what the shop takes at all.

## Card payments

**Apple Pay and Google Pay** (RK, 2 Dec 2026, DAN-101). Above the card form, Stripe's Express Checkout shows the phone's own wallet where it has one; a tap opens the phone's payment sheet, and a payment there confirms the order as a card does. Only Apple Pay and Google Pay are offered (no Link, PayPal, Amazon Pay or Klarna), and the card form shows no wallet tabs of its own. Stripe shows the wallets only on domains registered for the shop's own Stripe account, which the cloud does (DAN-102, not built yet); until then, and on a phone without a wallet, the card form is all there is, with nothing in its place.

Card payment shows only when the shop's Stripe account is connected (Stripe Connect, above). The cloud creates each payment for its own price and hands the page a one-time `clientSecret`. Stripe's card form ([`@stripe/stripe-js`](https://github.com/stripe/stripe-js), loaded from `js.stripe.com` only when a card is to be paid) takes the card details, on the paper bill or, for an order left unpaid, on its own page, so they go to Stripe and never to this site or the shop. Once Stripe confirms, the order joins the shop's board and the page shows its number. A card order not paid within 30 minutes expires and nothing is charged.

## The shop's colour and logo

The pages are in the ordering site's own look (RK, 2 Dec 2026, DAN-100), led by the shop's one colour, with its logo beside its name (RK, 1 Dec 2026, DAN-92). The owner sets both in the dashboard, under Settings, Shop. The cloud gives them as `shop { brand { colour logo } }`; [`src/lib/brand.ts`](src/lib/brand.ts) turns the colour into a theme of the site's warm paper (`#f8f4ee`) and warm near-black ink (`#1f1a16`), with Dan's vermilion when there is no colour, and takes only a six-digit hex colour and a logo path the cloud wrote. Type is Bricolage Grotesque for what is read at a glance and Inter for reading, both served from this site; cards are white, round and lifted. A shop with no logo shows the first letter of its name on its colour. Every component paints with the same colour roles as the dashboard (`bg-paper`, `text-ink`, `text-accent-ink`, `bg-accent`, …), and [`src/lib/theme.ts`](src/lib/theme.ts) is the dashboard's file, kept in step with it (only its script that paints before the page loads differs, as it keeps a copy for each shop), so text stays readable whatever colour the owner picks. The logo is an item photo's kind of picture, served by the cloud, shown on a white square. Stripe's card form gets the same colours. The last look is remembered on the phone, for each shop on its own, and painted before the page loads. A cloud from before gives no `brand`: the shop's theme is used, as before.

Chinese text uses the phone's own Chinese fonts. The site ships none, which keeps it light on mobile data.

## Security

- **No secrets.** The only key in the browser is Stripe's publishable key, which is meant to be public.
- **Stripe.js loads only to pay by card at a real shop.** The card form is loaded when a card order is to be paid, and Stripe's script with it; an order paid another way never loads it, and a demo shop never does, whatever else the cloud's answer holds (DAN-110).
- **A demo is the cloud's word.** The site knows a shop is a demo only from the cloud's answer (`shop { demo }`); no address name is special to it. A demo's card order has no card fields: the pretend wallet sheet comes up before the order is sent, and the cloud takes the order as paid with nothing sent to Stripe (DAN-105).
- **Strict Content Security Policy** with a fresh nonce on every request ([`src/proxy.ts`](src/proxy.ts)): only this site's scripts and Stripe's can run; connections go only to this site, the Dan cloud (its address and live channel, whichever shop is in the path) and Stripe; only Stripe may be framed (`js.stripe.com`, its other `*.js.stripe.com` frames, and `hooks.stripe.com` for a bank's check); nobody may frame this site. Payment requests (the phone's wallet sheet) may come only from this site and Stripe's frames.
- **No referrer** is ever sent, so an order's private link cannot leak to another site. Order pages are kept out of search engines.
- **No cookies, no tracking, no analytics.** The phone keeps only the language and the basket (at a table, the table's cart is kept by the shop's Dan cloud instead, DAN-136), the table, the last theme and the link of its latest order still on its way, each kept for its own shop, because every shop on the shared host shares one browser address. One shop never sees another's basket.
- The shop's API does the rest: it refuses any site but the shop's own (its dan.partners address and its own domains), limits orders per address and phone, and never shows one customer another's order. See the cloud's README.

## The demo shops

The demo shops are shops in the Dan cloud like any other (DAN-105, DAN-110), each at its own address: **Takoyaki Party** (章魚燒派對) at `order.dan.partners/demo` (RK, 2 Dec 2026, DAN-100), **Pearl Party** (珍珠派對), a bubble tea shop, at `/pearl-party` (DAN-104), and **Golden Dragon** (金龍) at `/golden-dragon`. The cloud makes those three when it starts, and Dan's admins add more from the admin app's Demo shops page, each a copy of one of them. This site has nothing of its own for them: their menus, photos, logos and colours come from the cloud, and it knows a shop is a demo only because the cloud says so (`shop { demo }`). A cloud from before demo shops is not asked, and every shop is then a real one.

Takoyaki Party has nine flavours, each 6 or 8 pieces (8 always £1.50 more). Pearl Party has eleven drinks, each asking its size, sugar and ice and offering toppings it does not already have. Golden Dragon has a Chinese takeaway's menu and takes payment in person only. Their allergens are a demo's, not a kitchen's.

What a demo does differently here:

- **A strip at the top** of every page says "Demo shop: no card is charged, and orders are deleted after 2 hours.", with **Start again**, which forgets this browser's basket and order link for the shop and goes back to the menu. The order stays in the demo until the cloud deletes it.
- **Card payment is pretend.** Sending a card order opens a stand-in for the phone's wallet sheet (without Apple's or Google's names or marks: no card fields, nothing charged) before anything is sent. Cancel sends nothing; confirming sends the order, which the cloud takes as paid at once, and the bill is stamped PAID. Stripe.js is never loaded for a demo.
- **Orders are real orders in the demo**, numbered by it and followed live like any order. The demo's dashboard moves them along (anyone can open it, as a visitor); with none open, the cloud moves each on by itself, to being prepared after about 10 seconds, ready after about 30 and collected after about a minute. The order page says so, with Start again, and **Open the shop's dashboard** (RK, 3 Dec 2026, DAN-111): the demo's board on the shop dashboard, `online.dan.partners/shop/orders?demo=<address name>`, in a new tab (`noopener`), signed in as the demo's visitor, where this order is with the customer's name and phone hidden. The address name is the path's shop on the shared host, the shop itself with `NEXT_PUBLIC_DAN_SHOP`, or `<name>` on `<name>.dan.partners`; on a shop's own domain the site cannot tell it, and the note has no button. Someone already signed in to a shop on that dashboard stays signed in to it. `NEXT_PUBLIC_DAN_DASHBOARD_URL` names another dashboard (local tests). The cloud deletes a demo's orders after two hours.
- Orders kept by the demos that were built into this site before DAN-110 (`dan.demo.v1:<name>` in the browser) are forgotten the first time a demo shop is opened.
- The website's old demo QR code (`order.dan.partners/?table=5`) opens Takoyaki Party for collection.
- The Dan website's home page takes the demos' photos and logos from the cloud too (DAN-115): this site serves no pictures of its own for them.

## Motion

The site follows the wiki's **UI and Motion Standard** (DAN-112, applied here in DAN-114): the rules taken from the counter demo on the Dan website, so the real ordering site moves as the demo does. In short: nothing pops, nothing bounces, a solid thing arrives by moving, each thing is said once, and with reduced motion every change is simply there.

- **Curves** are in `src/app/globals.css`: `--ease-travel` for moving and resizing, `--ease-arrive` for arriving, `--ease-open` for a space that opens or closes. There is no spring: nothing overshoots, pings, drifts or throws confetti.
- **Parts.** `Collapse` (a space that opens and closes), `Roll` (a figure or a word that changes in place), `States` (several things taking turns in one place, never blank between them) and `Spinner` come from the [StageShow](https://benji.org/stageshow) kit, vendored unchanged in `src/stageshow/kit` (MIT, see `src/stageshow/LICENSE`; ESLint skips that folder). A state that is not showing takes no press.
- **Pages.** Each page slides in the direction of travel, forward from the right and back from the left, while the bar at the top stays put: React's `<ViewTransition>` with the navigation's type ([`src/components/page-transition.tsx`](src/components/page-transition.tsx), `nav-forward` and `nav-back` on links and pushes). The browser's own back button changes the page without sliding. In a browser without view transitions the page simply changes.
- **Menu.** The shop's header arrives; cards rise one after another, with no scale, and answer a pointer with a darker line, not by moving; the tabs' pill slides to the section in view. The item sheet rises from the bottom on a phone and leaves the way it came. The language switch's highlight slides. The demo strip and the "your order" strip open their own space.
- **The bill.** It rises to peek when the first thing is added and goes away when the last is taken out; it follows the finger when dragged and carries on from there when let go. What is added is printed on it for a moment, lines print in and fade out, and the count and the total roll. Its two heads (peeking, up) hand over in one place. Beside the menu on a wide screen it eases to each step's height.
- **Checkout.** Each step hands over to the next: the one before stays where it stood and fades as the next arrives from its side (the next from the right, the one before from the left). Quantities, line totals and the total roll. A line taken out closes its space (`src/lib/use-leaving.ts` keeps it a moment, for show only). The delivery address, the delivery fee and every notice and error open their own height. Where the shop works the bill out, the last figure stays, dimmed, until the new one rolls in (`src/components/rolling.tsx`). The one button at the bill's foot carries the whole way: its words, a spinner while the order is sent or paid, then a tick on green. The demo's pretend wallet hands its three moments over in one place and leaves the way it came, with its dim.
- **Sent.** The stamp lands and the bill holds for a second, then lifts up and away, a little turned, as a slip pulled from a printer, with the order's page already under it ([`src/lib/slip.ts`](src/lib/slip.ts)).
- **The order page.** The number takes its place from the waiting line; the status sentence changes in place; the line between the stations fills by travelling; the estimate's ring empties as the minutes pass and its figure rolls. Ready is a banner that drops in from above while the picture of the wait folds away. Paying, pay at the counter, the wait, the demo's note, bank transfer, a refund and the keep-this-link notice each open and close their own space. There is no ticket travelling the stations, no confetti and nothing that loops.

## Tests

```bash
npm test          # basket, table cart, API client, live channel, colour rules, checkout steps
```

`src/lib/table-cart.test.ts` covers the table's cart (DAN-136): reading it from the cloud, each guest's line kept as its own, guests' names, an older version never replacing a newer one, an add that meets `cart_changed` reading the cart and trying once more, a change of quantity that does not, changes sent one at a time, the send key (32 hex digits, new each time) that lets the cloud make one order of a second Send, and each refusal in both languages. For a card payment (DAN-145) it covers who is paying, going back to the bill (the cart given back at its new version) and a way back that could not be made just then (nothing changes). Two phones sharing a cart are tested from the dashboard's `e2e/table-cart.spec.ts`, which drives this site: both see each add and who made it, Ben names himself and changes Ana's line, a stale change is refused, both press Send together and the shop gets one order, the other phone empties and says who sent it, and once staff mark the table paid the next party starts with an empty cart.

The Playwright suites in `e2e/` are 16 tests in 3 files. On 4 Dec 2026 (DAN-114) all passed on a desktop browser, a phone, and a phone with reduced motion, but one, which is for a phone and skips itself on a desktop browser by design.

`e2e/demo.spec.ts` (7 tests) runs against a local Dan cloud, on the demo shops it made when it started (DAN-110): a Takoyaki Party order paid with the pretend wallet (cancelled once first, which sends nothing) and followed live as the cloud moves it to Ready; the note's link to the demo's dashboard (a new tab, `noopener`); a pay-at-the-counter order told to go to the counter, then shown as paid, with "Paid at the shop" on its bill, once the demo, playing the shop with no dashboard open, marks it paid (DAN-118), and Start again; the bill on a phone; a Pearl Party drink with its size, sugar, ice and toppings, with each demo keeping its own order; Golden Dragon taking payment in person only, with no Skip; skipping the details on Takoyaki Party (card only, then back to give them and pay at the shop, then skipped and paid with no name or phone sent); and the old QR code's link. It checks that nothing goes to Stripe, or anywhere but this site and the cloud, and that Stripe.js is never loaded. It needs no stand-in Stripe, only steps 1, 3 and 4 below, on a database where the cloud made the demos fresh:

```bash
DAN_E2E_CLOUD=http://localhost:2290 npx playwright test e2e/demo.spec.ts
```

The cloud takes 5 orders from one address and 3 from one phone number in 10 minutes. Each demo test calls the cloud as a caller of its own (a local cloud reads the caller from `X-Forwarded-For`) with a phone number of its own, so runs one after another do not hit those limits.

`e2e/ordering.spec.ts` (8 tests) and `e2e/options.spec.ts` (2) run against a local Dan cloud, on shops of their own: there is no shop server (DAN-94). [`e2e/cloud-shop.ts`](e2e/cloud-shop.ts) makes each shop as Dan would (an invite from the cloud's command, joining, then the owner's own calls), with a few items from Golden Dragon's menu, collection paid in person or by card, and Stripe connected through the stand-in [`e2e/fake-stripe.mjs`](e2e/fake-stripe.mjs), never the real Stripe. `ordering.spec.ts` covers security headers, the shop's colour (and no demo strip), the not-found page in the shop's frame with its way back (DAN-114), a sold-out item, a pay-at-the-counter order told to go to the counter, refused a move out of New until the shop marks it paid (`payment_due`), then shown as paid and followed live to collection, a card order paid on the bill and confirmed by a signed Stripe notice, a table's card (DAN-130): an old `?table=` link says to scan the code, the card's `/t/<code>` joins the table and moves to `/?t=<table>&k=<key>`, the eat-in order carries the phone's token and never the table's name, is paid at the counter first and followed until it is served, and once staff close the table the menu says it is closed (the shop switches to table service for it, and back; Call staff is tested from the dashboard's `e2e/table-calls.spec.ts`, which drives this site), and a card order the shop turns down (DAN-131): the page says the shop could not take it, that the refund is still being sent while the stand-in Stripe holds it, and refunded once Stripe's notice settles it, with no reload. `options.spec.ts` sets an item's options and the shop's add-ons through the owner's API, then orders as a customer and checks that the order which reaches the shop is the bill the page showed, to the penny.

To run them:

1. MongoDB on `127.0.0.1:27017`.
2. The stand-in Stripe: `node e2e/fake-stripe.mjs 9130`.
3. A Dan cloud from the cloud's repository, with the ordering site at this site's address and Stripe pointed at the stand-in. The `sk_`, `pk_` and `whsec_` values are made up; the stand-in takes any:

   ```bash
   DAN_LISTEN=127.0.0.1:2290 DAN_MONGODB_URI=mongodb://127.0.0.1:27017 DAN_DATABASE=dan_e2e DAN_STORAGE_DIR=/tmp/dan-e2e-storage \
   DAN_ORDER_SITE=http://localhost:3001 DAN_DASHBOARD_ORIGINS=http://localhost:3000 \
   DAN_STRIPE_SECRET_KEY=sk_test_e2e DAN_STRIPE_PUBLISHABLE_KEY=pk_test_e2e DAN_STRIPE_WEBHOOK_SECRET=whsec_test_e2e \
   DAN_STRIPE_API_BASE=http://127.0.0.1:9130 target/debug/dan-cloud serve
   ```

4. This site as a production build on port 3001, against that cloud. `playwright.config.ts` builds and starts it when nothing answers on 3001. Under `next dev` the bill's dim layer can cover the menu on a phone, and the checkout steps fail.
5. Then:

   ```bash
   DAN_E2E_CLOUD=http://localhost:2290 DAN_E2E_CLOUD_BIN=../cloud/target/debug/dan-cloud \
   DAN_E2E_CLOUD_MONGODB_URI=mongodb://127.0.0.1:27017 DAN_E2E_CLOUD_DATABASE=dan_e2e \
   DAN_E2E_FAKE_STRIPE=http://127.0.0.1:9130 DAN_E2E_STRIPE_WEBHOOK_SECRET=whsec_test_e2e npx playwright test
   ```

Each run joins 3 new shops, and the cloud lets one address join 20 times an hour (the dashboard's suite joins 10 more). It keeps that count in memory: restart the cloud between full runs. They also publish stand-in terms (`e2e-1`), which become the terms in force for every shop in that database: never point these specs at a cloud with shops in service.

## Not built yet

- Adding a stamp to the customer's card from an online order.
