# Store Submission Checklist (Google Play Store & F-Droid)

## 1. Consistent Release Signing Key (One-Time Setup)
Before uploading to Google Play Store, generate a persistent release keystore locally (never commit it to git) and add it to GitHub Repository Secrets so every release APK/AAB is signed with the exact same key:

```bash
keytool -genkeypair -v -keystore kingcraft-upload.keystore \
  -alias kingcraft -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 kingcraft-upload.keystore
```

Set these 4 GitHub Actions repository secrets (`Settings -> Secrets and variables -> Actions`):
- `ANDROID_KEYSTORE_BASE64`: base64 output above
- `ANDROID_KEYSTORE_PASSWORD`: keystore password
- `ANDROID_KEY_ALIAS`: `kingcraft`
- `ANDROID_KEY_PASSWORD`: key password

---

## 2. Google Play Store Submission
1. **App ID:** `net.greyharbor.kingcraft` (`minSdk 24`, `compileSdk 37`, `targetSdk 37`).
2. **Artifact:** Upload `KingCraft_<ver>_android.aab` from the GitHub Release (or `kingcraft-android-aab` workflow artifact).
3. **Store Listing:** Copy title, short description, full description, icon, and screenshots from `fastlane/metadata/android/en-US/`.
4. **Privacy Policy URL:** `https://chipcreates.github.io/KingCraft/privacy.html` (served from `public/privacy.html` via GitHub Pages).
5. **Data Safety:**
   - Does your app collect or share any required user data types? **No** (100% offline, no `INTERNET` permission).
6. **App Content:**
   - Ads: **No**
   - Target audience / Content rating: **Everyone** (classic chess).

---

## 3. F-Droid Submission
1. Fork `https://gitlab.com/fdroid/fdroiddata`.
2. Copy `fdroid/net.greyharbor.kingcraft.yml` to `metadata/net.greyharbor.kingcraft.yml`.
3. F-Droid automatically picks up `fastlane/metadata/android/en-US/` (title, descriptions, icon, screenshots) directly from this repository.
4. Open a Merge Request against `fdroiddata`.
