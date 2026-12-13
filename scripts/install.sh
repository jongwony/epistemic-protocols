#!/bin/bash
# Install every plugin in the epistemic-protocols marketplace for Claude Code:
# the core protocols, route and premise. SKIP_PLUGINS below is
# where a plugin would be left out of the default install.
# Idempotent: a re-run adds new plugins and brings installed ones to the
# marketplace's current version.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/jongwony/epistemic-protocols/main/scripts/install.sh | bash

set -eo pipefail

REPO="jongwony/epistemic-protocols"
MARKETPLACE="epistemic-protocols"
MANIFEST_URL="https://raw.githubusercontent.com/$REPO/main/.claude-plugin/marketplace.json"

# Plugins the default installer leaves out. The plugin list itself is derived
# from the manifest; this is the one hand-maintained exclusion, guarded by
# scripts/package.test.js against naming a plugin the manifest no longer has.
# Nothing is left out:
#   route   — its session-start purpose and protocol table let the agent
#             reach a protocol without the user naming one.
#   premise — its session-start index lets the agent reach a collaboration
#             premise at the moment it binds.
# Leave either out after install with: claude plugin disable <name>@epistemic-protocols
SKIP_PLUGINS=""

command -v claude >/dev/null 2>&1 || { echo "Error: claude CLI not found. Install Claude Code first." >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "Error: python3 not found." >&2; exit 1; }

echo "Adding marketplace..."
claude plugin marketplace add "https://github.com/$REPO" < /dev/null 2>/dev/null || true
# `add` leaves an existing clone at the commit it first fetched; `update`
# brings it to the source's current head.
claude plugin marketplace update "$MARKETPLACE" < /dev/null || true

echo "Fetching plugin list..."
manifest=$(curl -fsSL "$MANIFEST_URL")
plugins=$(printf '%s' "$manifest" \
  | python3 -c "import json,sys; [print(p['name']) for p in json.load(sys.stdin)['plugins']]")

installed=0
skipped=0
opted_out=""
behind=""

# Where `update` exits non-zero, whether the plugin is still behind the
# version the marketplace serves: prints "<installed> <served>" when the two
# differ, nothing when they match, and "unknown" when either cannot be read.
behind_versions() {
  local name="$1" source served current
  source=$(printf '%s' "$manifest" | python3 -c "import json,sys; print(next(p['source'] for p in json.load(sys.stdin)['plugins'] if p['name']==sys.argv[1]))" "$name" 2>/dev/null) || { echo unknown; return; }
  served=$(curl -fsSL "https://raw.githubusercontent.com/$REPO/main/${source#./}/.claude-plugin/plugin.json" 2>/dev/null \
    | python3 -c "import json,sys; print(json.load(sys.stdin)['version'])" 2>/dev/null) || { echo unknown; return; }
  current=$(claude plugin list --json < /dev/null 2>/dev/null \
    | python3 -c "import json,sys; print(next(p['version'] for p in json.load(sys.stdin) if p['id']==sys.argv[1]))" "$name@$MARKETPLACE" 2>/dev/null) || { echo unknown; return; }
  [[ "$current" != "$served" ]] && echo "$current $served"
  return 0
}

for p in $plugins; do
  if [[ " $SKIP_PLUGINS " == *" $p "* ]]; then
    opted_out="$opted_out $p"
    continue
  fi
  if claude plugin install "$p@$MARKETPLACE" < /dev/null 2>/dev/null; then
    installed=$((installed + 1))
    # Install leaves an already-installed plugin at its installed version.
    if ! claude plugin update "$p@$MARKETPLACE" < /dev/null 2>/dev/null; then
      versions=$(behind_versions "$p")
      if [[ "$versions" == unknown ]]; then
        echo "  Warning: updating $p failed, and its installed version could not be checked — run: claude plugin update $p@$MARKETPLACE" >&2
        behind="$behind $p"
      elif [[ -n "$versions" ]]; then
        echo "  Warning: $p is still at ${versions% *}; the marketplace serves ${versions#* } — run: claude plugin update $p@$MARKETPLACE" >&2
        behind="$behind $p"
      fi
    fi
    # Install does not guarantee activation: a plugin that was already
    # installed and later disabled (via /plugin, or a project-scope
    # `enabledPlugins: false`) reports "already installed" and stays off.
    # `enable` auto-detects the scope that disabled it; it exits non-zero
    # when the plugin is already enabled, which is the common case.
    claude plugin enable "$p@$MARKETPLACE" < /dev/null 2>/dev/null || true
  else
    echo "  Skipped: $p"
    skipped=$((skipped + 1))
  fi
done

echo ""
echo "Installed $installed plugin(s)."
[[ $skipped -gt 0 ]] && echo "$skipped skipped (already installed or unavailable)."
for p in $opted_out; do
  echo "Not installed (opt-in): $p — add it with: claude plugin install $p@$MARKETPLACE"
done
echo "Get started by invoking a protocol, e.g. /inquire before you hand work to the AI."
if [[ -n "$behind" ]]; then
  echo "Not up to date:$behind — see the warnings above." >&2
  exit 1
fi
