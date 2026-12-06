#!/usr/bin/env bash
set -Eeuo pipefail

BRANCH="diagnostics/firestore-expression-limit"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ОШИБКА: запусти скрипт внутри клона TaxiUspeh/landing- в Cloud Shell."
  exit 1
}
SOURCE="$ROOT/tests/firestore"
TMP="$(mktemp -d)"
WORKTREE="$TMP/worktree"

cleanup() {
  git -C "$ROOT" worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

if [[ ! -d "$SOURCE" ]]; then
  echo "ОШИБКА: не найдена папка tests/firestore."
  exit 1
fi

echo "1/5 Получаю свежую диагностическую ветку с GitHub..."
git -C "$ROOT" fetch origin "$BRANCH"
git -C "$ROOT" worktree add --detach "$WORKTREE" "refs/remotes/origin/$BRANCH" >/dev/null
git -C "$WORKTREE" switch -c "sync-firestore-probes-$(date +%s)" >/dev/null

echo "2/5 Копирую только диагностические файлы Firestore v1.22..."
count=0
while IFS= read -r -d '' file; do
  rel="${file#"$SOURCE"/}"
  mkdir -p "$WORKTREE/tests/firestore"
  cp "$file" "$WORKTREE/tests/firestore/$rel"
  git -C "$WORKTREE" add -- "tests/firestore/$rel"
  printf '  + %s\n' "$rel"
  count=$((count + 1))
done < <(find "$SOURCE" -maxdepth 1 -type f \( -name 'firestore.*v1.22*probe.rules' -o -name '*v1.22*probe.test.mjs' -o -name '*v1.22*diagnostic.test.mjs' -o -name 'client-cancel-isolated-v1.22-diagnostic.test.mjs' \) -print0)

if [[ "$count" -eq 0 ]]; then
  echo "ОШИБКА: не найдено ни одного подходящего диагностического файла. Ничего не отправлено."
  exit 1
fi

echo "3/5 Добавляю актуальные правила из рабочей копии..."
if [[ ! -s "$ROOT/firestore.rules" ]]; then
  echo "ОШИБКА: корневой firestore.rules не найден или пуст."
  exit 1
fi
cp "$ROOT/firestore.rules" "$WORKTREE/firestore.rules"
git -C "$WORKTREE" add -- firestore.rules
printf '  + firestore.rules (текущая рабочая копия)\\n'

echo "4/5 Проверяю состав диагностического коммита..."
git -C "$WORKTREE" diff --cached --stat
if git -C "$WORKTREE" diff --cached --name-only | grep -Ev '^(tests/firestore/|firestore\\.rules$)' >/dev/null; then
  echo "ОШИБКА: обнаружен файл вне tests/firestore. Отправка отменена."
  exit 1
fi

echo "5/5 Создаю диагностический коммит..."
git -C "$WORKTREE" -c user.name="Firestore Diagnostics" -c user.email="firestore-diagnostics@users.noreply.github.com" commit -m "Sync current Firestore rules and v1.22 probes"

echo "6/6 Отправляю файлы только в ветку $BRANCH..."
git -C "$WORKTREE" push origin "HEAD:refs/heads/$BRANCH"

echo
echo "ГОТОВО: диагностические файлы отправлены в отдельную ветку."
echo "Основная ветка, незакоммиченные файлы и LIVE не изменялись."
