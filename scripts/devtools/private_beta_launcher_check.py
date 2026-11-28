"""Launcher contracts without downloads, model loading, or a listening server."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


LAUNCHER = Path(__file__).resolve().parents[2] / "packaging/private-experimental-en-kr-beta/DualDraft-Experimental-EN-KR.sh"
PACKAGER = LAUNCHER.parents[2] / "scripts/devtools/package-private-experimental-en-kr-beta.sh"
MODEL = "opus-mt-tc-big-en-ko-ft-tokv3-data-v3-clean-plain-int8"


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="dd-launcher-test-")
        self.root = Path(self.tmp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.runtime = self.root / "runtime"
        (self.runtime / "engine/nmt").mkdir(parents=True)
        (self.runtime / "engine/launch.mjs").touch()
        (self.runtime / "engine/nmt/requirements.txt").touch()
        (self.root / "app").mkdir()
        (self.root / "app/DualDraft.html").touch()
        model = self.root / "models" / MODEL
        model.mkdir(parents=True)
        for name in ["model.bin", "config.json", "source.spm", "target.spm", "source_vocabulary.json", "target_vocabulary.json"]:
            (model / name).touch()
        self.launcher = self.root / "launch.sh"
        shutil.copyfile(LAUNCHER, self.launcher)
        self.env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "TEST_ROOT": str(self.root), "DUALDRAFT_BETA_SMOKE": "1"}
        for key in ["DUALDRAFT_ENGINE_PORT", "DUALDRAFT_ENGINE_NO_LISTEN"]:
            self.env.pop(key, None)
        self.command("shasum", "echo ac0e825f6bba2d151c0e32a443944a756062e97bda18fbe5a321a28ff7956a8b")
        self.command("node", '''if [[ "$1" == "-p" ]]; then echo "${TEST_NODE_MAJOR:-20}"; exit; fi
if [[ "$1" == "-v" ]]; then echo "v${TEST_NODE_MAJOR:-20}.0.0"; exit; fi
if [[ "$1" == "engine/launch.mjs" ]]; then
  echo $$ > "$TEST_ROOT/started.pid"
  [[ "${TEST_START_FAIL:-}" == 1 ]] && exit 1
  touch "$TEST_ROOT/ready"
  trap 'exit 0' TERM INT
  while true; do /bin/sleep 0.05; done
fi
exit 0''')
        real_python = shutil.which("python3")
        self.command("python3", f'''if [[ "$2" == *version_info* ]]; then [[ "${{TEST_PYTHON_OLD:-}}" != 1 ]]; exit; fi
exec "{real_python}" "$@"''')
        self.command("curl", '''[[ -f "$TEST_ROOT/ready" ]] || exit 7
echo '{"experimentalEnKoNmt":true,"nmt":{"ready":true}}' ''')
        self.command("seq", "echo 1")
        self.command("sleep", "/bin/sleep 0.05")
        self.command("npm", 'echo npm >> "$TEST_ROOT/network"; exit 1')
        venv_bin = self.runtime / ".venv/bin"
        venv_bin.mkdir(parents=True)
        self.command("venv-python", '''if [[ "$1" == "-m" ]]; then echo pip >> "$TEST_ROOT/network"; exit 1; fi
exit 0''', venv_bin / "python")
        # The old launcher activates the environment before its unconditional pip call.
        (venv_bin / "activate").write_text(f'PATH="{venv_bin}:$PATH"\ndeactivate() {{ :; }}\n')

    def command(self, name, body, path=None):
        path = path or self.bin / name
        path.write_text("#!/bin/bash\n" + body + "\n")
        path.chmod(0o755)

    def tearDown(self):
        self.tmp.cleanup()

    def run_launcher(self, **env):
        return subprocess.run(["bash", str(self.launcher)], env={**self.env, **env}, capture_output=True, text=True, timeout=10)

    def test_rejects_node_18_before_install(self):
        result = self.run_launcher(TEST_NODE_MAJOR="18")
        self.assertIn("Node.js 20+ required", result.stderr)
        self.assertFalse((self.root / "network").exists())

    def test_rejects_python_39_before_install(self):
        result = self.run_launcher(TEST_PYTHON_OLD="1")
        self.assertIn("Python 3.10+ required", result.stderr)
        self.assertFalse((self.root / "network").exists())

    def test_custom_port_is_opened_with_the_engine_hash(self):
        self.command("osascript", 'printf "%s\\n" "$@" >> "$TEST_ROOT/opened"')
        self.command("open", 'printf "%s\\n" "$@" >> "$TEST_ROOT/opened"')
        self.command("node", '''if [[ "$1" == "-p" ]]; then echo "${TEST_NODE_MAJOR:-20}"; exit; fi
if [[ "$1" == "-v" ]]; then echo "v${TEST_NODE_MAJOR:-20}.0.0"; exit; fi
if [[ "$1" == "engine/launch.mjs" ]]; then
  echo $$ > "$TEST_ROOT/started.pid"
  touch "$TEST_ROOT/ready"
  sleep 2
  exit 0
fi
exit 0''')
        result = self.run_launcher(DUALDRAFT_ENGINE_PORT="8801", DUALDRAFT_BETA_SMOKE="0")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("requires port", result.stderr)
        self.assertIn("#engine=8801", result.stdout)
        self.assertFalse((self.root / "network").exists())

    def test_stale_pid_is_not_killed_on_prerequisite_failure(self):
        sleeper = subprocess.Popen(["/bin/sleep", "60"])
        try:
            pid_file = self.runtime / "engine.pid"
            pid_file.write_text(str(sleeper.pid))
            result = self.run_launcher(TEST_NODE_MAJOR="17")
            self.assertNotEqual(result.returncode, 0)
            self.assertIsNone(sleeper.poll(), "launcher killed a PID it did not start")
            self.assertTrue(pid_file.exists(), "launcher removed another invocation's PID file")
        finally:
            sleeper.terminate()
            sleeper.wait()

    def test_installed_runtime_restarts_offline_and_cleans_own_pid(self):
        result = self.run_launcher(DUALDRAFT_ENGINE_PORT="8801")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse((self.root / "network").exists())
        self.assertFalse((self.runtime / "engine.pid").exists())
        pid = int((self.root / "started.pid").read_text())
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_failed_engine_start_reports_failure_and_cleans_pid(self):
        result = self.run_launcher(TEST_START_FAIL="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("failed to become ready", result.stderr)
        self.assertFalse((self.runtime / "engine.pid").exists())

    def test_packager_preserves_prior_zip_and_original_html(self):
        repo = self.root / "repo"
        (repo / "scripts/devtools").mkdir(parents=True)
        script = repo / "scripts/devtools/package-private-experimental-en-kr-beta.sh"
        shutil.copyfile(PACKAGER, script)
        shutil.copytree(LAUNCHER.parent, repo / "packaging/private-experimental-en-kr-beta")
        (repo / "engine/nmt").mkdir(parents=True)
        (repo / "functions/lib").mkdir(parents=True)
        for name in ["engine/launch.mjs", "engine/server.mts", "engine/nmt/serve.py", "engine/nmt/child.mts", "engine/nmt/pinned.mts", "engine/nmt/PINNED.md", "functions/lib/mt-rules.ts", "functions/lib/translation-review.ts"]:
            (repo / name).touch()
        original = repo / "▶ Open DualDraft.html"
        original.write_text("keep original")
        vite = repo / "node_modules/.bin/vite"
        vite.parent.mkdir(parents=True)
        self.command("vite", '''while [[ $# -gt 0 ]]; do
  if [[ "$1" == --outDir ]]; then shift; mkdir -p "$1"; echo 'new packaged build' > "$1/index.html"; exit; fi
  shift
done
exit 1''', vite)
        output = self.root / "packages"
        output.mkdir()
        old = output / "dualdraft-experimental-en-kr-beta-0.1.0-experimental-en-kr.zip"
        old.write_text("keep old zip")
        result = subprocess.run(["bash", str(script)], env={**self.env, "DUALDRAFT_BETA_OUT": str(output), "DUALDRAFT_NMT_DIR": str(self.root / "models" / MODEL)}, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(original.read_text(), "keep original")
        self.assertEqual(old.read_text(), "keep old zip")
        self.assertEqual((output / "dualdraft-experimental-en-kr-beta-0.1.2-experimental-en-kr/app/DualDraft.html").read_text(), "new packaged build\n")
        repeat = subprocess.run(["bash", str(script)], env={**self.env, "DUALDRAFT_BETA_OUT": str(output), "DUALDRAFT_NMT_DIR": str(self.root / "models" / MODEL)}, capture_output=True, text=True, timeout=10)
        self.assertNotEqual(repeat.returncode, 0, "packager overwrote an existing version")

    def test_verifier_does_not_delete_existing_extraction_directory(self):
        output = self.root / "verify-packages"
        output.mkdir()
        (output / "dualdraft-experimental-en-kr-beta-0.1.2-experimental-en-kr.zip").touch()
        fresh = self.root / "existing-extraction"
        fresh.mkdir()
        sentinel = fresh / "keep.txt"
        sentinel.write_text("keep")
        verifier = PACKAGER.with_name("verify-private-experimental-en-kr-beta.sh")
        result = subprocess.run(["bash", str(verifier)], env={**self.env, "DUALDRAFT_BETA_OUT": str(output), "DUALDRAFT_BETA_FRESH": str(fresh)}, capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(sentinel.exists(), "verification deleted an existing directory")


if __name__ == "__main__":
    unittest.main()
