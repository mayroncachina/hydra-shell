# SPDX-License-Identifier: GPL-3.0-or-later
# Servidor SSH descartável para os testes de integração. Nunca expor fora de 127.0.0.1.
FROM alpine:latest
RUN apk add --no-cache openssh openssh-sftp-server socat busybox-extras \
    && adduser -D hydra && echo 'hydra:hydra-test-only' | chpasswd \
    && ssh-keygen -A \
    && printf '%s\n' 'PasswordAuthentication yes' 'AllowTcpForwarding yes' 'AllowStreamLocalForwarding yes' \
       'Subsystem sftp /usr/lib/ssh/sftp-server' 'MaxStartups 100' > /etc/ssh/sshd_config
COPY start.sh /start.sh
CMD ["sh", "/start.sh"]
