# Tools that turn the exported wubl root filesystem into a hybrid BIOS + UEFI image (make-iso.sh).
FROM debian:trixie
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      squashfs-tools xorriso xz-utils mtools dosfstools grub-common grub-pc-bin grub-efi-amd64-bin \
      fonts-jetbrains-mono \
 && apt-get clean && rm -rf /var/lib/apt/lists/*
