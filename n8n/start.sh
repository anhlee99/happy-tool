#!/bin/sh
set -eu
umask 077
id=StudioRouteFlow1
list=$(N8N_LOG_LEVEL=info n8n list:workflow --onlyId)
if ! printf '%s\n' "$list" | grep -qx "$id"; then
  # n8n 3 initializes its first active data encryption key in the server.
  N8N_PORT=5680 N8N_LISTEN_ADDRESS=127.0.0.1 n8n start &
  pid=$!
  count=0
  until node -e "fetch('http://127.0.0.1:5680/healthz/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; do
    count=$((count+1))
    if [ "$count" -gt 60 ] || ! kill -0 "$pid"; then exit 1; fi
    sleep 1
  done
  kill -TERM "$pid"
  wait "$pid" || true
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/auth.json"; rmdir "$tmp"' EXIT
  node -e 'require("fs").writeFileSync(process.argv[1],JSON.stringify([{
    id:"StudioRouteAuth1", name:"Studio Header", type:"httpHeaderAuth",
    data:{name:"X-Studio-Token",value:process.env.ROUTE_TOKEN}
  }]))' "$tmp/auth.json"
  n8n import:credentials --input="$tmp/auth.json"
  rm -f "$tmp/auth.json"
  rmdir "$tmp"
  trap - EXIT
  n8n import:workflow --input=/studio/route.json
  n8n publish:workflow --id="$id"
else
  echo "Studio workflow already exists. Keeping current draft and publication."
fi
unset ROUTE_TOKEN
exec n8n start
