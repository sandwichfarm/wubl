# wubl screen: the boot loader's ASCII art, status lines and progress bar, drawn on the Linux console.
# POSIX sh. It runs in the initramfs (busybox ash) and in the performer's session (bash), so it uses
# nothing beyond printf, arithmetic and stty. Glyphs stay inside the console's built-in font
# (code page 437 and its Unicode map), so they never turn into boxes, before or after a font loads.

W_TTY=${W_TTY:-/dev/console}
W_COLS=80
W_ROWS=25
W_TOP=3

# Colours: the console palette is set to the wubl design tokens (DESIGN.md), then used by index.
#  0 ground #0A0A0C  1 red #FF4D5E  2 green #1FD18A  3 orange #FF6B1A  4 blue #3D7BFF
#  5 violet #B48CFF  6 line #2A2A32  7 text #EDEDF0  8 muted #9A9AA6  15 white #F4F4F4
w_palette() {
	printf '\033]P00a0a0c\033]P1ff4d5e\033]P21fd18a\033]P3ff6b1a\033]P43d7bff\033]P5b48cff\033]P62a2a32\033]P7ededf0'
	printf '\033]P89a9aa6\033]P9ff4d5e\033]PA1fd18a\033]PBff6b1a\033]PC3d7bff\033]PDb48cff\033]PE2a2a32\033]PFf4f4f4'
}
W_RESET='\033[0m'; W_TEXT='\033[0;37m'; W_MUTED='\033[1;30m'; W_BLUE='\033[0;34m'; W_GREEN='\033[0;32m'
W_ORANGE='\033[0;33m'; W_WHITE='\033[1;37m'; W_RED='\033[0;31m'; W_LINE='\033[0;36m'

w_size() {
	set -- $(stty size < "$W_TTY" 2>/dev/null)
	if [ "${1:-0}" -gt 0 ] 2>/dev/null && [ "${2:-0}" -gt 0 ]; then W_ROWS=$1; W_COLS=$2; fi
	# The logo and four lines of status, centred a little above the middle.
	W_TOP=$(( (W_ROWS - 16) / 2 )); [ "$W_TOP" -ge 1 ] || W_TOP=1
}

# Clear to the ground colour, hide the cursor, and stop the kernel from blanking the screen.
w_init() {
	{ w_palette; printf '\033[0m\033[2J\033[H\033[?25l\033[9;0]'; } > "$W_TTY"
	w_size
}

# w_at ROW COL TEXT: TEXT is a printf format, so colour escapes in it are honoured.
w_at() { printf "\033[%d;%dH$3" "$1" "$2" > "$W_TTY"; }
# w_center ROW VISIBLE_WIDTH TEXT: clears the row, then centres TEXT (of the given printed width).
w_center() {
	_c=$(( (W_COLS - $2) / 2 + 1 )); [ "$_c" -ge 1 ] || _c=1
	printf "\033[%d;1H\033[2K\033[%d;%dH$3$W_RESET" "$1" "$1" "$_c" > "$W_TTY"
}
w_rep() { _r=''; _n=$2; while [ "$_n" -gt 0 ]; do _r="$_r$1"; _n=$((_n - 1)); done; printf '%s' "$_r"; }

# The mark (four encoder squares: Q W E R) beside the wordmark. 51 columns, 7 rows.
w_logo() {
	_t=$W_TOP; _c=$(( (W_COLS - 51) / 2 + 1 ))
	_b="${W_BLUE}██████ ${W_GREEN}██████"; _w="${W_WHITE}██████ ${W_ORANGE}██████"
	w_at $_t       $_c "$_b${W_TEXT}                          ██        ██"
	w_at $((_t+1)) $_c "$_b${W_TEXT}   ██  ▄  ██  ██    ██   ██▄▄▄▄    ██"
	w_at $((_t+2)) $_c "$_b${W_TEXT}   ██ ███ ██  ██    ██   ██▀▀▀██   ██"
	w_at $((_t+3)) $_c "${W_TEXT}                ▀██▀ ▀██▀  ▀██▄▄██▀   ██▄▄▄█▀   ▀█▄▄"
	w_at $((_t+4)) $_c "$_w"
	w_at $((_t+5)) $_c "$_w${W_MUTED}   live  ·  v${WUBL_VERSION:-dev}"
	w_at $((_t+6)) $_c "$_w$W_RESET"
}

# Rows below the logo.
w_row() { printf '%d' $(( W_TOP + 8 + $1 )); }

# w_status N COLOUR GLYPH TEXT: one status line, N rows under the logo.
w_status() {
	# The glyph is one column wide but several bytes long, so the width is counted without it.
	w_center "$(w_row "$1")" $(( ${#4} + 2 )) "$2$3 ${W_TEXT}$4"
}
# w_note N TEXT: a muted line.
w_note() { w_center "$(w_row "$1")" "${#2}" "${W_MUTED}$2"; }
w_clear_row() { printf '\033[%d;1H\033[2K' "$(w_row "$1")" > "$W_TTY"; }

# w_bar N DONE TOTAL [DETAIL]: a progress bar with a percentage and a detail string.
w_bar() {
	_bw=$(( W_COLS - 24 )); [ "$_bw" -le 50 ] || _bw=50; [ "$_bw" -ge 10 ] || _bw=10
	_p=0; [ "$3" -gt 0 ] && _p=$(( $2 * 100 / $3 )); [ "$_p" -le 100 ] || _p=100
	_f=$(( _bw * _p / 100 ))
	# Doubled: the percent sign goes through printf twice (here, then as part of w_center's format).
	_pc=$(printf '%3d%%%%' "$_p")
	w_center "$(w_row "$1")" $(( _bw + 6 )) "${W_GREEN}$(w_rep █ $_f)${W_LINE}$(w_rep ░ $(( _bw - _f )))  ${W_TEXT}$_pc"
	[ -z "$4" ] || w_note $(( $1 + 1 )) "$4"
}

# Hundredths of a second since boot, for speeds and times.
w_now() { read -r _u _ < /proc/uptime; _s=${_u%.*}; _h=${_u#*.}; printf '%d' $(( _s * 100 + ${_h#0} )); }
