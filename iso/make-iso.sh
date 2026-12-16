#!/bin/bash
# Runs inside the builder container (Dockerfile.builder). Reads the exported root filesystem as a tar
# stream on stdin and writes the hybrid image to /out. build.sh drives it.
set -euo pipefail
: "${WUBL_VERSION:?}"
level=${WUBL_SQUASH_LEVEL:-19}
work=/work
rootfs=$work/rootfs
image=$work/image
mkdir -p "$rootfs" "$image/live" "$image/.disk" "$image/boot/grub"

echo "▸ unpacking the root filesystem"
tar -x -p --numeric-owner -C "$rootfs" -f -

# Files the container runtime owned while the image was built.
rm -f "$rootfs/.dockerenv"
ln -sfn /run/systemd/resolve/stub-resolv.conf "$rootfs/etc/resolv.conf"
echo wubl > "$rootfs/etc/hostname"
printf '127.0.0.1\tlocalhost\n127.0.1.1\twubl\n::1\t\tlocalhost ip6-localhost ip6-loopback\n' > "$rootfs/etc/hosts"
: > "$rootfs/etc/machine-id"

echo "▸ kernel and initramfs"
kernel=$(ls "$rootfs"/boot/vmlinuz-* | sort -V | tail -n1)
initrd=$(ls "$rootfs"/boot/initrd.img-* | sort -V | tail -n1)
cp "$kernel" "$image/live/vmlinuz"
cp "$initrd" "$image/live/initrd.img"
# They boot from the image, not from the root filesystem.
rm -f "$rootfs"/boot/vmlinuz-* "$rootfs"/boot/initrd.img-* "$rootfs"/vmlinuz* "$rootfs"/initrd.img*

echo "▸ squashing the root filesystem (zstd $level)"
mksquashfs "$rootfs" "$image/live/filesystem.squashfs" -comp zstd -Xcompression-level "$level" -b 1M \
	-noappend -no-progress -quiet -wildcards -e 'proc/*' 'sys/*' 'dev/*' 'run/*' 'tmp/*'
(cd "$image/live" && sha256sum filesystem.squashfs > filesystem.squashfs.sha256)
du -sk "$rootfs" | awk '{print $1}' > "$image/live/filesystem.size"

echo "wubl live $WUBL_VERSION amd64 $(date -u +%Y%m%d)" > "$image/.disk/info"

echo "▸ boot menu"
cp -r /src/boot/grub/. "$image/boot/grub/"
mono=$(find /usr/share/fonts -name 'JetBrainsMono-Regular.ttf' | head -n1)
bold=$(find /usr/share/fonts -name 'JetBrainsMono-Bold.ttf' | head -n1)
for size in 14 18 24; do
	grub-mkfont -s "$size" -o "$image/boot/grub/themes/wubl/mono-$size.pf2" "$mono" 2>/dev/null
done
grub-mkfont -s 24 -o "$image/boot/grub/themes/wubl/mono-bold-24.pf2" "$bold" 2>/dev/null
sed -i "s/@VERSION@/$WUBL_VERSION/g" "$image/boot/grub/grub.cfg" "$image/boot/grub/themes/wubl/theme.txt"

echo "▸ writing the image"
name="wubl-live-$WUBL_VERSION-amd64.iso"
grub-mkrescue --compress=xz -o "/out/$name" "$image" -- -volid "WUBL" -joliet on 2>&1 | grep -v '^xorriso : UPDATE' || true
test -s "/out/$name"
(cd /out && sha256sum "$name" > "$name.sha256")
ls -l "/out/$name" "$image/live"
