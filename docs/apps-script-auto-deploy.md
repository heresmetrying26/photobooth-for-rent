# Apps Script relay: automatic deploy from GitHub

The Drive upload and email relay (`apps-script/upload.gs`) used to need a manual paste and "Deploy > New version" after
every change. The GitHub workflow **Apps Script relay** (`.github/workflows/apps-script.yml`) now does it whenever
`apps-script/upload.gs` changes on `main`, and you can run it by hand from the Actions tab.

## What it does

1. Checks the code: syntax check, then `test-gas-sync`, `test-guest-email` and `test-upload-subfolders`.
2. Pulls the live Apps Script project with clasp 2.4.2.
3. Replaces **only** the file that is the upload relay (the one with the "Drive upload relay" header and `doPost`), whatever
   it is called in the project. Any other file (for example the Drive cleanup script) and the project settings are pushed
   back unchanged. If it cannot tell which file is the relay, it stops and changes nothing.
4. Stamps the file with the commit (`RELAY_BUILD`), pushes it, and publishes a **new version of the same deployment**, so
   the web app URL the website uses never changes.
5. Opens the web app URL and checks it answers with the new build. If not, the run fails and says so.

Until it is set up, the workflow only prints a notice and deploys nothing.

## One-time setup (about 10 minutes)

Do these signed in to the **Google account that owns the Apps Script project** (the photobooth4u account).

1. **Turn on the Apps Script API.** Open https://script.google.com/home/usersettings and switch
   "Google Apps Script API" **On**.
2. **Copy the Script ID.** Open the relay project in Apps Script > Project Settings (gear icon) > IDs > **Script ID** > Copy.
3. **Sign in with clasp once, on your laptop** (needs Node.js). In a terminal:

   ```
   npx @google/clasp@2.4.2 login
   ```

   A browser opens. Sign in with the photobooth4u account and allow access. This creates a file named `.clasprc.json`
   in your user folder (Windows: `C:\Users\<you>\.clasprc.json`, Mac: `~/.clasprc.json`). Open it in Notepad and copy
   **everything** in it.
4. **Add two GitHub secrets.** On GitHub: the repository > Settings > Secrets and variables > Actions >
   **New repository secret**:
   - `CLASPRC_JSON`: paste the whole `.clasprc.json` contents.
   - `GAS_SCRIPT_ID`: paste the Script ID from step 2.
5. **Only if the website uses a different relay URL:** if Netlify has a `DRIVE_SCRIPT_URL` setting, add a repository
   **variable** (Variables tab, not Secrets) `GAS_DEPLOYMENT_ID` with the part of that URL between `/s/` and `/exec`.
   Otherwise the workflow uses the deployment in `netlify/lib/core.mjs` (the one ending in v9OA).
6. **Run it once.** GitHub > Actions > **Apps Script relay** > Run workflow (branch `main`). It should end with
   "Relay is live with build xxxxxxx". After that, every change to `apps-script/upload.gs` on `main` deploys by itself.

After step 4 you can delete `.clasprc.json` from your laptop if you like; GitHub keeps its own copy.

## Good to know

- **Access:** the clasp sign-in lets the workflow manage that account's Apps Script projects (and read Drive file names).
  It is stored only as an encrypted GitHub secret and deleted from the runner after each run. To cut it off, remove the
  "clasp" app at https://myaccount.google.com/permissions and delete the secret.
- **New permissions:** if a future version of the relay needs a permission it never had (for example a new Google
  service), the deploy still succeeds but those calls fail until someone opens the project in Apps Script, runs any
  function once and clicks **Allow**.
- **Manual paste still works:** a pasted copy reports build "manual". The next automatic deploy replaces it.
- **Check what is live:** open the web app URL in a browser. It answers `{"ok":true,...,"build":"<commit>"}`.
