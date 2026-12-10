#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Chave pública do teste, um "Docker" falso num socket e um HTTP interno na 8080.
set -e
mkdir -p /home/hydra/.ssh /srv/www
printf '%s\n' "$HYDRA_TEST_PUBKEY" > /home/hydra/.ssh/authorized_keys
chown -R hydra /home/hydra/.ssh && chmod 700 /home/hydra/.ssh
echo '{"interno":true}' > /srv/www/index.html
httpd -p 127.0.0.1:8080 -h /srv/www
BODY='[{"Id":"fake1","Names":["/remoto-web-1"],"State":"running","Image":"nginx"}]'
printf 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' "${#BODY}" "$BODY" > /srv/docker-reply
socat UNIX-LISTEN:/tmp/docker.sock,fork,mode=666 SYSTEM:'sed -u "/^\r$/q" >/dev/null; cat /srv/docker-reply' &
exec /usr/sbin/sshd -D -e
