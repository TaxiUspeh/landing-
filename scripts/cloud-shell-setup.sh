#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if ! command -v nvm >/dev/null 2>&1; then
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # Load nvm in this shell; Cloud Shell may start a non-interactive shell.
    # shellcheck disable=SC1090
    source "$NVM_DIR/nvm.sh"
  else
    echo "ОШИБКА: nvm не найден. В Cloud Shell должна быть установлена nvm." >&2
    exit 1
  fi
fi

NODE_VERSION="$(tr -d '[:space:]' < .nvmrc)"
if [[ -z "$NODE_VERSION" ]]; then
  echo "ОШИБКА: .nvmrc пустой." >&2
  exit 1
fi

NODE_BINARY="$NVM_DIR/versions/node/v$NODE_VERSION/bin/node"
if [[ ! -x "$NODE_BINARY" ]]; then
  echo "Node.js v$NODE_VERSION отсутствует — устанавливаю..."
  nvm install "$NODE_VERSION"
fi
nvm use "$NODE_VERSION"

ACTUAL_NODE="$(node --version)"
EXPECTED_NODE="v$NODE_VERSION"
if [[ "$ACTUAL_NODE" != "$EXPECTED_NODE" ]]; then
  echo "ОШИБКА: ожидался Node.js $EXPECTED_NODE, получен $ACTUAL_NODE." >&2
  exit 1
fi

EXPECTED_FIREBASE_CLI="15.37.0"
CURRENT_FIREBASE_CLI=""
if command -v firebase >/dev/null 2>&1; then
  CURRENT_FIREBASE_CLI="$(firebase --version 2>/dev/null | head -n 1 | tr -d '[:space:]')"
fi
if [[ "$CURRENT_FIREBASE_CLI" != "$EXPECTED_FIREBASE_CLI" ]]; then
  echo "Firebase CLI версии $EXPECTED_FIREBASE_CLI отсутствует или отличается — устанавливаю..."
  npm install --global "firebase-tools@$EXPECTED_FIREBASE_CLI"
fi

ACTUAL_NPM="$(npm --version)"
ACTUAL_FIREBASE="$(firebase --version | head -n 1 | tr -d '[:space:]')"

echo
echo "Среда Taxi «Успех» готова:"
echo "  Node.js:    $ACTUAL_NODE"
echo "  npm:        $ACTUAL_NPM"
echo "  Firebase:   $ACTUAL_FIREBASE"
echo "  Проект:     $ROOT_DIR"
echo
echo "Проверка версий завершена. Скрипт можно безопасно запускать повторно."
