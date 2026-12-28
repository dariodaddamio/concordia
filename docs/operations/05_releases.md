# Publish a version

Only the owner of the repository can do this. It needs no secrets and no computer of your own.

1. Choose the number. `0.3.0` is for everybody. `0.3.0-alpha.1` is for people on the **Early** channel, and `0.3.0` comes after all of its alphas.
2. Tag a commit that is on the default branch:

   ```sh
   git tag v0.3.0-alpha.1
   git push origin v0.3.0-alpha.1
   ```

3. Wait for the **Release** workflow, about 20 minutes. That is an estimate: each build took 4 to 6 minutes on a computer with 4 cores, and the workflow has not run yet. It builds for Windows and Linux, starts each app once, opens a chat, checks the version and makes a draft. If it fails, there is no draft.
4. Open the [releases page](https://github.com/dariodaddamio/concordia/releases), write what is new, and choose **Publish release**.

GitHub's box **Set as a pre-release** decides who gets it. The workflow ticks it for an alpha. If an alpha turns out well, clear the box and choose **Set as the latest release**: everybody on Stable then gets that same build, which goes on calling itself **Concordia (Early)**. For a version that says only **Concordia**, publish one without `-alpha`.

The first version must not be an alpha, because the install command reads its script from the latest release that is not a pre-release.

## When a version is bad

Publish a higher number with the fix. No app goes back by itself. To stop others from getting the bad one, delete its release; those who have it keep it until the fix.

## Try a build without a release

On the **Actions** page, choose **Release → Run workflow**. It does the same up to the draft.

## Why it is built like this

- The apps are not signed. Windows then checks no signature on an update, so an update is as safe as the GitHub account that can publish here: use two-factor sign-in. The app compares each download with the SHA-512 in the release's `latest*.yml`, over HTTPS.
- Every release has the same `latest.yml` and `latest-linux.yml`, also an alpha. Only GitHub's pre-release mark tells the channels apart. That is why a mark can be changed without a new build.
