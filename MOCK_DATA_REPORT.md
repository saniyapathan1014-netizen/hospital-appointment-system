# Mock Data Cleanup Report

## Mock Data Found

- `db.js`: Preloaded doctors, patients, appointments, availability schedules, fake passwords, stock image URLs, fake phone numbers, and auto-population logic.
- `server.js`: Demo-account self-healing for admin, doctor, and patient logins; generated fallback doctor biography/avatar; artificial API latency; mock-named API dispatcher.
- `app.js`: Demo credential autofill, simulated SMS/email notification toast content, mock-named API calls, and seeded database reset wording.
- `index.html`: Fake profile defaults, fake form placeholder names/emails/phones, and "reset to default seeds" production copy.
- `test.html`: Browser-based integration test runner with seeded user credentials and test registrations.
- `firebase-debug.log` and `.firebase/hosting..cache`: Deployment/debug artifacts containing personal/deployment metadata and stale test runner references.

## Files Affected

- `db.js`: Removed all preloaded records and automatic population. Added production cache support for `admins` so admin login resolves from Firestore instead of a hardcoded account.
- `server.js`: Removed seeded account creation, stopped storing patient passwords in Firestore, renamed `mockFetch` to `apiFetch`, removed artificial latency, and removed fallback avatar/biography content.
- `app.js`: Updated all API calls to `apiFetch`, removed demo credential autofill and simulated notification messages, added avatar empty-state rendering, and changed database reset to clear live records without repopulating.
- `index.html`: Removed fake placeholder/profile data and updated the database action label.
- `firebase.json`: Returned hosting ignore rules to production essentials after deleting non-production files.
- Deleted: `test.html`, `firebase-debug.log`, `.firebase/hosting..cache`.

## Changes Required Before Production Launch

- Create real Firestore records for production staff:
  - `admins`: `{ id, name, email, uid }`
  - `doctors`: `{ id, name, specialization, email, phone, experience, consultation_fee, bio, avatar? }`
  - `patients`, `appointments`, and `availability` should be created only by real user actions or approved admin operations.
- Configure Firebase Security Rules so users cannot read or write unauthorized role data directly from the browser.
- Move privileged admin and doctor management to server-side trusted code, such as Cloud Functions, before handling real patient data at scale.

## Potential Production Risks

- This remains a static frontend with a browser-side API adapter. Without strict Firestore Security Rules, users could bypass UI checks.
- Admin access now depends on a real `admins` Firestore profile matching the Firebase Auth account. No admin can sign in until that record exists.
- Clearing the database now removes doctors, patients, appointments, and availability records. It does not clear admins.
- Existing fake data already written to Firestore before this cleanup must be manually deleted from the live project once.
