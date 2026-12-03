# Deploying next to your main website

This guide adds **wideformat.anthnyjhn.com** to the server that already runs **anthnyjhn.com** in Docker.

## How it will work

Only one container can listen on ports 80 and 443. Right now that is your main website. We put a small
**Caddy** container on those ports instead. Caddy reads the domain name of each visit, sends it to the
right container, and gets free HTTPS certificates for both sites automatically.

```
Internet ──► ports 80/443 ──► caddy ──┬──► anthnyjhn.com            → your main website container
                                      └──► wideformat.anthnyjhn.com → wideformat container
```

The three containers talk over a private Docker network called `web`. Only Caddy is reachable from outside.

Downtime: about a minute for the main site, during step 8 only.

---

## Step 1: Look at what is running now

SSH into the server, then run:

```bash
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Ports}}"
```

Find your main website's row and write down:

* **Name**: e.g. `mysite`. This is `MAIN_SITE_CONTAINER`.
* **Ports**: e.g. `0.0.0.0:80->8080/tcp`. The number **after the arrow** is the port inside the container
  (here `8080`). This is `MAIN_SITE_PORT`.

Then check whether it was started with Docker Compose:

```bash
docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' MAIN_SITE_CONTAINER
```

* It prints a folder: the main site uses Compose, and that folder holds its `docker-compose.yml`. Follow step 8A.
* It prints nothing: the main site was started with `docker run`. Follow step 8B.

> If the image is `nginx-proxy`, `traefik`, `jc21/nginx-proxy-manager` or `caddy`, you already have a reverse
> proxy. Don't follow steps 7–8. Add `wideformat.anthnyjhn.com → wideformat:3000` to that proxy instead.

## Step 2: Add the DNS record (Hostinger)

hPanel → **Domains** → anthnyjhn.com → **DNS / Nameservers** → **DNS records**.

First look at the existing record for `@` (the main domain), then add a record for `wideformat` that points
to the same place:

| Type | Name | Points to | TTL |
|---|---|---|---|
| `CNAME` | `wideformat` | `YOURNAME.duckdns.org` | 300 |

Using a CNAME to your DuckDNS name means the subdomain follows DuckDNS whenever your IP changes.
If the `@` record is an `A` record with a fixed IP and you prefer that, add an `A` record for `wideformat`
with the same IP instead.

Check it after a few minutes (both should show the same IP):

```bash
nslookup wideformat.anthnyjhn.com
```

```bash
nslookup anthnyjhn.com
```

**Ports:** 80 and 443 must both reach the server. On a Hostinger VPS, check hPanel → VPS → **Firewall**.
On a home server, check that your router forwards both ports. Port 80 is needed to issue the certificates.

## Step 3: Make sure git and Docker Compose are installed

```bash
docker compose version
```

```bash
git --version
```

If git is missing (Ubuntu/Debian):

```bash
sudo apt update && sudo apt install -y git
```

## Step 4: Download the code

The repository is private, so GitHub asks for a username and password. Use your GitHub username, and for
the password use a **personal access token**: GitHub → Settings → Developer settings → Personal access
tokens → **Fine-grained tokens** → Generate. Give it access to `anthnyjhn/wideformat` only, with
**Contents: Read-only**.

```bash
cd ~ && git clone -b claude/vibrant-carson-z85m07 https://github.com/anthnyjhn/wideformat.git
```

## Step 5: Create the settings file

```bash
cd ~/wideformat && cp .env.example .env
```

Generate a random secret and copy what it prints:

```bash
openssl rand -hex 32
```

```bash
nano .env
```

Set these lines, then save with Ctrl+O, Enter, Ctrl+X:

```
BASE_URL=https://wideformat.anthnyjhn.com
ADMIN_USERNAME=admin
ADMIN_PASSWORD=choose-a-strong-temporary-password
SESSION_SECRET=paste-the-random-secret-here
TZ_DISPLAY=Australia/Sydney
```

Delete the `DB_PATH` and `PORT` lines, or leave them. Docker Compose sets those itself.

## Step 6: Create the shared network and start Wideformat

```bash
docker network create web
```

```bash
cd ~/wideformat && docker compose up -d --build
```

Check that it's running. Wait about 30 seconds until it says `(healthy)`:

```bash
docker ps --filter name=wideformat
```

Your main site is untouched so far. Wideformat isn't reachable from outside yet.

## Step 7: Prepare Caddy

```bash
mkdir -p ~/caddy && cp ~/wideformat/deploy/caddy/* ~/caddy/
```

```bash
nano ~/caddy/Caddyfile
```

Replace `MAIN_SITE_CONTAINER:MAIN_SITE_PORT` with the values from step 1, e.g. `mysite:8080`.
If your main site doesn't use `www.`, you can remove `www.anthnyjhn.com` from that line.

## Step 8: Hand ports 80/443 over to Caddy

### 8A: The main site uses Docker Compose

Open the main site's `docker-compose.yml` (in the folder from step 1). Back it up first:

```bash
cp docker-compose.yml docker-compose.yml.bak
```

In the website service, **remove the `ports:` lines** (or comment them out with `#`) and add the `web`
network. Then add the `networks:` block at the bottom of the file:

```yaml
services:
  mysite:                 # your existing service — keep everything else as it is
    # ports:
    #   - "80:8080"
    networks:
      - default
      - web

networks:
  web:
    external: true
```

Apply it (in the main site's folder):

```bash
docker compose up -d
```

### 8B: The main site was started with `docker run`

Connect it to the `web` network:

```bash
docker network connect web MAIN_SITE_CONTAINER
```

Its ports are still published, and Docker can't remove published ports from a running container: it has to
be re-created without the `-p 80:...` / `-p 443:...` options. If you still have the original `docker run`
command, stop the old container, then run that command again **without the `-p` options** and with
`--network web` added:

```bash
docker stop MAIN_SITE_CONTAINER && docker rename MAIN_SITE_CONTAINER MAIN_SITE_CONTAINER-old
```

If you don't have the command any more, run
`docker inspect MAIN_SITE_CONTAINER` and send me the output (remove any passwords first). I'll write the
exact command for you.

### Start Caddy

```bash
cd ~/caddy && docker compose up -d
```

Watch it get the certificates (Ctrl+C to stop watching):

```bash
docker logs -f caddy
```

Look for `certificate obtained successfully` for both domains.

## Step 9: Test

1. Open **https://anthnyjhn.com**. Your main site should load with the padlock.
2. Open **https://wideformat.anthnyjhn.com**. Sign in with the admin username and password from `.env`,
   and set a new password when asked.
3. **Settings → System**: check the site address, and add Condobolin IT Solutions' phone, email and website.
4. **Settings → Users**: add your staff. Each person sets a scan PIN under *My account*.
5. Add one stock material, export its shelf sticker, print it, and scan it with a phone to check that the QR code works.

**Rollback** if the main site has problems: `cd ~/caddy && docker compose down`, then restore the main site
(`cp docker-compose.yml.bak docker-compose.yml && docker compose up -d`, or for 8B
`docker rm MAIN_SITE_CONTAINER && docker rename MAIN_SITE_CONTAINER-old MAIN_SITE_CONTAINER && docker start MAIN_SITE_CONTAINER`).

---

## If you can only use port 8080

Some internet connections block ports 80 and 443. In that case Caddy takes over **port 8080** instead and
splits traffic by domain name:

* `http://wideformat.anthnyjhn.com:8080` → Wideformat
* anything else on 8080 (`anthnyjhn.com:8080`, your DuckDNS name, the IP address) → the main website, as before

The sites use plain **HTTP**, because HTTPS certificates need port 80 or 443. Use the files in
`deploy/caddy-8080/` instead of `deploy/caddy/`. Your main site container has to give up port 8080 to
Caddy, so it is re-created without its port (a few seconds of downtime).

1. In `~/wideformat/.env` set `BASE_URL=http://wideformat.anthnyjhn.com:8080`.
2. Copy `deploy/caddy-8080/*` to `~/caddy/` and start Caddy after re-creating the main site container with
   `--network web` and no `-p` option, named `mainsite`.
3. Router: forward outside port 8080 → server port 8080 (as before).

---

## Updating to a new version

```bash
cd ~/wideformat && git pull && docker compose up -d --build
```

Your data is in the `wideformat-data` Docker volume. It is kept when you update or rebuild.

## Backups

Make a backup now (safe while the app is running):

```bash
cd ~/wideformat && docker compose exec -T wideformat node scripts/backup.js
```

Copy the backups out of the container to a normal folder:

```bash
docker cp wideformat:/data/backups ~/wideformat-backups
```

To do both every night at 2 am, open your crontab:

```bash
crontab -e
```

and add this line:

```
0 2 * * * cd ~/wideformat && docker compose exec -T wideformat node scripts/backup.js && docker cp wideformat:/data/backups ~/wideformat-backups
```

The last 14 backups are kept. Copy `~/wideformat-backups` off the server now and then
(e.g. to Google Drive or a USB disk). A backup only on the same server doesn't protect against losing the server.

## Troubleshooting

| Problem | Check |
|---|---|
| Caddy logs show certificate errors | DNS isn't pointing at the server yet (step 2), or port 80 is blocked by the firewall or router. Caddy keeps retrying. |
| `502 Bad Gateway` on the main site | The name or port in the Caddyfile is wrong, or the main container isn't on the `web` network: `docker network inspect web`. After fixing: `cd ~/caddy && docker compose restart`. |
| `502` on wideformat | `docker logs wideformat` |
| Can't sign in / keeps returning to the sign-in page | Use **https://**. Sign-in cookies are only sent over HTTPS. |
| `port is already allocated` when starting Caddy | Something still publishes 80/443. Run `docker ps` and remove those ports from that container (step 8). |
| QR codes open the wrong address | Settings → System → Site address, then re-export and re-print the stickers. |
