#!/usr/bin/env python3
import importlib.util
import json
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("stable-release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

class StableRelease(unittest.TestCase):
    def test_published_stable_only(self):
        valid = dict(tag_name="v1.0.1", draft=False, prerelease=False, published_at="2026-01-01T00:00:00Z")
        self.assertEqual(release.release_tag(valid), "v1.0.1")
        for change in (dict(draft=True), dict(prerelease=True), dict(tag_name="v3.1.0-rc.3"), dict(published_at=None)):
            with self.assertRaises(ValueError):
                release.release_tag(dict(valid, **change))
        self.assertGreater(release.version("1.10.0"), release.version("1.9.9"))

    def fixture(self, tag="v1.0.1", source="1.0.1", ancestry=True):
        calls = []
        def git(*args):
            calls.append(args)
            if args[0] == "remote": return "https://github.com/theadekola/i-clusters.git"
            if args[:2] == ("show", "HEAD:package.json"): return json.dumps({"version":"1.0.0"})
            if args[0] == "ls-remote": return "b"*40 + "\\trefs/tags/" + tag
            if args[0] == "rev-parse": return "b"*40
            if args[0] == "show": return json.dumps({"version":source})
            if args[0] == "merge-base" and not ancestry: raise subprocess.CalledProcessError(1, args)
            return ""
        return calls, patch.object(release,"git",side_effect=git), patch.object(release,"github_release",return_value=tag)

    def test_unpublished_or_same_version_never_fetches(self):
        for tag in (None, "v1.0.0", "v0.9.0"):
            calls, git, api = self.fixture(tag)
            with git, api:
                self.assertIsNone(release.candidate())
            self.assertFalse(any(c[0]=="fetch" for c in calls))

    def test_exact_published_commit(self):
        calls, git, api = self.fixture()
        with git, api:
            self.assertEqual(release.candidate(), ("1.0.1","b"*40))
        self.assertIn(("merge-base","--is-ancestor","HEAD","b"*40),calls)
        self.assertIn(("merge-base","--is-ancestor","b"*40,"refs/remotes/origin/stable"),calls)

    def test_bad_version_or_history_fails(self):
        for source,ancestry in (("1.0.2",True),("1.0.1",False)):
            _,git,api=self.fixture(source=source,ancestry=ancestry)
            with git,api,self.assertRaises((ValueError,subprocess.CalledProcessError)):
                release.candidate()

if __name__ == "__main__":
    unittest.main()
