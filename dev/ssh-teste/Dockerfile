# SPDX-License-Identifier: GPL-3.0-or-later
# Servidor SSH de TESTE para desenvolver o Hydra Shell. Só escuta em 127.0.0.1.
# Uso: ver dev/ssh-teste/README.md
FROM alpine:3.21
RUN apk add --no-cache openssh bash htop vim \
 && ssh-keygen -A \
 && adduser -D -s /bin/bash hydra \
 && echo "hydra:hydra-teste" | chpasswd \
 && mkdir -p /home/hydra/.ssh && chmod 700 /home/hydra/.ssh \
 && sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config \
 && sed -i 's/^#\?AllowTcpForwarding.*/AllowTcpForwarding yes/' /etc/ssh/sshd_config
COPY chave-teste.pub /home/hydra/.ssh/authorized_keys
RUN chown -R hydra:hydra /home/hydra/.ssh && chmod 600 /home/hydra/.ssh/authorized_keys
EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
