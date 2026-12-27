# Google Drive OAuth setup

The website stores papers in Pal Szilagyi's private Google Drive. Uploads use Pal's own authorized personal Google account, `szilagyipal@gmail.com`, through OAuth. A service account is not used, because a service account generally cannot upload files into a personal Drive.

Do not create credentials or connect the real account until Pal asks. Do not commit client secrets, refresh tokens, or token files.

## Scope

The app requests only:

```text
https://www.googleapis.com/auth/drive.file
```

This is the narrowest practical Drive scope for creating and updating the paper files the website stores. It does not grant access to the rest of the Drive.

`drive.file` can create files and can modify files the app created, or files and folders the account holder opens or shares with the app. The original status folders were not reachable with this limited authorization, so the app created new private folders inside `A REPOZITORIUM`. Keep the `drive.file` scope. Do not widen it to full Drive access.

## What stays private

- The Drive folders and files stay private.
- The website serves downloads only after its own access checks.
- Unpublished papers are available only to the submitting author and the screening integration.
- Published papers are downloadable through the website.

Folder IDs:

- Root, `A REPOZITORIUM`: `16pNHEN92VJl1GSBzyBUKU_dmWTc44pdn`
- Website files, `repozitorium.hu website files`: `1vXHShsXks-jY1TDIr3kQ6qKInW1T8EXh`
- New submissions: `1nzCkmYLtehCkws8-iglLs82rBTcd4XKw`
- Awaiting author confirmation: `1Hi8T9p5f2dRYgPqvvUQIJ_F7ydK5xeRz`
- Published papers: `1J4EioQscls5aVFuPdzjxnnLEl3lMxF6M`
- Withdrawn papers: `1mWsudCZMxewofhZujZZkR7cQCAQtypfl`

## One-time authorization, when Pal asks

1. In Google Cloud, create an OAuth client for this website. Use an authorized redirect URI that matches `GOOGLE_OAUTH_REDIRECT_URI`. For a local setup that can be `http://127.0.0.1:53682/oauth2callback`. Production must use HTTPS.
2. Put the client ID and client secret in the server environment, not in git.
3. Sign in as `szilagyipal@gmail.com` and run:

```bash
node scripts/authorize-drive.js
```

4. Open the printed URL, approve the `drive.file` consent, and pass the returned code back:

```bash
node scripts/authorize-drive.js AUTHORIZATION_CODE
```

5. The script stores the refresh token in `data/google-drive-oauth.json`, which is gitignored. On the hosting account, prefer `GOOGLE_OAUTH_REFRESH_TOKEN` in the environment.
6. Check that the four website status folders are reachable:

```bash
node scripts/check-drive-access.js
```

7. Set `STORAGE_DRIVER=drive` only after that check succeeds.

Use encrypted connections only. The OAuth redirect and all Drive API calls must use HTTPS in production.
