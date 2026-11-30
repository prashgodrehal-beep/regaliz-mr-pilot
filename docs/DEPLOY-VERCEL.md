# Deploying the Regaliz pilot to Vercel + Supabase

The result is a public HTTPS link (for example `https://regaliz-pilot.vercel.app`). Regaliz MRs open it, enter the access code once, type their name and practise. Their scores are stored in your Supabase database in Mumbai.

Time: about 20 minutes.

---

## 1. Supabase: copy the connection string

1. Open your Supabase project. Check that its region is **Mumbai (ap-south-1)**: the region appears on the project's home page and in the connection string. If it says another region, the app still works, but every save takes a little longer.
2. Click **Connect** (top of the page) and choose **Transaction pooler**. It uses port **6543**.
3. Copy the URI. It looks like this:
   ```
   postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
   ```
4. Replace `[YOUR-PASSWORD]` with your database password (the one set when you created the project; reset it under **Project Settings → Database** if needed).
   If the password contains `@`, `#`, `/` or `:`, reset it to letters and numbers only. Those characters break the link.

You don't need to create any tables. On first use, the app creates a private schema called `vp` and seeds itself. Supabase's public API doesn't expose that schema.

## 2. Put the code on GitHub (private)

On your Mac, inside the `voice-practice` folder:

```bash
git init
git add .
git commit -m "Regaliz pilot"
```

Then on github.com: **New repository** → name `voice-practice` → **Private** → Create. Copy the two lines GitHub shows under "push an existing repository", which look like this:

```bash
git remote add origin https://github.com/<your-account>/voice-practice.git
git push -u origin main
```

(If git says the branch is `master`, run `git branch -M main` first.)

`.env.local` (your keys) and the local `data/` file are not uploaded; `.gitignore` excludes them.

## 3. Vercel: create the project

1. vercel.com → **Add New… → Project** → import the `voice-practice` repository.
2. Vercel detects Next.js automatically. Leave the build settings as they are.
3. Open **Environment Variables** and add these:

| Name | Value |
|---|---|
| `DATABASE_URL` | the Supabase URI from step 1 |
| `ANTHROPIC_API_KEY` | your Claude key |
| `SARVAM_API_KEY` | your Sarvam key |
| `VP_PILOT_NAME` | `Regaliz Pilot` |
| `VP_ACCESS_CODE` | a code to share with Regaliz, e.g. `skinrx-2026` |

4. Click **Deploy**. It takes about 2 minutes.

The project already runs its server in Mumbai (`bom1`, set in `vercel.json`), close to Sarvam, Supabase and the MRs.

**Plan:** Vercel's free Hobby plan is for non-commercial use only. A client pilot needs **Pro**. You can start Pro from the project's settings.

## 4. Check it

1. Open `https://<your-project>.vercel.app/api/health`. You should see `"store":"postgres"`, `"voice":"sarvam"` and `"pilot":"Regaliz Pilot"`.
   - `"store":"missing"` means `DATABASE_URL` isn't set. Add it, then use **Redeploy**.
   - With the access code on, this page returns 401 until you've entered the code once in that browser. Open the site, enter the code, then open `/api/health`.
2. Open the site in Chrome. Enter the code, then your name. Run one solo run-through and one doctor call in video view.
3. In Supabase, open **Table Editor**, switch the schema dropdown to `vp`, then open `records`. Your attempt is there.

## 5. Share with Regaliz

Send the link and the access code. Tell MRs:
- use **Chrome on a laptop** with **headphones**;
- allow the microphone when Chrome asks;
- their recordings stay on their own laptop; only scores and the latest two transcripts are saved.

## Changing things later

- **New code version:** push to GitHub and Vercel redeploys on its own.
- **Change the access code:** edit `VP_ACCESS_CODE` in Vercel → **Redeploy**. Everyone enters the new code once.
- **Full GrowthAspire app instead of the pilot:** remove `VP_PILOT_NAME` → **Redeploy**.
