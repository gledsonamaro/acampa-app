#!/usr/bin/env bash
# Instala o Acampa numa VPS Ubuntu/Debian (Hostinger, Oracle etc.), com HTTPS automático (Caddy).
# Uso (na VM, como usuário ubuntu):  bash oracle-setup.sh SEU.DOMINIO.COM
set -euo pipefail
if ss -ltn 2>/dev/null | grep -qE ":(80|443)\s"; then echo "PORTAS_EM_USO: já existe um servidor web nas portas 80/443 (ex.: Traefik). Este script NÃO deve ser usado aqui."; exit 1; fi
DOMINIO="${1:?Informe o domínio, ex.: acampa.meusite.com.br (o DNS A deve apontar para o IP público da VM)}"
APP_DIR=/opt/acampa

sudo apt-get update -y
sudo apt-get install -y rsync openssl curl ca-certificates debian-keyring debian-archive-keyring apt-transport-https gnupg

# Node 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# Caddy (HTTPS automático via Let's Encrypt)
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy.list >/dev/null
sudo apt-get update -y && sudo apt-get install -y caddy

# Código do app (esta pasta já deve estar na VM, ex.: scp -r acampa ubuntu@IP:~/acampa-src)
sudo mkdir -p $APP_DIR /var/lib/acampa
sudo rsync -a --exclude node_modules --exclude data --exclude .env "$(dirname "$0")/../" $APP_DIR/
cd $APP_DIR && sudo npm install --omit=dev --no-audit --no-fund

# .env (só cria se não existir)
if [ ! -f $APP_DIR/.env ]; then
  sudo tee $APP_DIR/.env >/dev/null <<ENV
ADMIN_PASSWORD=$(openssl rand -base64 12 | tr -d '/+=')
SYNC_TOKEN=$(openssl rand -base64 24 | tr -d '/+=')
PUBLIC_URL=https://$DOMINIO
PORT=3000
DATA_DIR=/var/lib/acampa
WA_PROVIDER=sim
WA_VERIFY_TOKEN=acampa-verify
# ANTHROPIC_API_KEY=
# WA_TOKEN=
# WA_PHONE_ID=
# WA_APP_SECRET=
ENV
  sudo chmod 600 $APP_DIR/.env
fi

# serviço systemd
sudo tee /etc/systemd/system/acampa.service >/dev/null <<UNIT
[Unit]
Description=Acampa
After=network.target
[Service]
WorkingDirectory=$APP_DIR
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server/index.js
Restart=always
User=root
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload && sudo systemctl enable --now acampa

# HTTPS
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$DOMINIO {
  reverse_proxy 127.0.0.1:3000
  request_body { max_size 20MB }
}
CADDY
sudo systemctl restart caddy

# Firewall: libera 80/443 (ufw e/ou iptables, conforme o que existir na máquina)
if command -v ufw >/dev/null && sudo ufw status | grep -q active; then sudo ufw allow 80/tcp; sudo ufw allow 443/tcp; sudo ufw allow OpenSSH; fi
sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || { sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT; sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT; sudo netfilter-persistent save 2>/dev/null || true; }

# Backup diário do banco e dos arquivos
sudo tee /etc/cron.daily/acampa-backup >/dev/null <<'BK'
#!/bin/sh
mkdir -p /var/backups/acampa
tar czf /var/backups/acampa/acampa-$(date +%F).tgz -C /var/lib/acampa . && find /var/backups/acampa -mtime +14 -delete
BK
sudo chmod +x /etc/cron.daily/acampa-backup

echo; echo "✅ Pronto: https://$DOMINIO"
echo "Senha do painel e SYNC_TOKEN: sudo cat $APP_DIR/.env"
