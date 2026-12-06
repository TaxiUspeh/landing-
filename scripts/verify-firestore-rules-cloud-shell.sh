#!/usr/bin/env bash
set -Eeuo pipefail

# Safe Cloud Shell verification of the diagnostic Firestore Rules fix.
# This script changes only firestore.rules and one uniquely named diagnostic test.
# It never deploys, commits, pushes, checks out branches, or edits other project files.

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ERROR: run this from inside the TaxiUspeh/landing- repository."
  exit 1
}
RULES="$ROOT/firestore.rules"
TESTS="$ROOT/tests/firestore"
CREATE_TEST="$TESTS/order-create-service-types-v1.22-diagnostic.test.mjs"
CLI="$TESTS/node_modules/.bin/firebase"
JAR="$HOME/.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar"
PIN="c66987e884e3a88f48ff52e325dfae851f0717ae"
RAW="https://raw.githubusercontent.com/TaxiUspeh/landing-/$PIN"
EXPECTED_RULES_BLOB="3d70b82b80a7a360b1326c5e5b5304e98ae91b9f"
EXPECTED_TEST_BLOB="799e4249128bb81251680550b479abf36eb7c8e7"

for f in "$RULES" "$ROOT/firebase.test.json" "$CLI" \
  "$TESTS/admin-cancellation-main-v1.22-diagnostic.test.mjs" \
  "$TESTS/driver-accept-main-v1.22-diagnostic.test.mjs" \
  "$TESTS/completion-main-v1.22-diagnostic.test.mjs" \
  "$TESTS/vehicle-categories-main-v1.22-diagnostic.test.mjs" \
  "$TESTS/auction-main-v1.22-diagnostic.test.mjs"; do
  if [[ ! -f "$f" ]]; then
    echo "ERROR: required file is missing: $f"
    echo "No project files were changed. Install test dependencies / sync diagnostic tests first."
    exit 1
  fi
done

TMP="$(mktemp -d)"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$HOME/taxi-uspeh-firestore-backups/$STAMP"
mkdir -p "$BACKUP_DIR"
cp -p "$RULES" "$BACKUP_DIR/firestore.rules.before"
TEST_EXISTED=0
if [[ -e "$CREATE_TEST" ]]; then
  TEST_EXISTED=1
  cp -p "$CREATE_TEST" "$BACKUP_DIR/order-create-service-types.before"
fi
SUCCESS=0

rollback() {
  rc=$?
  if [[ "$SUCCESS" -ne 1 ]]; then
    echo
    echo "Verification did not complete successfully; restoring original local files..."
    cp -p "$BACKUP_DIR/firestore.rules.before" "$RULES"
    if [[ "$TEST_EXISTED" -eq 1 ]]; then
      cp -p "$BACKUP_DIR/order-create-service-types.before" "$CREATE_TEST"
    else
      rm -f "$CREATE_TEST"
    fi
    echo "Original firestore.rules restored."
  fi
  rm -rf "$TMP"
  echo "Backup directory: $BACKUP_DIR"
  exit "$rc"
}
trap rollback EXIT

echo "1/6 Downloading pinned rules and strict six-service test..."
curl -fsSL "$RAW/firestore.rules" -o "$TMP/firestore.rules"
curl -fsSL "$RAW/tests/firestore/order-create-service-types-v1.22-diagnostic.test.mjs" -o "$TMP/order-create-service-types.test.mjs"

RULES_BLOB="$(git -C "$ROOT" hash-object "$TMP/firestore.rules")"
TEST_BLOB="$(git -C "$ROOT" hash-object "$TMP/order-create-service-types.test.mjs")"
if [[ "$RULES_BLOB" != "$EXPECTED_RULES_BLOB" ]]; then
  echo "ERROR: downloaded rules checksum mismatch: $RULES_BLOB"
  exit 1
fi
if [[ "$TEST_BLOB" != "$EXPECTED_TEST_BLOB" ]]; then
  echo "ERROR: downloaded test checksum mismatch: $TEST_BLOB"
  exit 1
fi

echo "2/6 Checking Firestore Emulator v1.22.0..."
mkdir -p "$(dirname "$JAR")"
if [[ ! -s "$JAR" ]]; then
  curl -fL --retry 3 --retry-delay 2 \
    'https://storage.googleapis.com/firebase-preview-drop/emulator/cloud-firestore-emulator-v1.22.0.jar' \
    -o "$TMP/cloud-firestore-emulator-v1.22.0.jar"
  test -s "$TMP/cloud-firestore-emulator-v1.22.0.jar"
  mv "$TMP/cloud-firestore-emulator-v1.22.0.jar" "$JAR"
fi
java -version
ls -lh "$JAR"

echo "3/6 Installing only the verified rules and the new diagnostic test..."
cp "$TMP/firestore.rules" "$ROOT/.firestore.rules.install.$$"
mv "$ROOT/.firestore.rules.install.$$" "$RULES"
cp "$TMP/order-create-service-types.test.mjs" "$TESTS/.order-create-service-types.install.$$"
mv "$TESTS/.order-create-service-types.install.$$" "$CREATE_TEST"

if [[ "$(git -C "$ROOT" hash-object "$RULES")" != "$EXPECTED_RULES_BLOB" ]]; then
  echo "ERROR: installed firestore.rules checksum mismatch."
  exit 1
fi
if [[ "$(git -C "$ROOT" hash-object "$CREATE_TEST")" != "$EXPECTED_TEST_BLOB" ]]; then
  echo "ERROR: installed diagnostic test checksum mismatch."
  exit 1
fi

echo "4/6 Preparing an isolated emulator config on port 8089..."
CONFIG="$TMP/firebase-v1.22-cloudshell.json"
sed -e 's/"port":8088/"port":8089/' \
  -e "s#\"rules\":\"firestore.rules\"#\"rules\":\"$RULES\"#" \
  "$ROOT/firebase.test.json" > "$CONFIG"
grep -F "\"rules\":\"$RULES\"" "$CONFIG" >/dev/null || {
  echo "ERROR: emulator config does not point to the verified root firestore.rules."
  exit 1
}
grep -F '"port":8089' "$CONFIG" >/dev/null || {
  echo "ERROR: emulator config is not using port 8089."
  exit 1
}

echo "5/6 Running tests against the root firestore.rules..."
LOG="$BACKUP_DIR/cloud-shell-emulator.log"
set +e
(
  cd "$ROOT"
  FIRESTORE_EMULATOR_BINARY_PATH="$JAR" "$CLI" emulators:exec \
    --config "$CONFIG" \
    --only firestore \
    --project demo-taxi-rules-check \
    "cd '$TESTS' && node order-create-service-types-v1.22-diagnostic.test.mjs && node admin-cancellation-main-v1.22-diagnostic.test.mjs && node driver-accept-main-v1.22-diagnostic.test.mjs && node completion-main-v1.22-diagnostic.test.mjs && node vehicle-categories-main-v1.22-diagnostic.test.mjs && node auction-main-v1.22-diagnostic.test.mjs"
) 2>&1 | tee "$LOG"
TEST_EXIT=${PIPESTATUS[0]}
set -e

if grep -Eqi 'maximum of 1000 expressions to evaluate has been reached|Unable to evaluate the expression as the maximum of 1000' "$LOG"; then
  echo "ERROR: the Firestore 1000-expression limit was detected."
  exit 1
fi
if [[ "$TEST_EXIT" -ne 0 ]]; then
  echo "ERROR: emulator test command failed with exit code $TEST_EXIT."
  exit "$TEST_EXIT"
fi
if ! grep -Fq 'ALL 9 ORDER-CREATE SERVICE-TYPE CHECKS PASSED' "$LOG"; then
  echo "ERROR: the strict six-service CREATE test did not print its success marker."
  exit 1
fi

echo "6/6 SUCCESS: verified root firestore.rules passed the six-service CREATE and root UPDATE tests."
SUCCESS=1
echo "Backup retained at: $BACKUP_DIR"
echo "No Git commit, push, Firebase deployment, Hosting change, or LIVE change was performed."
