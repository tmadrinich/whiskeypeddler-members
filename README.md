# Whiskey Peddler Members

Internal site at https://members.whiskeypeddlerband.com (GitHub Pages).

- Login: Supabase email magic link. Only emails in the `members` table can sign in.
- Blackout calendar: members tap a date to mark "can't play". Open weekends list for booking.
- Gig sheets: admins (Taylor, Amber) add gigs with set list, details and gross pay. Pay split: 5% booking, rest split 6 ways (5 members + band fund), shares rounded up to $5, fund capped at $300.

Supabase project: Whiskey Peddler Members (inaztxmhckwcatootwls). The key in app.js is the publishable key; data is protected by row-level security.

To add or remove someone, edit the `members` table in Supabase.
- Contracts & checks: admins upload signed contracts (PDF/photo/Word, 25 MB max) on each gig sheet. Files live in the private Supabase Storage bucket `contracts` under `<gig id>/`; members can open them via short-lived signed links. Check photos go under `<gig id>/checks/` (Checks card below Post-gig), uploaded with "+ Deposit" or "+ Final"; the tag is stored in the file name (`<timestamp>__deposit__<name>`). Uploading a contract checks "Contract signed"; check photos don't change any task.
- Home screen: `icons/` holds the WPB monogram (cream on black, from the main site's `assets/wpblogo.jpeg`) as the Safari "Add to Home Screen" icon and favicon. The home-screen icon opens in Safari (`display: browser`) so email sign-in links keep working.
- Passwords: login and set-password forms carry `name`/`autocomplete` attributes so iPhones offer to save the password and fill it with Face ID.
- Song vote (Songs tab, `#/songs`): yearly vote on next year's set. Tables `vote_songs`, `votes`, `vote_settings` (votes per genre, cut line, open/closed). Everyone in `members` can vote; votes are tied to the login, and the per-genre budget and closed switch are enforced in the database. Admins can close/reopen voting from the Results view. To reset for a new year, clear `votes` (and the songs you don't want) in Supabase.
- Voter logins: a `members` row with role `voter` can sign in but only sees the Songs tab. Row-level security keeps the calendar, gigs, pay, fund and contracts from them, and they're left out of the calendar, pay split and band list. Add Emily, Marti, Audrey (or anyone else) this way with their email.
