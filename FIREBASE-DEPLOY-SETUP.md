# Firebase deployment setup

This repository deploys the SANA NET Cloud Functions and Firestore rules from GitHub Actions.

## One-time GitHub setup

1. In Firebase Console, open project `sana-net-hotsopt` and create a service account key for deployment.
2. Give the service account the permissions needed to deploy Cloud Functions and Firestore rules (Cloud Functions Admin, Service Account User, Firebase Rules Admin, and the required project-level deployment permissions).
3. In GitHub, open **Settings → Secrets and variables → Actions → New repository secret**.
4. Create a secret named exactly:

   `FIREBASE_SERVICE_ACCOUNT_SANA_NET_HOTSOPT`

5. Paste the complete JSON key file contents as the secret value.

Keep the JSON key private. Never commit it to this repository.

## Automatic deployment

After the secret is configured, pushes to `main` that change `functions/**`, `firestore.rules`, `firebase.json`, or `.firebaserc` trigger:

```sh
firebase deploy --project sana-net-hotsopt --only functions,firestore:rules
```

You can also start a deployment manually from **GitHub → Actions → Deploy SANA NET to Firebase → Run workflow**.

## Current backend scope

The initial `health` function is only a backend health check. It does not connect to MikroTik yet. RouterOS integration must be implemented with authenticated server-side credentials and authorization checks before any router commands are exposed.
