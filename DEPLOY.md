# Deploying the marketplace

This folder is the complete product: storefront, Seller Centre, Admin panel and the database engine.
There is nothing to build and nothing to install except **Node.js 24 or newer**. It has no npm packages.

| What | Where |
|---|---|
| Code | `server/` (backend) and `public/` (the three websites) |
| Your data | `data/marketplace.db` (everything), `data/uploads/` (product photos), `data/private/` (CNIC and cheque scans) |
| Sample catalogue | `samples/` (130 test products with placeholder photos from DummyJSON). Loaded into demo installs only. |
| Start command | `node server/server.js` |
| Websites | `/` storefront, `/seller` Seller Centre, `/admin` Admin panel |

**The `data` folder is your business.** Moving the marketplace to another computer or host = copy this whole folder, including `data`.
Starting without a `data` folder creates a new empty marketplace.

## Before going live

1. Decide: keep the demo data, or start clean.
   - Keep everything as it is now: deploy with the `data` folder.
   - Start clean: delete the `data` folder and set `MP_DEMO=0`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (see `.env.example`). Only an admin account, the categories and couriers are created. **Do this for a real launch:** the demo data includes sample sellers, orders and placeholder photos that are not yours to sell with.
2. If you keep the demo data, sign in as admin and **change the demo password** in Admin > Settings, and suspend the demo sellers.
3. Put the site behind **HTTPS**. All hosts below do this for you. Never run it on plain http on the internet: passwords would travel unprotected.
4. Make sure the `data` folder is on a **persistent disk**. On hosts with temporary disks, a restart would erase all orders.
5. Schedule backups: `node server/backup.js` copies the database and files to `backups/<date>` while the site keeps running.

## Courier integration notes

- Courier credentials are stored encrypted. The key is `data/secret.key` (created on first use) or the `MP_SECRET_KEY` environment variable. Back it up with the database (`node server/backup.js` does). Without it the saved credentials cannot be read and must be typed in again. On hosts with a temporary disk, set `MP_SECRET_KEY` so the key survives restarts.
- The server calls the courier's API, so it needs outgoing internet access. Courier URLs must be `https://` addresses on the public internet; internal or private addresses are refused.
- Parcels are checked every 5 minutes (`MP_COURIER_SYNC_MIN`, `0` turns it off). A courier can also push status changes to `/api/courier-webhook/<CODE>?secret=...` (the address is shown in Configure > Webhook; use https).

## Option A: a VPS (DigitalOcean, Hetzner, Contabo, any Ubuntu server) - recommended

```bash
# 1. install Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt-get install -y nodejs
# 2. upload and unzip this folder to /opt/marketplace, then:
cd /opt/marketplace && cp .env.example .env && nano .env      # set MP_DATA_DIR=/opt/marketplace/data and your admin login
# 3. keep it running forever, restart on reboot
sudo npm install -g pm2 && pm2 start ./start.sh --name marketplace && pm2 save && pm2 startup
# 4. HTTPS with your domain (Caddy gets the certificate automatically)
sudo apt-get install -y caddy
echo "yourdomain.com { reverse_proxy localhost:3000 }" | sudo tee /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

Point your domain's A record to the server's IP and open `https://yourdomain.com`.

## Option B: Docker (any server or NAS)

```bash
docker build -t marketplace .
docker run -d --name marketplace --restart unless-stopped -p 3000:3000 \
  -v /srv/marketplace-data:/data \
  -e MP_DEMO=0 -e ADMIN_EMAIL=you@example.com -e ADMIN_PASSWORD=choose-a-long-password \
  marketplace
```

To carry over your existing data, copy the contents of the `data` folder into `/srv/marketplace-data` before the first run.

## Option C: a managed host (Railway, Render, Fly.io)

1. Put this folder in a GitHub repository (do not commit the `data` folder if it has real customer data).
2. Create a new web service from the repository. Start command: `node server/server.js`.
3. Add a **persistent disk / volume** and mount it at `/data`. Set the environment variable `MP_DATA_DIR=/data`.
4. Set `MP_DEMO`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` as environment variables.

Free plans without a persistent disk will lose the database on every restart. Do not use them for real orders.
Shared PHP hosting (cPanel without Node.js) cannot run this.

## Option D: a Windows PC or office server

Install Node.js 24, then double-click `Start Marketplace.bat`. Other devices on the same network can open `http://<this-PC-IP>:3000/`.

## Moving to a new host later

1. On the old host: `node server/backup.js` (or stop the server and copy the `data` folder).
2. Put the three items from the backup (`marketplace.db`, `uploads`, `private`) into the new host's data folder.
3. Start the server. The database upgrades itself automatically if the code is newer.

## What is not included yet

- Online payments (JazzCash, Easypaisa, cards): orders are cash on delivery.
- Ready-made connectors exist only for **Leopards** and **PostEx** (the admin enters just the account details). They were built from open-source integration code, not the couriers' official guides, and tested against mock servers only, not live accounts. Every other courier (TCS, M&P, BlueEX, Trax ...) uses the configurable Custom API connector (Admin > Couriers > Connect > Another courier), which needs the courier's own API guide and credentials, plus the built-in Sandbox test courier.
- Email / SMS notifications and password reset by email.
- It runs as one server with one SQLite database file. That comfortably handles a small or medium marketplace; very high traffic would need a move to a bigger database.
- The code has been tested by its author but has not had an independent security audit. Get one before handling large volumes of customer data.
