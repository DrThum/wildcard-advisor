#!/usr/bin/env bash
#
# Re-extracts the Ascension client DBCs the catalog build reads.
#
# Offline, dev-time only — see CLAUDE.md. `client/` is gitignored and ~1.1 GB;
# the committed catalog is what the site ships, so this only runs when the
# client has been patched for a new season and the catalog needs rebuilding.
#
# Only three of the game's archives carry DBFilesClient tables, and each holds
# nothing but DBCs (patch-T is a lone Spell.dbc), so extracting each whole is
# both clean and everything build-catalog.ts joins against. The Data/Content
# JSON the build also reads sits unpacked on disk already and needs no step
# here. Precedence between archives is a non-issue: no table appears in two of
# them (docs/dbc-findings.md). Fail loudly rather than ship a thin catalog.
#
#   tools/extract-dbc.sh [game-data-dir]
#
# game-data-dir defaults to the live client under /mnt; pass another to point
# at a different install.

set -euo pipefail

GAME_DATA="${1:-/mnt/c/Games/ascension-live/Data}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLIENT_DIR="$REPO_ROOT/client"

# patch-T's one file is the authoritative Spell.dbc; the others carry the
# skill-card, tag, shapeshift and item-subclass tables the join needs.
ARCHIVES=(patch-M patch-S patch-T)

if ! command -v smpq >/dev/null 2>&1; then
  echo "error: smpq not found. Install it with: apt install smpq" >&2
  echo "(Do not hand-roll an MPQ reader — see docs/dbc-findings.md.)" >&2
  exit 1
fi

for name in "${ARCHIVES[@]}"; do
  archive="$GAME_DATA/$name.MPQ"
  if [[ ! -f "$archive" ]]; then
    echo "error: archive not found: $archive" >&2
    echo "Point this at your client's Data dir: tools/extract-dbc.sh <dir>" >&2
    exit 1
  fi

  dest="$CLIENT_DIR/$name"
  echo "extracting $name.MPQ -> client/$name/ ..."
  rm -rf "$dest"
  mkdir -p "$dest"
  # smpq writes each entry at its archive-internal path relative to cwd, so it
  # lands under DBFilesClient/. No file argument extracts every entry, which is
  # every DBC in these archives and nothing else.
  ( cd "$dest" && smpq -x -f "$archive" )

  count=$(find "$dest/DBFilesClient" -maxdepth 1 -name '*.dbc' 2>/dev/null | wc -l)
  if [[ "$count" -eq 0 ]]; then
    echo "error: no .dbc files extracted from $name.MPQ; layout unexpected" >&2
    exit 1
  fi
  echo "  $count DBC files"
done

echo "done. Client Spell.dbc:"
ls -l --time-style=long-iso "$CLIENT_DIR/patch-T/DBFilesClient/Spell.dbc" | awk '{print "  " $6, $7, $8}'
