#!/bin/sh

# wubl loader: replaces live-boot's copy_live_to (9990-toram-todisk.sh) for `toram`. live-boot
# sources every /lib/live/boot/????-* script in order, so this later definition wins.
#
# It copies the wubl system image from the boot drive into memory with a progress bar, checks the
# copy against the checksum on the drive, then lets go of the drive so it can be removed. When the
# machine has too little memory, or the copy fails, it returns 1 and live-boot runs wubl from the
# drive instead; the screen says which happened.

WUBL_HEADROOM_K=1572864 # 1.5 GiB left over for the running system, wubl and its audio

copy_live_to ()
{
	copyfrom="${1}"
	copytodev="${2}"
	copyto="${copyfrom}_swap"
	media="${LIVE_MEDIA_PATH:-live}"

	. /usr/lib/wubl/wubl-release
	. /usr/lib/wubl/screen.sh
	w_init
	w_logo

	if [ "${copytodev}" != "ram" ]
	then
		w_status 1 "$W_ORANGE" "▲" "todisk is not supported: running from the drive"
		sleep 3
		return 1
	fi

	image="${copyfrom}/${media}/filesystem.squashfs"
	size_k=0
	total=0
	for f in "${copyfrom}/${media}"/*
	do
		wubl_wanted "${f}" || continue
		bytes=$(wubl_bytes "${f}")
		size_k=$(( size_k + (bytes + 1023) / 1024 ))
		total=$(( total + (bytes + 1048575) / 1048576 ))
	done
	mem_k=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
	need_k=$(( size_k + WUBL_HEADROOM_K ))

	if [ "${mem_k}" -lt "${need_k}" ]
	then
		w_status 1 "$W_ORANGE" "▲" "$(( mem_k / 1024 )) MB of memory is not enough to hold wubl (it needs $(( need_k / 1024 )) MB)"
		w_note 2 "running from the drive instead: keep it plugged in"
		sleep 5
		return 1
	fi

	w_status 1 "$W_BLUE" "►" "loading wubl into memory"
	mkdir -p "${copyto}"
	mount -t tmpfs -o "size=$(( size_k + 16384 ))k,mode=0755" tmpfs "${copyto}"
	mkdir -p "${copyto}/${media}"

	done_m=0
	start=$(w_now)
	for f in "${copyfrom}/${media}"/*
	do
		wubl_wanted "${f}" || continue
		dest="${copyto}/${media}/$(basename "${f}")"
		bytes=$(wubl_bytes "${f}")
		mb=$(( (bytes + 1048575) / 1048576 ))
		i=0
		# 8 MiB at a time, so the bar moves smoothly on a slow stick and stays cheap on a fast one.
		while [ "${i}" -lt "${mb}" ]
		do
			if ! dd if="${f}" of="${dest}" bs=1048576 skip="${i}" seek="${i}" count=8 conv=notrunc 2>/dev/null
			then
				wubl_copy_failed "the drive could not be read"
				return 1
			fi
			i=$(( i + 8 ))
			[ "${i}" -le "${mb}" ] || i=${mb}
			now=$(( done_m + i ))
			cs=$(( $(w_now) - start )); [ "${cs}" -gt 0 ] || cs=1
			rate=$(( now * 100 / cs ))
			eta=""
			[ "${rate}" -gt 0 ] && eta="  ·  about $(( (total - now) / rate + 1 )) s left"
			w_bar 3 "${now}" "${total}" "${now} of ${total} MB  ·  ${rate} MB/s${eta}"
		done
		done_m=$(( done_m + mb ))
	done
	secs=$(( ($(w_now) - start) / 100 ))

	# The drive's checksum file was written when the image was built: a stick that returns bad
	# data is caught here, before anything runs from the copy.
	if [ -f "${image}.sha256" ]
	then
		w_status 1 "$W_BLUE" "►" "checking the copy in memory"
		w_note 4 ""
		want=$(cut -d' ' -f1 < "${image}.sha256")
		got=$(sha256sum "${copyto}/${media}/filesystem.squashfs" | cut -d' ' -f1)
		if [ "${want}" != "${got}" ]
		then
			wubl_copy_failed "the copy in memory does not match the drive's checksum"
			return 1
		fi
	fi

	if [ -d "${copyfrom}/.disk" ]
	then
		cp -a "${copyfrom}/.disk" "${copyto}/"
	fi

	if ! umount "${copyfrom}"
	then
		w_status 1 "$W_ORANGE" "▲" "wubl is in memory, but the drive is busy: keep it plugged in"
		sleep 3
	else
		w_status 1 "$W_GREEN" "■" "wubl is in memory: you can remove the drive now"
		w_bar 3 1 1 "${total} MB in ${secs} s  ·  checked"
		w_note 6 "starting the studio..."
	fi
	mount -r -o move "${copyto}" "${copyfrom}"
	rmdir "${copyto}"
	echo "${total} ${secs}" > /run/wubl-toram
	return 0
}

# The system image and its checksum go into memory; the kernel and initramfs are already there.
wubl_wanted ()
{
	[ -f "$1" ] || return 1
	case "${1##*/}" in vmlinuz*|initrd*) return 1 ;; esac
}

# File size without reading the file (busybox wc would read all of it from the stick).
wubl_bytes ()
{
	ls -ln "$1" | awk '{print $5}'
}

wubl_copy_failed ()
{
	umount "${copyto}" 2>/dev/null
	rmdir "${copyto}" 2>/dev/null
	w_status 1 "$W_RED" "▲" "$1"
	w_note 2 "running from the drive instead: keep it plugged in"
	w_clear_row 3
	w_clear_row 4
	sleep 5
}
