#!/bin/bash
# Writes dist-sr1010/zteplus to the router's flash and starts it the way a boot
# does, without a reboot. The package it replaces stays as .prev until the panel
# confirms the new one (about 40 s); init.sh goes back to it when the start fails.
# ROUTER, ROUTER_KEY and SSH_OPTS come from the environment, as for push.sh.
set -e
cd "$(dirname "$0")/../dist-sr1010"
r() { ssh -o BatchMode=yes -o ConnectTimeout=8 ${SSH_OPTS:-} -i "$ROUTER_KEY" "$ROUTER" "$@"; }
sum() { sha256sum "$1" | cut -c1-64; }
# init.sh and the daemon accept CRC32 only.
xz -T0 -9e --check=crc32 -kc zteplus >zteplus.xz
echo "$(sum zteplus.xz)  zteplus.xz" >zteplus.xz.sha256
r 'cat >/var/zteplus-new.xz' <zteplus.xz
r "NEW=$(sum zteplus.xz) ELF=$(sum zteplus) sh -s" <<'R'
set -eu
BB=/lxc/lxclower/bin/busybox; D=/Plugin/zteplus/bin; N=/var/zteplus-new.xz
sum() { $BB sha256sum "$1" | $BB cut -d' ' -f1; }
trap '$BB rm -f $N $D/new.tmp $D/state.tmp $D/sha.tmp' EXIT
[ "$(sum $N)" = "$NEW" ] && [ "$($BB xzcat $N | $BB sha256sum | $BB cut -d' ' -f1)" = "$ELF" ] || { echo "upload damaged"; exit 1; }
OLD=$(sum $D/zteplus.xz)
[ "$OLD" = "$($BB cut -d' ' -f1 $D/zteplus.xz.sha256)" ] || { echo "installed package is damaged, not touching it"; exit 1; }
[ "$OLD" != "$NEW" ] || { echo "already installed"; exit 1; }
free=$($BB df -k $D | $BB awk 'END {print $(NF-2)}')
[ "$free" -gt 12000 ] || { echo "only $free KiB free on flash"; exit 1; }
ver=$($BB sed -n 's/.*"target_version": *"\([^"]*\)".*/\1/p' $D/update-state.json)
$BB cp $N $D/new.tmp
$BB cp $D/zteplus.xz $D/zteplus.xz.prev
echo "$OLD  zteplus.xz.prev" >$D/zteplus.xz.prev.sha256
/bin/sync
[ "$(sum $D/new.tmp)" = "$NEW" ] && [ "$(sum $D/zteplus.xz.prev)" = "$OLD" ] || { echo "flash write failed"; exit 1; }
umask 077
cat >$D/state.tmp <<J
{
  "pending": true,
  "previous_sha256": "$OLD",
  "previous_version": "$ver",
  "target_sha256": "$NEW",
  "target_version": "2.3.7-homelab",
  "applied_at": "$($BB date -u +%Y-%m-%dT%H:%M:%SZ)",
  "boot_attempts": 0,
  "confirmed_at": "",
  "last_rollback_reason": "",
  "target_elf_sha256": "$ELF"
}
J
echo "$NEW  zteplus.xz" >$D/sha.tmp; $BB chmod 644 $D/sha.tmp
# Pending first: from here on an interrupted write ends in a rollback.
$BB mv $D/state.tmp $D/update-state.json
$BB mv $D/new.tmp $D/zteplus.xz
$BB mv $D/sha.tmp $D/zteplus.xz.sha256
/bin/sync
echo "written to flash"
H=/var/zteplus-hot
[ -f $H/supervise.pid ] && touch $H/stop
P=$($BB pidof zteplus | $BB cut -d' ' -f1)
if [ -n "$P" ]; then
  boss=$($BB awk '/^PPid/ {print $2}' /proc/$P/status)
  kill -TERM $P
  i=0
  # init.sh and supervise.sh end on their own after cleaning up.
  while kill -0 $P 2>/dev/null || { [ "$boss" -gt 1 ] && kill -0 $boss 2>/dev/null; }; do
    i=$((i + 1)); [ $i -lt 40 ] || { echo "old panel does not stop"; exit 1; }
    $BB sleep 1
  done
fi
unset NEW ELF
$BB setsid /bin/sh /Plugin/apps/zteplus/start.sh </dev/null >/dev/null 2>&1 &
echo "started from flash"
R
