# The first console belongs to wubl: the automatic login there starts the session.
if [ "$(id -un)" = wubl ] && [ "$(tty)" = /dev/tty1 ] && [ -z "${WUBL_SESSION:-}" ]; then
	export WUBL_SESSION=1
	exec /usr/lib/wubl/session
fi
