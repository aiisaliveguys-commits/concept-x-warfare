# Saltline: Battle for Port Veyra — by Concept X

A three.js modern-warfare browser game by **Concept X**.

The Ashmark Legion holds Port Veyra. Lead Kestrel Squad up the tram street,
cut their relay and reach the boats.

## Play online

Once deployed to GitHub Pages (see below), anyone with the link can play —
no install needed. The public URL looks like:

```
https://<your-github-username>.github.io/<your-repo-name>/
```

## Run locally

```bash
npm install
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

## Build for the web

```bash
npm run build
```

This produces a single self-contained `dist/index.html`
(via `vite-plugin-singlefile`, with all models/textures inlined).
That one file is what gets published to GitHub Pages.

## Controls

| Keys | Action |
|---|---|
| W A S D | Move |
| Shift | Sprint |
| C | Crouch, or slide while sprinting |
| Space | Jump |
| Mouse | Look — left fires, right aims |
| R | Reload |
| 1 2 3 | Weapons |
| G | Throw frag |
| V | Melee |
| F | Use |
| Z | Squad orders |
| 4 5 6 | Support |
| O | Orbit camera |
| Esc | Pause |

Touch controls appear automatically on touch devices.

## Deploy to GitHub Pages (public playable link)

This repo already includes `.github/workflows/deploy.yml`, which builds
and publishes the game automatically on every push to `main`.

1. Create a new **public** repository on GitHub
   (e.g. name it `concept-x-warfare`).
2. Upload / push this project's files to the repo root
   (or unzip `concept-x-warfare.zip` and push its contents).
3. In the repo, go to **Settings → Pages**.
4. Under **Build and deployment → Source**, choose **GitHub Actions**.
5. Wait for the **Deploy to GitHub Pages** workflow run to finish
   (repo → **Actions** tab).
6. Your playable link is shown under **Settings → Pages**:
   `https://<username>.github.io/<repo>/` — share that link with anyone.

> [!NOTE]
> `sky.hdr` was missing from the original upload, so `src/game/assets.ts`
> now falls back to a generated gradient environment if no HDR file is
> found. If you later add a real `src/assets/sky.hdr`, it will be used
> automatically.

## Credits

See [CREDITS.md](CREDITS.md). Branding: **Concept X**.

## Tech

React + Vite + TypeScript + Tailwind CSS 4 + three.js (WebGL).
