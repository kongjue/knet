#!/bin/sh
# Pushes the trial build to the router's memory.  usage: push.sh web | daemon | all
# ROUTER, ROUTER_KEY and SSH_OPTS come from the environment.
set -e
cd "$(dirname "$0")/.."
HOT=/var/zteplus-hot
BB=/lxc/lxclower/bin/busybox
r() { ssh -o BatchMode=yes -o ConnectTimeout=8 ${SSH_OPTS:-} -i "$ROUTER_KEY" "$ROUTER" "$@"; }
r "mkdir -p $HOT/web"
r "cat > $HOT/supervise.new && $BB mv $HOT/supervise.new $HOT/supervise.sh" < hot/supervise.sh
if [ "$1" != daemon ]; then
  tar -C src/zteplus/web/rescue -czf - . | r "$BB rm -rf $HOT/web.new && mkdir $HOT/web.new && $BB tar -C $HOT/web.new -xzf - && test -s $HOT/web.new/index.html && $BB rm -rf $HOT/web.old && $BB mv $HOT/web $HOT/web.old && $BB mv $HOT/web.new $HOT/web"
  echo "console pushed"
fi
if [ "$1" != web ]; then
  sum=$(sha256sum dist-sr1010/zteplus | cut -d' ' -f1)
  r "cat > $HOT/zteplus.up" < dist-sr1010/zteplus
  r "got=\$($BB sha256sum $HOT/zteplus.up | $BB cut -d' ' -f1); [ \"\$got\" = $sum ] || { echo upload damaged; rm $HOT/zteplus.up; exit 1; }
     echo $sum > $HOT/zteplus.next.sha256; $BB mv $HOT/zteplus.up $HOT/zteplus.next
     if [ -f $HOT/supervise.pid ] && kill -0 \$(cat $HOT/supervise.pid) 2>/dev/null; then
       kill -TERM \$(cat $HOT/zteplus.pid)
     else
       $BB setsid /bin/sh $HOT/supervise.sh \$($BB pidof zteplus | $BB cut -d' ' -f1) </dev/null >/dev/null 2>&1 &
     fi"
  echo "daemon pushed"
fi
