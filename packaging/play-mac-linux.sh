#!/bin/sh
# Wexley Space Corporation - local launcher for macOS and Linux.
# Serves the game folder on http://localhost:8173 using Python 3 (already on most systems).
# Nothing is installed and nothing leaves this computer. Press Ctrl+C to stop.

cd "$(dirname "$0")/game" || exit 1
URL="http://localhost:8173/"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 was not found. Install it, or serve the 'game' folder with any static web server."
  exit 1
fi

echo ""
echo "  Wexley Space Corporation"
echo "  Running at $URL"
echo "  Leave this window open while you play. Press Ctrl+C to stop."
echo ""

(sleep 1; (command -v open >/dev/null 2>&1 && open "$URL") || (command -v xdg-open >/dev/null 2>&1 && xdg-open "$URL")) >/dev/null 2>&1 &
exec python3 -m http.server 8173 --bind 127.0.0.1
