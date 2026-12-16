# syntax=docker/dockerfile:1
# The wubl live system: Debian 13 (trixie), amd64. build.sh exports this image's filesystem into a
# squashfs; nothing here runs as a container in production.
FROM debian:trixie AS rootfs

ARG DEBIAN_FRONTEND=noninteractive
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]

# Lean image: no docs, man pages or translations from packages.
COPY rootfs/etc/dpkg/dpkg.cfg.d/01-wubl-lean /etc/dpkg/dpkg.cfg.d/01-wubl-lean
RUN sed -i 's/^Components: main$/Components: main contrib non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources

# The initramfs is built once, at the end, with the wubl loader in it.
RUN mkdir -p /etc/initramfs-tools/conf.d && printf 'COMPRESS=zstd\nMODULES=most\n' > /etc/initramfs-tools/conf.d/wubl \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      linux-image-amd64 live-boot initramfs-tools zstd busybox \
      systemd systemd-sysv systemd-resolved systemd-timesyncd udev dbus libpam-systemd kmod sudo \
      intel-microcode amd64-microcode \
      firmware-sof-signed firmware-intel-sound firmware-intel-graphics firmware-amd-graphics \
      firmware-misc-nonfree firmware-realtek firmware-iwlwifi firmware-atheros \
      pipewire pipewire-bin pipewire-alsa pipewire-pulse pipewire-jack wireplumber rtkit alsa-utils alsa-ucm-conf \
      cage libgl1-mesa-dri libegl-mesa0 libgbm1 libvulkan1 mesa-vulkan-drivers \
      libgtk-3-0t64 libnss3 libasound2t64 libcups2t64 libxss1 libxtst6 libatk-bridge2.0-0t64 libdrm2 libxkbcommon0 \
      libsecret-1-0 libnotify4 xdg-utils \
      fonts-dejavu-core fonts-jetbrains-mono ca-certificates \
      iwd iproute2 exfatprogs dosfstools \
 && apt-get clean && rm -rf /var/lib/apt/lists/*

# The performer. Audio and realtime groups, no password, sudo only for power.
RUN useradd --create-home --shell /bin/bash --groups audio,video,input,render,plugdev wubl \
 && passwd -d wubl && passwd -l root \
 && touch /home/wubl/.hushlogin && chown wubl:wubl /home/wubl/.hushlogin \
 && rm -f /etc/motd /etc/update-motd.d/* \
 && mkdir -p /etc/network

# The app: the released, checksummed linux-x64 bundle (build.sh unpacks and verifies it).
COPY --chown=root:root .stage/bundle/ /opt/wubl/
# The release archive keeps resources/app at 0700 (the packager's temporary folder); the performer
# must be able to read it once root owns it.
RUN cd /opt/wubl \
 && find locales -name '*.pak' ! -name 'en-US.pak' -delete \
 && chmod -R a+rX . \
 && chmod 4755 chrome-sandbox \
 && ln -s /opt/wubl/Wubl /usr/local/bin/wubl-studio \
 && missing=$(ldd Wubl resources/wubl-audio | grep 'not found' || true) \
 && { [ -z "$missing" ] || { echo "missing libraries: $missing"; exit 1; }; }

COPY rootfs/ /
COPY .stage/wubl-release /etc/wubl-release
RUN chmod 0440 /etc/sudoers.d/wubl \
 && systemctl enable systemd-networkd systemd-resolved iwd wubl-test-report \
 && systemctl mask apt-daily.timer apt-daily-upgrade.timer e2scrub_reap.service systemd-networkd-wait-online.service \
 && systemctl --global enable pipewire.socket pipewire-pulse.socket wireplumber.service \
 && update-initramfs -u -k all \
 && rm -rf /var/log/* /var/cache/debconf/*-old /tmp/* /usr/share/doc/* /.dockerenv
