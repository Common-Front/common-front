#!/usr/bin/env bash
# ship.sh — commit (as Maxwell Neely, no AI/co-author trailer), push, open a PR,
# and enable auto-merge. Replaces the GitHub Desktop + browser dance: one command
# takes a working tree (or an existing feature branch) all the way to "merging when
# CI is green." The maintainer still runs the deploy separately.
#
# Usage:
#   scripts/ship.sh "commit message"             # new branch off the latest main
#   scripts/ship.sh "commit message" my-branch   # create/use a named branch
#   (run while already on a feature branch to ship that branch as-is)
#
# One-time setup:  brew install gh && gh auth login
set -euo pipefail

MSG="${1:?usage: scripts/ship.sh \"commit message\" [branch]}"
cd "$(git rev-parse --show-toplevel)"

command -v gh >/dev/null 2>&1 || { echo "ship: need the GitHub CLI → brew install gh && gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "ship: not logged in → run: gh auth login"; exit 1; }

NAME="Maxwell Neely"
EMAIL="admin@commonfront.app"
TITLE="$(printf '%s' "$MSG" | sed -n '1p')"

echo "ship: fetching latest main…"
git fetch origin main --quiet

cur="$(git branch --show-current || true)"
branch="${2:-}"
if [ -z "$branch" ]; then
  if [ -n "$cur" ] && [ "$cur" != "main" ]; then
    branch="$cur"                         # already on a feature branch: ship it
  else
    slug="$(printf '%s' "$TITLE" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | sed 's/--*/-/g; s/^-//; s/-$//' | cut -c1-40)"
    branch="ship-${slug:-change}-$(date +%H%M%S)"
  fi
fi

# Get onto the branch. A brand-new branch is based on the freshly fetched main so the
# PR is never "out of date." Untracked/new files ride along; nothing you didn't stage
# gets committed.
if git show-ref --verify --quiet "refs/heads/$branch"; then
  git checkout "$branch" >/dev/null
else
  git checkout -b "$branch" origin/main >/dev/null
fi
echo "ship: on $branch"

git add -A
if git diff --cached --quiet; then
  echo "ship: nothing new to commit — shipping existing commits on $branch"
else
  git -c user.name="$NAME" -c user.email="$EMAIL" -c commit.gpgsign=false commit -q -m "$MSG"
  echo "ship: committed as $NAME <$EMAIL> (no AI attribution)"
fi

git push -u origin "$branch" --quiet
echo "ship: pushed $branch"

# Open the PR (reuse one if it already exists), then let GitHub merge it once CI is green.
gh pr create --base main --head "$branch" --title "$TITLE" --body "$MSG" >/dev/null 2>&1 \
  || echo "ship: a PR for $branch already exists — reusing it"
gh pr merge "$branch" --auto --merge --delete-branch >/dev/null
url="$(gh pr view "$branch" --json url -q .url)"
echo ""
echo "✓ shipped — auto-merge enabled; it will land when CI passes:"
echo "  $url"
echo "  then deploy:  ssh -i ~/.ssh/cf_commonfront root@80.78.26.229 'bash /root/common-front/deploy/deploy.sh'"
