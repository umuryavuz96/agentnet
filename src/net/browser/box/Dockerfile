# The closed box of an agents' browser (AGENT-1113 job 7): the base of its image. Pinned: the base image by its digest, Debian's packages
# by a snapshot date. Google Chrome comes after this build (box.ts ensureBoxImage): agentnet downloads Google's package on this computer,
# checks its SHA-256 (chrome.json) and unpacks its files into the image unchanged. Its xz needs 257 MB to unpack, which a small container
# machine shared with other containers does not have. No VNC, no port: picture and input go through `docker exec` (screen.py), the
# network through agentnet's way out (relay.py).
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
ARG SNAPSHOT=20261201T000000Z
# Chrome's own dependencies (the Depends of its package, with Debian trixie's names), the virtual screen, and Python for the three helpers.
RUN printf 'Types: deb\nURIs: http://snapshot.debian.org/archive/debian/%s\nSuites: trixie trixie-updates\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n\nTypes: deb\nURIs: http://snapshot.debian.org/archive/debian-security/%s\nSuites: trixie-security\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$SNAPSHOT" "$SNAPSHOT" > /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Retries=5 update \
 && apt-get install -y --no-install-recommends ca-certificates fonts-liberation libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 \
      libcairo2 libcups2t64 libcurl4t64 libdbus-1-3 libexpat1 libgbm1 libglib2.0-0t64 libgtk-3-0t64 libnspr4 libnss3 libpango-1.0-0 libudev1 libvulkan1 \
      libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
      python3 python3-xlib python3-pil xvfb xauth fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* /usr/share/doc /usr/share/man \
 && useradd -m -u 10001 box && mkdir /profile && chown box /profile && chmod 700 /profile
COPY box.sh relay.py screen.py visits.py /opt/box/
# a checkout can have any umask: the box user reads the helpers, and nobody in the box changes them
RUN chmod 0755 /opt/box && chmod 0644 /opt/box/*
ENV DISPLAY=:1 HOME=/home/box
