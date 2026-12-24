# Deployment & Next Steps Guide

Follow these steps to deploy the **Cloudflare Live Directory Worker** and publish the **P2P Room** web app to **GitHub Pages**.

---

## Step 1: Deploy the Cloudflare Worker (`p2p-signal`)

The live rooms directory (`/lobby`, `/rooms`) and encrypted Knock handshakes run inside `worker/`.

1. Open a terminal inside the `worker/` folder:
   ```bash
   cd worker
   npm install
   ```
2. Log in to your Cloudflare account (if not already logged in):
   ```bash
   npx wrangler login
   ```
3. Deploy the Worker and Durable Objects:
   ```bash
   npx wrangler deploy
   ```
   > **Note:** If your Cloudflare account already has an older `RoomDurableObject` deployed under KV storage rather than SQLite, rename the `[[migrations]]` tag or follow Wrangler's prompt if updating an existing Worker. On a fresh deployment on the Cloudflare Free Plan, `new_sqlite_classes` works directly with zero paid plan needed.
4. *(Optional Security Hardening)* Once your GitHub Pages URL is live, open `worker/wrangler.toml` and change `ALLOWED_ORIGINS = "*"` to your GitHub Pages origin, then run `npx wrangler deploy` again:
   ```toml
   ALLOWED_ORIGINS = "https://<your-github-username>.github.io,http://localhost:3000"
   ```

---

## Step 2: Push All Files to GitHub

From the project root folder:

```bash
git add .
git commit -m "Add live rooms directory, public room privacy controls, P2P history sync, and Vite Pages workflow"
git push origin main
```

---

## Step 3: Enable GitHub Pages (Vite Build Action)

`.github/workflows/deploy-pages.yml` automatically runs `npm ci && npm run build` and deploys `dist/` whenever you push to `main`.

1. Open your repository on GitHub.
2. Go to **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Open the **Actions** tab to watch **Deploy P2P Room to GitHub Pages** finish, then open your live `https://<your-github-username>.github.io/<repo-name>/` URL.
