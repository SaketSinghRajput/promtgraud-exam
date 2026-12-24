#!/usr/bin/env bash
# Installs the PromptGuard exam server on a fresh Ubuntu 24.04 EC2 instance, with HTTPS.
# Run from the repository folder:  sudo bash deploy/setup-ec2.sh exam.yourdomain.com
# Safe to run again after `git pull`; exam data in /var/lib/promptguard is kept.
set -euo pipefail
DOMAIN="${1:?Usage: sudo bash deploy/setup-ec2.sh exam.yourdomain.com}"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Not a domain name: $DOMAIN"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/promptguard
DATA=/var/lib/promptguard

apt-get update
apt-get install -y caddy
snap install node --classic --channel=22/stable

id promptguard &>/dev/null || useradd --system --home "$DATA" --shell /usr/sbin/nologin promptguard
install -d -m 755 "$APP" "$APP/server" "$APP/server/public"
install -m 644 "$SRC/common.js" "$APP/"
install -m 644 "$SRC/server/server.js" "$APP/server/"
install -m 644 "$SRC"/server/public/* "$APP/server/public/"
install -d -m 700 -o promptguard -g promptguard "$DATA"

# First install only: create the examiner password and show it here, not in the service log.
if [ ! -f "$DATA/state.json" ]; then
  sudo -u promptguard /snap/bin/node -e "require('$APP/server/server.js')({dataDir:'$DATA'})"
fi

cat > /etc/systemd/system/promptguard.service <<UNIT
[Unit]
Description=PromptGuard exam server
After=network.target

[Service]
User=promptguard
Environment=PORT=8787 HOST=127.0.0.1 DATA_DIR=$DATA
# Not /snap/bin/node: the snap launcher cannot run under NoNewPrivileges.
ExecStart=/snap/node/current/bin/node $APP/server/server.js
Restart=always
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

printf '%s {\n\treverse_proxy 127.0.0.1:8787\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable promptguard caddy
systemctl restart promptguard caddy
echo "Done. Examiner page: https://$DOMAIN/"
