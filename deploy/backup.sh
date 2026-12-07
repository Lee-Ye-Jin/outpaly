#!/usr/bin/env sh
# DB 와 올린 파일을 날짜별로 백업한다. 매일 cron 으로 돌리고, 백업 폴더는 다른 곳(다른 디스크·클라우드)으로도 복사해 두자.
#   0 4 * * * /opt/outpaly/deploy/backup.sh /opt/outpaly-backups
set -eu
DEST="${1:-./backups}"
STAMP="$(date +%Y%m%d-%H%M)"
COMPOSE="docker compose -f $(dirname "$0")/docker-compose.prod.yml"
mkdir -p "$DEST"
$COMPOSE exec -T db pg_dump -U outpaly -d outpaly -Fc > "$DEST/db-$STAMP.dump"
$COMPOSE run --rm --no-deps -v "$(cd "$DEST" && pwd)":/backup --entrypoint sh api -c "tar czf /backup/storage-$STAMP.tgz -C /data storage"
# 14일 넘은 백업은 지운다
find "$DEST" -name 'db-*.dump' -mtime +14 -delete
find "$DEST" -name 'storage-*.tgz' -mtime +14 -delete
echo "백업 완료: $DEST ($STAMP)"
