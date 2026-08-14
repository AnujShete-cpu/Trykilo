# Supabase Setup

The app stores data locally first. Supabase is the durable cloud mirror.

## 1. Create a Supabase project

Create a free project at Supabase, then copy:

- Project URL
- Public anon key

Paste both into the app under `Profile`.

## 2. Create the database tables

Open the Supabase SQL editor and run the full contents of:

`supabase-schema.sql`

That creates:

- `memory_profiles`
- `memory_saves`
- `memory_messages`

It also enables row-level security so each signed-in user can only read and write their own data.

## 3. Sign in

In the app:

1. Go to `Profile`.
2. Enter your email.
3. Click `Email sign-in link`.
4. Open the link from your email.
5. Return to the app and use `Push to cloud`.

## 4. Capacity

This setup is meant for 1000+ reel records when you save links, titles, summaries, transcripts, tags, and notes.

Do not store raw video files inside IndexedDB or Postgres rows. If you later need actual video uploads, add Supabase Storage and store only the storage URL/path in `memory_saves`.
