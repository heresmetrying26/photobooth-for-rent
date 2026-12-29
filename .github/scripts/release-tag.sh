#!/usr/bin/env bash
# Works out RELEASE_TAG for a build: the pushed tag, or "Run workflow" on main with a version typed in.
#   release-tag.sh <tag prefix> <version in the code, or empty when the tag sets it>     (INPUT_VERSION = what was typed)
set -euo pipefail
prefix="$1"; code="${2:-}"; tag=""
if [[ "$GITHUB_REF" == "refs/tags/$prefix"* ]]; then
  tag="${GITHUB_REF#refs/tags/}"
elif [ -n "${INPUT_VERSION:-}" ]; then
  v="${INPUT_VERSION#"$prefix"}"
  [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::release_version must look like 1.2.114"; exit 1; }
  [ "$GITHUB_REF" = "refs/heads/main" ] || { echo "::error::Run the release on branch main (this run is on $GITHUB_REF)"; exit 1; }
  [ -z "$code" ] || [ "$code" = "$v" ] || { echo "::error::release_version $v does not match version $code in the code"; exit 1; }
  tag="$prefix$v"
  # The tag may exist already from this same commit: the Windows and Mac jobs of one run share it.
  at=$(git ls-remote origin "refs/tags/$tag" | cut -f1)
  [ -z "$at" ] || [ "$at" = "$GITHUB_SHA" ] || { echo "::error::Tag $tag already exists on another commit"; exit 1; }
fi
echo "RELEASE_TAG=$tag" >> "$GITHUB_ENV"
echo "Release tag for this run: ${tag:-none (build only)}"
