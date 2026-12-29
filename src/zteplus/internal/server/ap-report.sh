#!/bin/sh
# Runs on a sub-router, from RAM. Reads the Wi-Fi client list and posts it to
# the main router. Changes nothing, listens on nothing.
# Usage: ap-report.sh <main router ip>; $DIR/header holds "Authorization: Bearer <token>".
# "station dump" of this driver leaves out most clients, "station get" knows them
# all, so the names come from the bridge. No single quotes in the code: approbe.go
# sends each line in a pair of them.
DIR=/var/ap-report
echo $$ > $DIR/pid
while :; do
	macs=$(brctl showmacs br0)
	{
		echo @iw
		iw dev
		for i in /sys/class/net/wlan*; do
			w=${i##*/}
			echo "@$w"
			[ -e $i/brport/port_no ] || continue
			p=$(($(cat $i/brport/port_no)))
			echo "$macs" | while read -r port mac vlan own age; do
				[ "$port $own" = "$p no" ] && iw dev $w station get $mac
			done
		done
	} 2>/dev/null | curl -s -m 4 -o /dev/null -H "@$DIR/header" -H "Content-Type: text/plain" \
		--data-binary @- "http://$1:9099/api/v1/ap-report"
	sleep 5
done
