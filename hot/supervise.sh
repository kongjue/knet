#!/bin/sh
# Keeps the trial build of the panel running from tmpfs. Nothing here writes to
# flash, so a reboot returns to the panel installed on the router.
#
#   $HOT/zteplus.next   a new build, picked up at the next start
#   $HOT/web            the console's files, served without a restart
#   $HOT/stop           present: end after the panel stops
#
# The router sends all DNS to the panel. When the panel dies, the cleanup script
# restores the direct path first; then the panel starts again. A build that dies
# three times within a minute of its start is replaced by the stock one.
set -u
BB=/lxc/lxclower/bin/busybox
HOT=/var/zteplus-hot
RUN=/var/run/zteplus
PKG=/Plugin/zteplus
APP=/Plugin/apps/zteplus
BIN=$RUN/bin/zteplus
LOG=$RUN/logs/supervise.log
export TMPDIR=$RUN/tmp ZTEPLUS_WEB_DIR=$HOT/web
cd /

say() {
  [ "$($BB wc -c <"$LOG" 2>/dev/null || echo 0)" -gt 131072 ] && : >"$LOG"
  echo "$($BB date '+%F %T') $*" >>"$LOG"
}
now() { $BB awk '{print int($1)}' /proc/uptime; }
trim() {
  [ "$($BB wc -c <"$1" 2>/dev/null || echo 0)" -gt 262144 ] || return 0
  $BB tail -c 131072 "$1" >"$1.t" && $BB mv "$1.t" "$1"
}
cleanup() { ZTEPLUS_RUN_DIR=$RUN /bin/sh $APP/zteplus-watchdog-cleanup.sh >/dev/null 2>&1; }

if [ -f $HOT/supervise.pid ] && kill -0 "$($BB cat $HOT/supervise.pid)" 2>/dev/null; then
  say "already running"
  exit 0
fi
echo $$ >$HOT/supervise.pid
$BB rm -f $HOT/stop
trap '' HUP

# Take over from a panel started another way.
old=${1:-}
if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
  say "stopping panel $old"
  kill -TERM "$old"
  i=0
  while kill -0 "$old" 2>/dev/null; do
    i=$((i + 1))
    [ $i -eq 25 ] && { say "panel $old did not stop, killing it"; kill -KILL "$old"; }
    $BB sleep 1
  done
fi

quick=0
while [ ! -e $HOT/stop ]; do
  if [ -s $HOT/zteplus.next ]; then
    want=$($BB sha256sum $HOT/zteplus.next | $BB cut -d' ' -f1)
    if [ "$want" = "$($BB cat $HOT/zteplus.next.sha256 2>/dev/null)" ]; then
      $BB cat $HOT/zteplus.next >"$BIN" && $BB chmod 755 "$BIN"
      if [ "$($BB sha256sum "$BIN" | $BB cut -d' ' -f1)" = "$want" ]; then
        say "installed build $want"
        quick=0
      else
        say "copy failed, back to stock"
        $BB cat $RUN/bin/zteplus.stock >"$BIN"
      fi
    else
      say "ignored a build with a wrong checksum"
    fi
    $BB rm -f $HOT/zteplus.next $HOT/zteplus.next.sha256
  fi
  $BB mkdir -p $RUN/tmp
  trim $RUN/logs/daemon.log
  t0=$(now)
  "$BIN" --config $PKG/config/config.json --runtime-dir $RUN --panel-dir $PKG/panel </dev/null >>$RUN/logs/daemon.log 2>&1 &
  pid=$!
  echo $pid >$HOT/zteplus.pid
  say "panel started, pid $pid"
  wait $pid
  rc=$?
  ran=$(($(now) - t0))
  cleanup
  say "panel ended, rc $rc after ${ran}s"
  [ -s $HOT/zteplus.next ] && continue
  if [ $ran -lt 60 ]; then quick=$((quick + 1)); else quick=0; fi
  if [ $quick -eq 3 ] && [ -s $RUN/bin/zteplus.stock ]; then
    say "three quick exits, back to stock"
    $BB cat $RUN/bin/zteplus.stock >"$BIN" && $BB chmod 755 "$BIN"
  fi
  [ $quick -gt 3 ] && $BB sleep 20
  $BB sleep 1
done
$BB rm -f $HOT/supervise.pid $HOT/zteplus.pid
say "supervisor ended"
