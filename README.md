# Whiskey Peddler Members

Internal site at https://members.whiskeypeddlerband.com (GitHub Pages).

- Login: Supabase email magic link. Only emails in the `members` table can sign in.
- Blackout calendar: members tap a date to mark "can't play". Open weekends list for booking.
- Gig sheets: admins (Taylor, Amber) add gigs with set list, details and gross pay. Pay split: 5% booking, rest split 6 ways (5 members + band fund), shares rounded up to $5, fund capped at $300.

Supabase project: Whiskey Peddler Members (inaztxmhckwcatootwls). The key in app.js is the publishable key; data is protected by row-level security.

To add or remove someone, edit the `members` table in Supabase.
- Contracts & checks: admins upload signed contracts (PDF/photo/Word, 25 MB max) on each gig sheet. Files live in the private Supabase Storage bucket `contracts` under `<gig id>/`; members can open them via short-lived signed links. Payments go under `<gig id>/checks/` (Payments card below Post-gig): "+ Deposit" or "+ Final", then Check, Venmo or Cash, an optional amount and an optional photo/screenshot. With no photo, a generated `receipt.png` is saved (the bucket only takes images/PDFs). Tag, method and amount are stored in the file name (`<timestamp>__deposit__venmo__amt-240__<name>`; older files without a method show as Check). The list shows the amount when one was entered. Uploading a contract checks "Contract signed"; payment entries don't change any task.
- Home screen: `icons/` holds the WPB monogram (cream on black, from the main site's `assets/wpblogo.jpeg`) as the Safari "Add to Home Screen" icon and favicon. The home-screen icon opens in Safari (`display: browser`) so email sign-in links keep working.
- Passwords: login and set-password forms carry `name`/`autocomplete` attributes so iPhones offer to save the password and fill it with Face ID.
- Song vote (Songs tab, `#/songs`): yearly vote on next year's set. Tables `vote_songs`, `votes`, `vote_voters`, `vote_settings` (votes per genre, cut line, open/closed). Votes belong to a voter in `vote_voters`; each voter has a `login_email`, and only that login can vote for them. A login with more than one voter gets a "Voting as" switcher (Matt also votes for Marti, Kory for Audrey). To add someone who votes through another login, add a `vote_voters` row with that person's email as `login_email`. The per-genre budget and closed switch are enforced in the database. Admins can close/reopen voting from the Results view. To reset for a new year, clear `votes` (and the songs you don't want) in Supabase.
- Voter logins (optional): a `members` row with role `voter` can sign in but only sees the Songs tab; RLS keeps calendar, gigs, pay, fund and contracts from them. Give them a `vote_voters` row too.
- Custom pre-gig items: admins add one-off checklist items per gig (e.g. "Get insurance") at the bottom of the Pre-gig checklist. Stored in `gigs.extra_tasks` (jsonb list of `{id, label, done, by, at, added_by, added_at}`) and counted in the gig's progress.
- Archived gigs: past gigs imported from the Friday/Saturday 2025 and 2026 sheets and the 2024 "Whiskey Peddler Shows" sheet have `gigs.archived = true`. They show in the Past tab with details and gross pay, but no checklists, pay split, Payments-page entries or band-fund share. Contract and Payments uploads still work on them.
- Contacts tab (`#/contacts`): venue & booking contact list, imported from the "Whiskey Peddler - Venue & Contact List (2023-2026)" sheet. Table `contacts` (members read, admins add/edit/delete). Phone-book table (venue, contact, phone, email, status); admins tap a row to edit. Search box plus Booked / In progress / Not booked filters, based on the Status text.
