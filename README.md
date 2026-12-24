# Elder care app

A small web app for the elder care pilot. Families abroad sign in with an email link and see only their own parent's visits and readings. Nurses log visits. The coordinator manages clients, family emails, payments, alert limits, prices and staff roles.

Built with plain HTML, CSS and JavaScript on Supabase. There is no build step.

## Files
- `index.html`, `styles.css`, `app.js`: the app.
- `config.js`: your Supabase project URL and anon key.
- `supabase/schema.sql`: tables, access rules and starting values. Run it once.

## Setup
1. Create a Supabase project.
2. In SQL Editor, paste `supabase/schema.sql` and run it.
3. In Project Settings > API, copy the Project URL and the anon public key into `config.js`. Never put the service_role key in the app.
4. Host the folder as a static site (for example GitHub Pages).
5. In Authentication > URL Configuration, set the Site URL to the app's address and add it to the redirect URLs.
6. Sign in once with your own email, then in SQL Editor run:
   `update public.profiles set role = 'coordinator' where email = lower('your@email');`
7. In the app, add clients and their family emails, and set nurses' roles under Settings.

## Access rules
- Family: sees only clients whose family email matches their sign-in email, and those clients' visits and payments.
- Nurse: sees all clients and visits, and can add visits.
- Coordinator: everything, including payments, limits, prices and roles.
- Anyone else who signs in sees nothing.

## Before real families use it
- Agree the alert limits with the nurse lead.
- Set up a custom email sender in Supabase, because the built-in one is meant for testing and has a low hourly limit.
- Collect written consent that covers data stored on Supabase's servers outside Ghana.

## Install on a phone
The site can be added to a phone's home screen and then opens like an app.
- Android (Chrome): open the site, then menu (three dots) > Add to Home screen > Install.
- iPhone (Safari): open the site, then Share > Add to Home Screen.
The app's own files are kept for quick start-up (`sw.js`); readings and other data always come live from Supabase.
