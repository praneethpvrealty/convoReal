# Shipping the Android build to Google Play

Companion to `RELEASE.md`, which covers both platforms. This file is the
Google Play path: what the repo already has, what changed for Play's
policies, and the exact order to run things in. Builds and signing run
on EAS; nothing needs Android Studio.

Publisher: **not confirmed yet.** The account type decides the path:

- **Organization account** — needs a D-U-N-S number (free from Dun &
  Bradstreet, up to 30 days), a registration document whose name
  matches the D-U-N-S profile, a representative's government ID and a
  verified website. The 12-tester rule below is written for personal
  accounts only.
- **Personal account** — a new one must run a closed test with at least
  12 testers opted in for 14 days in a row before it can apply for
  production. Internal testing works without this.

Google's pages: [account types](https://support.google.com/googleplay/android-developer/answer/13634885),
[required information](https://support.google.com/googleplay/android-developer/answer/13628312),
[testing requirement](https://support.google.com/googleplay/android-developer/answer/14151465).

## Readiness audit

### Ready

| Item              | State                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package name      | `com.convoreal.app` (`app.json` → `android.package`). Permanent once the first bundle is uploaded                                                                                                 |
| Target API        | targetSdk 36, compileSdk 37 from React Native 0.88. Play has required 36 since 31 Aug 2026 and moves to 37 in August 2027                                                                         |
| Build profile     | `production` in `eas.json`: `app-bundle` (.aab), `autoIncrement`, `appVersionSource: "remote"`, so EAS owns `versionCode`                                                                         |
| Marketing version | `1.0.0` — it is public on the store listing                                                                                                                                                       |
| Signing           | EAS-managed upload keystore (the production builds already use it). Play App Signing holds the real signing key                                                                                   |
| Account deletion  | In the app (More → Delete account; the phone-verification screen; Den → Settings) and on the web at `/privacy#data-deletion`, which Play asks for as the "Delete account URL"                     |
| Privacy policy    | `/privacy` has a mobile-app section; search and Helper data are still missing from it                                                                                                             |
| App Links         | `intentFilters` with `autoVerify`; the site serves `/.well-known/assetlinks.json` from `ANDROID_APP_CERT_SHA256`, which already lists the EAS upload key; the Play signing key is added in step 4 |
| OTA updates       | `.github/workflows/eas-update.yml` publishes to `preview` and `production`, skipping a channel with no build at the current runtime                                                               |
| Submit config     | `eas.json` → `submit.production.android`: `internal` track, `draft` release, so `eas submit` never publishes to users by itself                                                                   |

### Changed for Play policy

**Payments.** Play's Payments policy requires Google Play Billing for
digital goods bought in the app, and forbids links or calls to action
leading to another payment method. AI credits and plan upgrades are
digital goods, so `SHOW_PURCHASE_LINKS` (`lib/store-policy.ts`) is now
false on Android as well as iOS: the balance, breakdown, plan badge and
ledger still show; the "Top up on the web" button and the upgrade call
to action are gone. The app must not tell users to go to the website to
pay either — that is also steering. Owners buy on the web dashboard,
and purchases appear in the app straight away.

**Permissions.** Rechecked on 25 Dec 2026 on Expo SDK 58 with
`expo prebuild -p android` and the libraries' own manifests; the
upgrade and the Pulse widget added nothing that needs a declaration. Removed:

- `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, added by
  `expo-audio` for background playback the app never uses
  (`enableBackgroundPlayback: false`). A declared foreground-service
  type needs its own Play Console declaration and a demo video.
- `SYSTEM_ALERT_WINDOW` (draw over other apps) — `blockedPermissions`.
- `ACCESS_FINE_LOCATION`, added by `expo-location` — "Near me" only
  needs an approximate position. This takes effect in the first build
  made after the change; earlier builds still ask for precise location.
- `WRITE_CONTACTS`, added by `expo-contacts` — the app only reads the
  contacts a user picks.

What remains: internet and network state, approximate location
(foreground only), read contacts, record audio and audio settings,
camera, biometrics, vibrate, notifications, start at boot (to restore
scheduled notifications), and storage read/write capped at API 32 for
the image picker on old devices.

`expo-location` also lists two services typed `location`, but without
the `FOREGROUND_SERVICE` permissions they cannot run in the foreground
and the app never starts them. If Play Console still asks for a
foreground-service declaration after the upload, that is where it comes
from.

## Steps, in order

### 1. Create the app in Play Console

Play Console → Create app: name **ConvoReal**, default language English
(India), **App**, **Free**, accept the declarations.

### 2. Build the bundle

```bash
cd mobile
eas build -p android --profile production
```

Build from current `main`. Production build v27 (29 Oct 2026) predates
the Expo 58 upgrade and must not be uploaded: it is on an older runtime
and would never receive an OTA update.

### 3. First upload by hand

Google's API cannot create an app's first release, so `eas submit`
fails until one exists. Download the `.aab` from the EAS build page and
upload it under Testing → Internal testing → Create release. Add the
team as internal testers.

A phone with the sideloaded test APK must uninstall it before
installing from Play: Play signs with a different key, and Android
refuses to replace one with the other. Data lives on the server, so
signing in again brings it back.

### 4. App signing fingerprint → App Links

Play Console → Test and release → App integrity → App signing: copy
the SHA-256 of the **app signing key** and of the **upload key**. Set
both, comma-separated, as `ANDROID_APP_CERT_SHA256` on the Vercel
production project and redeploy. The signing key covers Play installs;
the upload key (the EAS keystore) covers sideloaded preview APKs and is
already set, so keep it and add the signing key.
Check `https://www.convoreal.com/.well-known/assetlinks.json` lists them.

Add the signing key's SHA-1 to the Google Maps key's Android
restrictions as well, or maps stay blank in the Play install.

### 5. Service account, so later submits are one command

1. Google Cloud console → IAM → Service accounts → create one, then
   Keys → Add key → JSON.
2. Play Console → Users and permissions → Invite the service account's
   email with "Release to testing tracks" and "Manage testing tracks"
   (add "Release to production" if production promotes should be
   scripted too).
3. `eas credentials -p android` → production → Google Service Account →
   upload the JSON. It lives on EAS, never in the repo.

From then on: `eas submit -p android --profile production --latest`.

### 6. Store listing

The text, icon and feature graphic are in `docs/play-store/`
(`listing.md` has every field). They sit outside `mobile/` so that
editing them does not publish an OTA update. Still needed: 2 to 8 phone
screenshots, taken in the demo workspace.

### 7. App content

| Section                | Answer                                                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacy policy         | `https://www.convoreal.com/privacy`                                                                                                                                                                                       |
| App access             | Restricted — provide a demo staff login (email + password) with sample data, whose phone number is already verified, or the reviewer stops at a WhatsApp code they cannot receive. Keep the password in Play Console only |
| Ads                    | No ads                                                                                                                                                                                                                    |
| Content rating         | Utility/productivity; user-generated content and user interaction: yes; no violence. See below                                                                                                                            |
| Target audience        | 18 and over                                                                                                                                                                                                               |
| Data safety            | See below                                                                                                                                                                                                                 |
| Government / financial | No / No                                                                                                                                                                                                                   |
| Delete account URL     | `https://www.convoreal.com/privacy#data-deletion`                                                                                                                                                                         |

**Content rating.** Answer yes wherever the questionnaire asks about
user-generated content or users interacting: listings are published to a
public website, and the inbox carries WhatsApp text, media and voice
messages. Answer no to sharing a user's location with other users (a
customer's WhatsApp pin only shows as a map link) and to unrestricted
internet access. The App Store answers are the same. Read the questions in
Play Console before answering; their exact wording was not checked here.

A yes also brings in Google's [user-generated content
policy](https://support.google.com/googleplay/android-developer/answer/9876937):
terms that ban objectionable content, in-app reporting, and in-app
blocking for one-to-one messages. Confirm the submitted build has all
three.

**Data safety.** Data is encrypted in transit; users can request
deletion; nothing is shared with third parties in Google's sense, as
long as every provider below acts only on our behalf (sending a WhatsApp
message is a user-initiated transfer). Confirm that in each contract
before submitting. The answers below follow section 7 of `/privacy`
(#1747). The providers that search, location and the AI features reach:

- Vercel and Supabase: both, to run the search.
- Google Places: search text and picked places, not the phone's position.
- Google Maps: the map view, which opens at the user's position.
- Google Gemini: most Helper questions with the recent chat and the
  records needed to answer them; Helper voice recordings with recent
  contact, project and listing names; and the messages, text, images and
  recordings the other AI features work on.
- Sentry: crash reports and a 10% sample of traces, cleaned as below.

| Data type                        | Collected | Purpose                                                | Optional |
| -------------------------------- | --------- | ------------------------------------------------------ | -------- |
| Name, email, phone number        | Yes       | Account management, app functionality                  | No       |
| Address                          | Yes       | App functionality (customer invoices, billing details) | Yes      |
| Other personal info              | Yes       | App functionality (GSTIN/PAN for invoices and billing) | Yes      |
| User IDs                         | Yes       | Account management, app functionality, analytics       | No       |
| Contacts                         | Yes       | App functionality (picked contacts)                    | Yes      |
| Approximate location             | Yes       | App functionality (nearby listings)                    | Yes      |
| In-app search history            | Yes       | App functionality, analytics                           | No       |
| App interactions (Helper use)    | Yes       | Analytics                                              | No       |
| Other user-generated content     | Yes       | App functionality, analytics                           | No       |
| Photos and videos                | Yes       | App functionality                                      | Yes      |
| Files and documents              | Yes       | App functionality                                      | Yes      |
| Voice or sound recordings        | Yes       | App functionality                                      | Yes      |
| Other in-app messages            | Yes       | App functionality, analytics                           | No       |
| Crash logs, diagnostics          | Yes       | Analytics (stability)                                  | No       |
| Device or other IDs (push token) | Yes       | App functionality                                      | Yes      |

None of these is "processed ephemerally":

- **Search.** Every Helper voice transcript and some typed Helper
  questions are saved, with no scheduled deletion. Property search text
  is not saved as a history, but it travels in request URLs.
- **Location.** "Near me" sends the position the phone gives it in the
  request URL. The app's database does not store it, and it is only sent when the
  user taps "Near me". Whether Vercel, Supabase or Cloudflare logs keep
  request URLs, and for how long, is not confirmed.
- **Helper questions and other content.** Listings, notes, deals and
  requirements are saved in the workspace. Helper questions are saved
  when they ask for something we do not offer, or when the answer can be
  reused for other users.
- **App interactions.** Each Helper answer, tour started or finished and
  support request is saved with the user ID and workspace
  (`copilot_events`).
- **AI request log.** `ai_call_log` keeps up to the first 500 characters
  of the text sent to Gemini and of the reply, to measure cost and
  improve answers, for 30 days. That is why search, messages and other content also
  say "analytics". The text can include names, phone numbers and customer
  messages.

**Deletion.** "Users can request deletion" holds for the account and its
workspace. Two records are not linked to a user or workspace, so they
stay after a deletion and cannot be found for one person: the AI request
log, until its 30 days are up, and the reusable Helper questions, which
have no erasure date yet.

**Not on this form.** Searches and listing views on an agency's public
pages are saved, but they happen on the website in a browser, not in the
app. The app only shows them to the agency. `/privacy` covers them.

**What reaches Sentry** (28 Dec 2026, #1684, #1725, #1723, #1731,
#1739). Before these changes, search text and "Near me" coordinates
could reach Sentry in recorded links. Now:

- Links lose everything after `?` or `#`. Share and invite tokens, phone
  numbers, coordinates and Google place IDs in what is left are masked.
- Messages and errors also have emails, phone numbers, tokens and place
  IDs masked.
- The same cleaning covers errors, traces, breadcrumbs, crashes and the
  trace name in upload headers.

This is live on the website, and on Android through an OTA update. An
Android emulator run with made-up data (before the place ID rules) found
no raw values in anything sent. It does not change an answer above:
crash logs and diagnostics are still collected, and search and location
still reach the other providers.

Limits:

- Reports sent to Sentry before these changes are not cleaned. Check how
  long Sentry keeps them.
- A phone cleans its reports only once it has the OTA update, so the
  first launch of an older build is not covered. Include the fixes in the
  next production build.
- iOS needs a new build to get any of this.
- Unusual text, such as search words typed into an error message, has
  no pattern to match and is not masked.
- Not tested on a physical phone, a Play-signed build or real Sentry.

**Settle before submitting:**

- Approximate location: the table is right only for a build made without
  `ACCESS_FINE_LOCATION`. Submit that build, check its permission list in
  Play Console, and make sure no older build is still active on any track.
  Try "Near me" and its map on a phone first. Production build 36
  (28 Dec 2026) is the first one made without it.
- Check the data types, "optional", "ephemeral" and "analytics" against
  the definitions in Play Console. Google's help page could not be opened
  while this was written.

### 8. Promote to production

A personal account must finish the 12-tester closed test first. Once
testers have signed off: Release → Production → Create
release from the internal build, rollout 20% first. New apps get a
review that can take up to a week.

## After it is live

JS-only changes reach Play installs through `eas-update.yml` on the
`production` channel. A native change (new module, plugin or
permission) needs a new `eas build -p android --profile production` and
a submit; the workflow warns and skips `production` until that build
exists.
