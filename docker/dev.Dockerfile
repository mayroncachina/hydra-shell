# SPDX-License-Identifier: GPL-3.0-or-later
# Ambiente de build no Linux sem instalar nada no sistema: ver docs/DESENVOLVER.md
# trixie: o ONNX Runtime do modelo local exige glibc 2.38 ou mais nova
FROM node:22-trixie
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential pkg-config curl libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev \
    librsvg2-dev libxdo-dev libayatana-appindicator3-dev libdbus-1-dev \
    xvfb xauth x11-utils imagemagick xdotool fonts-dejavu openssh-client
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal -c clippy -c rustfmt \
    && chmod -R a+rwX /usr/local/cargo /usr/local/rustup
WORKDIR /app
