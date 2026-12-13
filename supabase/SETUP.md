# Login + cloud backup setup

Login is by **Google account** (free) through **Firebase Authentication**. Mobile OTP is built in too,
but needs Firebase's paid Blaze plan for SMS: after adding billing, set `PHONE_OTP = true` in `cloud.js`.
The khata is backed up to **Supabase**, which accepts the Firebase login.

Already done for the live app (Firebase project `nirmaan-khata-62aec`, Supabase project `ptbapkaeohhamcwmdzab`):

1. **Firebase** (console.firebase.google.com):
   - Authentication → Sign-in method → **Google**: Enabled (public name "Nirmaan Khata").
   - Authentication → Sign-in method → **Phone**: Enabled. Test number `+91 99999 11111`, code `123456` (no SMS sent).
   - Authentication → Settings → **Authorized domains**: `mukundkeshri6-creator.github.io` added (localhost is there by default).
   - Authentication → Settings → **SMS region policy**: Allow → India only.
   - Project settings → Your apps → Web app: its `firebaseConfig` is in `cloud.js` as `FB` (public by design).
2. **Supabase** (supabase.com/dashboard):
   - Authentication → Sign In / Providers → **Third-Party Auth** → Firebase, project ID `nirmaan-khata-62aec`.
   - SQL Editor: `schema.sql` run (table `records`, bucket `photos`, rules keyed on the Firebase user).
   - Project Settings → API Keys: Project URL and **publishable** key are in `cloud.js`. Never put a **secret** key in the app.

## Limits and costs
- Firebase free (Spark) plan: **10 OTP SMS a day** for the whole project. To raise it, add a billing account
  (Blaze plan) in Firebase; then each SMS is charged (see Firebase's pricing page for India).
- Supabase free plan pauses a project after a week with no use. Daily use keeps it awake.
