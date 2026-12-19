# CLT landing page

The page runs a three-cell heat diffusion calculation and a rental interval
example in JavaScript. It never accesses a visitor’s project. Reproduce the
one-step CLT checks from the repository root after installing dependencies:

```sh
pnpm exec tsx apps/landing/heat.mjs
```

The script checks conservation and the 0–100 °C bounds for both coefficients
with the workspace verification kernel. It writes public/heat-results.json,
including solver input, assumptions, result, limitations and a counterexample.
Solver timings and the specific witness may vary. The page uses a simpler
witness (0, 100, 0) for the same failed claim.

## VPS

With Docker Engine and Compose v2 installed, run from apps/landing:

```sh
docker compose up --build --wait
curl -fsS http://127.0.0.1:29251/ -o /dev/null
```

Point clt.osis.ma at the VPS. Add this block to the Caddyfile on the host and reload Caddy.

```caddy
clt.osis.ma {
    encode zstd gzip
    reverse_proxy 127.0.0.1:29251
}
```

Only Caddy needs public ports. The container serves static files on port 8080
and Docker publishes it on IPv4 loopback only.

## GitHub Actions

Pull requests and pushes to main that touch the site or workflow build the
container and compare its HTTP responses with the source. To enable deployment:

1. Create a GitHub environment named `production` restricted to main.
2. Set environment secrets `VPS_HOST` (hostname or IP), `VPS_USER`,
   `VPS_SSH_KEY` (dedicated private deployment key) and `VPS_KNOWN_HOSTS`
   (verified OpenSSH known_hosts line for this host and port). Install the public
   key for that account. It needs tar, curl and Docker Compose access.
   Treat access to a rootful Docker daemon as root access.
3. Set `CLT_DEPLOY` to `true`. Set `VPS_PORT` only if SSH uses a port other
   than 22. Both accept GitHub Actions secrets or variables. A nonempty
   variable takes precedence over the corresponding secret.
4. Run **CLT landing page** manually on main or push a site change to main.
   Check https://clt.osis.ma/ after deployment.

The job copies only the site, Dockerfile and Compose configuration to
`~/clt-landing` and rebuilds there for the VPS architecture. Reserve that folder
for this deployment. To roll back, revert the site change on main and redeploy.

## Mac download

On an Apple silicon Mac with Xcode command line tools and the workspace dependencies installed, run
`pnpm desktop:pkg` from the repository root before building the web image. To package an
existing matching Forge app, use `bash apps/desktop/scripts/pkg.sh` instead. Both produce
`apps/landing/public/downloads/CLT-macOS-arm64.pkg` and its SHA-256 file. These are
ignored by Git. The download button stays hidden when the package is absent.

The site is tested and deployed independently of the macOS build. The installer
job publishes only the downloads directory after both builds succeed. A site-only
deployment retains the previous installer on the VPS. Run the workflow manually on main to refresh the
installer after desktop-only changes. This alpha installer is unsigned and
unnotarized. Installation on a clean Mac remains a manual test.
