# Serial: a clinic token queue

"Serial" is what people in Bangladesh call their number in a doctor's queue. This is a small web app for a clinic with one doctor. Staff add walk-ins and appointments, see one queue and call the next
person. Customers look up their token on their own phone and see their place and an estimated wait. A salon can use it
the same way.

- **Staff desk** (`/`): who is with the doctor, who is next and why, the next hour as a timeline, everyone's wait, and the
  answer to "how long if I come now?" On a computer all of it is on one screen, and only the lists scroll.
- **Waiting-room screen** (`/queue`): token numbers only, never names. Large enough to read from a chair.
- **The customer's phone** (`/queue?t=W-04`): their own ticket with their place and time. Staff show a QR code when they
  give a serial, so nobody has to install anything or type an address.

**Fast hands:** `N` calls the next person, `W` adds a walk-in, `A` adds an appointment, `U` undoes. On a phone, swipe a
row left to remove or right to mark as arrived. Every gesture also has a visible button, and every action can be undone.

All sample names are made up.

## Who is called next

Two goals conflict: serve people in order, and see appointments on time. The app uses one written rule:

1. An appointment that is due goes first.
2. After two appointments in a row, one person from the normal line is called.
3. The normal line is walk-ins and late appointments, in order of arrival.
4. An appointment keeps its priority up to 10 minutes late. After that it joins the normal line.
5. A person who is called but not there is skipped. If they come back they go next, one time only.
6. An early appointment waits for its time, unless nobody else is waiting.

The 10 minutes and the "two in a row" are settings. They are assumptions, not researched numbers.

**The cost of this rule:** an appointment can start late by one visit when a walk-in is already with the doctor or when
it is the line's turn. A walk-in can be passed by two appointments, but not by an endless row of them.

## Estimated wait

- The app plays the queue forward with the same function that chooses the next person, so the estimate and the button
  cannot disagree.
- One visit counts as 10 minutes at first. After three finished visits, it uses the real average of the last ten.
- Visits under 1 minute, or over six times the set time, are ignored as wrong or forgotten taps.
- Booked people are expected on time. An overdue booking that has not arrived is not counted.
- The result is shown as a range: from the expected start to one visit later, rounded to five minutes.

## How it is built

| Part | File |
|---|---|
| Queue rules, estimate, what each screen may see | `lib/queue.js` (pure functions) |
| Shared storage; a save fails if another screen saved first | `lib/store.js` |
| API for staff and for the public screen | `api/staff.js`, `api/public.js` |
| Screens, plain HTML, CSS and JavaScript | `public/` |
| Tests | `test/` |

There are no packages to install and nothing loads from other sites. The screens ask the server for changes every four
seconds. When people move in the line their tokens travel to the new place (View Transitions, only where the browser has
it and the user has not asked for less motion).

## Run and test

Needs Node 20 or newer.

    npm run dev     # http://localhost:4310, the queue is kept in memory
    npm test

## Deploy to Vercel

Import the repository, then connect a Redis database (Upstash) under Storage. Vercel adds `KV_REST_API_URL` and
`KV_REST_API_TOKEN` by itself. No other setting is needed.

## What is missing before real use

- **Staff login.** The desk is open so that it can be tried. With real patients it must be closed.
- More than one doctor or room, and different visit lengths by service.
- A daily record and reports. The demo keeps today only, and loads its sample again after three quiet hours.
- A message to the customer's phone when their turn is near.

## Third-party parts, all inside this repository

- Font: IBM Plex Sans (SIL Open Font License, `public/fonts/OFL.txt`)
- Icons: Lucide (ISC License)
- QR code: qrcode-generator by Kazuhiko Arase (MIT License, `public/vendor/qrcode.js`)
