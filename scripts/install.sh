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

for p in $plugins; do
  if [[ " $SKIP_PLUGINS " == *" $p "* ]]; then
    opted_out="$opted_out $p"
    continue
  fi
  if claude plugin install "$p@$MARKETPLACE" < /dev/null 2>/dev/null; then
    installed=$((installed + 1))
    # Install leaves an already-installed plugin at its installed version.
    claude plugin update "$p@$MARKETPLACE" < /dev/null 2>/dev/null || true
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

# Success is the state the loop leaves: every plugin not opted out installed at
# the version the marketplace serves on main.
not_current=""
if listing=$(claude plugin list --json < /dev/null 2>/dev/null); then
  for p in $plugins; do
    [[ " $SKIP_PLUGINS " == *" $p "* ]] && continue
    served=""
    source=$(printf '%s' "$manifest" \
      | python3 -c "import json,sys; print(next(p['source'] for p in json.load(sys.stdin)['plugins'] if p['name']==sys.argv[1]))" "$p" 2>/dev/null) \
      && served=$(curl -fsSL "https://raw.githubusercontent.com/$REPO/main/${source#./}/.claude-plugin/plugin.json" 2>/dev/null \
        | python3 -c "import json,sys; print(json.load(sys.stdin)['version'])" 2>/dev/null) || true
    current=$(printf '%s' "$listing" \
      | python3 -c "import json,sys; print(next((x['version'] for x in json.load(sys.stdin) if x['id']==sys.argv[1]), ''))" "$p@$MARKETPLACE" 2>/dev/null) || current="?"
    if [[ -z "$served" || "$current" == "?" ]]; then
      echo "  Warning: could not check $p against the marketplace's version — check it with: claude plugin list" >&2
      not_current="$not_current $p"
    elif [[ -z "$current" ]]; then
      echo "  Warning: $p is not installed — run: claude plugin install $p@$MARKETPLACE" >&2
      not_current="$not_current $p"
    elif [[ "$current" != "$served" ]]; then
      echo "  Warning: $p is at $current; the marketplace serves $served — run: claude plugin update $p@$MARKETPLACE" >&2
      not_current="$not_current $p"
    fi
  done
else
  echo "  Warning: the installed plugins could not be listed, so none was checked — check them with: claude plugin list" >&2
  not_current=" (unchecked)"
fi

echo ""
echo "Installed $installed plugin(s)."
[[ $skipped -gt 0 ]] && echo "$skipped skipped (already installed or unavailable)."
for p in $opted_out; do
  echo "Not installed (opt-in): $p — add it with: claude plugin install $p@$MARKETPLACE"
done
echo "Get started by invoking a protocol, e.g. /inquire before you hand work to the AI."
if [[ -n "$not_current" ]]; then
  echo "Not up to date:$not_current — see the warnings above." >&2
  exit 1
fi
