from d3x0r/node-alpine-run as platform
copy . .


CMD ["node", "--import=sack.vfs/import", "server/server.mjs"]
