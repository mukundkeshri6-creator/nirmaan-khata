# Cloud backup setup (one time, about 10 minutes)

Nirmaan Khata uses Supabase (free plan) for login and cloud backup.

1. **Make the project.** Sign up at supabase.com, then click **New project**.
   - Name: `nirmaan-khata`
   - Region: **Mumbai (ap-south-1)**
   - Database password: anything strong. Keep it safe; the app does not need it.
2. **Make the tables.** Go to **SQL Editor → New query**, paste all of `schema.sql` and click **Run**. It should say "Success".
3. **Login by mobile OTP.** Go to **Authentication → Sign In / Providers → Phone**:
   - Turn on **Enable Phone provider**.
   - **SMS provider**: pick one and paste its keys (Twilio Verify is the quickest for India; it handles the DLT rules).
   - **SMS Message**: `{{ .Code }} is your Nirmaan Khata OTP`
   - Optional for testing: **Test Phone Numbers and OTPs**, e.g. `919999999999=123456` logs in without sending an SMS.
   - Click **Save**.
4. **Give the app its address.** Go to **Project Settings → API** (or **API Keys**). Copy the **Project URL** and the **anon / publishable key** into `cloud.js`:
   ```js
   const CLOUD_URL = 'https://xxxx.supabase.co';
   const CLOUD_KEY = 'eyJ... or sb_publishable_...';
   ```
   This key is public by design. Row-level security in `schema.sql` keeps every login's data private. Never put the **service_role / secret** key in the app.
5. **The app shows a login page on first open** once `CLOUD_URL` and `CLOUD_KEY` are filled in. Fill them in only after step 3 works, or new phones cannot get past the login page.

The free plan pauses a project after a week with no use. Daily use keeps it awake; upgrade when paying dealers join.
