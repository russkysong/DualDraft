#!/bin/bash
# The setup itself is engine/setup.mjs so npm can run it without bash.
exec node "$(cd "$(dirname "$0")" && pwd)/setup.mjs" "$@"
