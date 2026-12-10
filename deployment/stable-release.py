#!/usr/bin/env python3
"""Select a published stable release; never select an ordinary branch commit."""
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request

TAG = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
SHA = re.compile(r"[a-f0-9]{40}")

def git(*args):
    return subprocess.check_output(["git", *args], text=True, timeout=90).strip()

def version(value):
    match = TAG.fullmatch("v" + value)
    if not match:
        raise ValueError("Expected a stable semantic version")
    return tuple(map(int, match.groups()))

def release_tag(data):
    tag = data.get("tag_name", "")
    if data.get("draft") is not False or data.get("prerelease") is not False or not data.get("published_at") or not TAG.fullmatch(tag):
        raise ValueError("GitHub did not return a published stable release")
    return tag

def github_release(remote):
    match = re.fullmatch(r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?", remote)
    if not match:
        raise ValueError("Stable updates require a public GitHub HTTPS origin")
    owner, repo = match.groups()
    request = urllib.request.Request(f"https://api.github.com/repos/{owner}/{repo}/releases/latest",
        headers={"Accept":"application/vnd.github+json","User-Agent":"i-Clusters-stable-updater"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return release_tag(json.load(response))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise

def candidate(install=False):
    tag = github_release(git("remote", "get-url", "origin"))
    if tag is None:
        return None
    current = json.loads(git("show", "HEAD:package.json"))["version"]
    if not install and version(tag[1:]) <= version(current):
        return None
    # Private tracking ref avoids changing local tags; a moved tag fails closed.
    ref = "refs/iclusters/releases/" + tag
    observed = git("ls-remote", "--refs", "--exit-code", "origin", "refs/tags/" + tag).split()\n    if len(observed) != 2 or not SHA.fullmatch(observed[0]) or observed[1] != "refs/tags/" + tag:\n        raise ValueError("Invalid remote release tag")\n    previous = git("for-each-ref", "--format=%(objectname)", ref)\n    if previous and previous != observed[0]:\n        raise ValueError("Previously observed release tag has moved")\n    git("fetch", "--quiet", "--no-tags", "origin", "refs/heads/stable:refs/remotes/origin/stable", "refs/tags/" + tag + ":" + ref)\n    if git("rev-parse", ref) != observed[0]:\n        raise ValueError("Release tag changed during fetch")
    revision = git("rev-parse", ref + "^{commit}")
    if not SHA.fullmatch(revision):
        raise ValueError("Invalid release revision")
    git("merge-base", "--is-ancestor", revision, "refs/remotes/origin/stable")
    if json.loads(git("show", revision + ":package.json"))["version"] != tag[1:]:
        raise ValueError("Release tag and source version disagree")
    if not install:
        git("merge-base", "--is-ancestor", "HEAD", revision)
    return tag[1:], revision

if __name__ == "__main__":
    try:
        if sys.argv[1:] not in ([], ["--install"]):
            raise ValueError("Unexpected arguments")
        result = candidate(install=sys.argv[1:] == ["--install"])
        if result:
            print(*result)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print("Stable release verification failed: " + str(error), file=sys.stderr)
        sys.exit(1)
