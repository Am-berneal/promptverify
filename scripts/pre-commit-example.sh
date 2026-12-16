#!/usr/bin/env bash
# Example pre-commit hook — copy into .git/hooks/pre-commit (and chmod +x it)
# or wire it through husky (https://typicode.github.io/husky/) if the repo
# already uses it. Blocks the commit if the static scan finds a likely
# prompt-injection site in staged source. No Ollama needed — this is the
# fast, deterministic check only.

set -e

echo "Running PromptVerify static scan..."
node bin/cli.js scan ./src --ci

if [ $? -ne 0 ]; then
  echo ""
  echo "Commit blocked: PromptVerify found a likely prompt-injection site."
  echo "Run 'node bin/cli.js scan ./src' for details, or 'git commit --no-verify' to override."
  exit 1
fi
