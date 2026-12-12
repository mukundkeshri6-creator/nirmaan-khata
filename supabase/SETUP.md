# Cloud backup setup (one time, about 10 minutes)

Nirmaan Khata uses Supabase (free plan) for login and cloud backup.

1. **Make the project.** Sign up at supabase.com, then click **New project**.
   - Name: `nirmaan-khata`
   - Region: **Mumbai (ap-south-1)**
   - Database password: anything strong. Keep it safe; the app does not need it.
2. **Make the tables.** Go to **SQL Editor → New query**, paste all of `schema.sql` and click **Run**. It should say "Success".
3. **Send a code, not a link, in the login email.** Go to **Authentication → Emails (Templates)**. In both **Confirm signup** and **Magic Link**, put this in the message body:
   `Your Nirmaan Khata login code: {{ .Token }}`
4. **Give the app its address.** Go to **Project Settings → API** (or **API Keys**). Copy the **Project URL** and the **anon / publishable key** into `cloud.js`:
   ```js
   const CLOUD_URL = 'https://xxxx.supabase.co';
   const CLOUD_KEY = 'eyJ... or sb_publishable_...';
   ```
   This key is public by design. Row-level security in `schema.sql` keeps every login's data private. Never put the **service_role / secret** key in the app.
5. **Before real dealers use it:** Supabase's built-in email sends only a few login emails per hour. Under **Authentication → SMTP**, connect a mail service (for example Resend or Brevo, which have free plans) so codes always arrive.

The free plan pauses a project after a week with no use. Daily use keeps it awake; upgrade when paying dealers join.
