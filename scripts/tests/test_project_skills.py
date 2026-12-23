"""Guard tests for cloned project skills and the Spec Kit 1.0.4 bash scaffold."""

import json
import os
import re
import shutil
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CLAUDE_DIR = REPO_ROOT / ".claude"
CLAUDE_SKILLS_DIR = CLAUDE_DIR / "skills"
AGENTS_DIR = REPO_ROOT / ".agents"
AGENTS_UI_SDK_DIR = AGENTS_DIR / "skills" / "ui-sdk"
CLAUDE_UI_SDK_DIR = CLAUDE_SKILLS_DIR / "ui-sdk"
SPECIFY_DIR = REPO_ROOT / ".specify"
SKILLS_LOCK_PATH = REPO_ROOT / "skills-lock.json"

EXPECTED_SKILLS = frozenset(
    {
        "speckit-analyze",
        "speckit-clarify",
        "speckit-constitution",
        "speckit-implement",
        "speckit-plan",
        "speckit-specify",
        "speckit-tasks",
        "grill-me",
        "ui-sdk",
        "delegate-setup",
        "agy-delegate",
        "aider-delegate",
        "claude-delegate",
        "cline-delegate",
        "codex-delegate",
        "commandcode-delegate",
        "copilot-delegate",
        "cursor-delegate",
        "grok-delegate",
        "kimi-delegate",
        "mcode-delegate",
        "muse-delegate",
        "omp-delegate",
        "opencode-delegate",
        "pi-delegate",
        "qoder-delegate",
        "vibe-delegate",
        "warp-delegate",
        "zcode-delegate",
    }
)

EXPECTED_BASH_SCRIPTS = (
    "check-prerequisites.sh",
    "common.sh",
    "create-new-feature.sh",
    "resolve-template.sh",
    "setup-plan.sh",
    "setup-tasks.sh",
)

EXPECTED_TEMPLATES = (
    "checklist-template.md",
    "constitution-template.md",
    "plan-template.md",
    "spec-template.md",
    "tasks-template.md",
)

EXPECTED_MJS_COUNT = 23

FRONTMATTER_PATTERN = re.compile(r"\A---\r?\n(.*?)\r?\n---(?:\r?\n|\Z)", re.DOTALL)
LEAK_PATTERN = re.compile(r"pospay|paypos|drizzle|\bsalon\b", re.IGNORECASE)
IMPORT_PATTERN = re.compile(
    r"""(?:^|\s)(?:import|export)\b[^"';]*?\bfrom\s+["']([^"']+)["']"""
    r"""|\bimport\s*\(\s*["']([^"']+)["']\s*\)"""
    r"""|^\s*import\s+["']([^"']+)["']""",
    re.MULTILINE,
)
ALLOWED_MJS_PREFIXES = ("node:", "./", "../")


def _strip_optional_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
        return value[1:-1].strip()
    return value


def _parse_frontmatter(text: str) -> dict[str, str]:
    match = FRONTMATTER_PATTERN.match(text)
    if not match:
        raise AssertionError("SKILL.md is missing valid YAML frontmatter (--- ... ---)")
    lines = match.group(1).splitlines()
    fields: dict[str, str] = {}
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith("#"):
            i += 1
            continue
        if ":" in line and not line[0].isspace():
            key, raw_value = line.split(":", 1)
            key = key.strip()
            value = raw_value.strip()
            if value in (">", "|", ">-", "|-"):
                block_lines: list[str] = []
                i += 1
                while i < len(lines) and (not lines[i].strip() or lines[i][0].isspace()):
                    block_lines.append(lines[i].strip())
                    i += 1
                fields[key] = " ".join(part for part in block_lines if part).strip()
                continue
            fields[key] = _strip_optional_quotes(value)
        i += 1
    return fields


def _snapshot_tree(directory: Path) -> dict[str, bytes]:
    return {
        path.relative_to(directory).as_posix(): path.read_bytes()
        for path in sorted(directory.rglob("*"))
        if path.is_file()
    }


class ProjectSkillsTest(unittest.TestCase):
    def test_claude_skills_exact_set_and_frontmatter(self) -> None:
        self.assertTrue(CLAUDE_SKILLS_DIR.is_dir(), f"Missing {CLAUDE_SKILLS_DIR}")
        actual_dirs = {p.name for p in CLAUDE_SKILLS_DIR.iterdir() if p.is_dir()}
        self.assertEqual(len(EXPECTED_SKILLS), 29)
        self.assertEqual(actual_dirs, EXPECTED_SKILLS)

        for skill_name in sorted(EXPECTED_SKILLS):
            skill_md = CLAUDE_SKILLS_DIR / skill_name / "SKILL.md"
            with self.subTest(skill=skill_name):
                self.assertTrue(skill_md.is_file(), f"Missing {skill_md}")
                fields = _parse_frontmatter(skill_md.read_text(encoding="utf-8"))
                self.assertEqual(fields.get("name"), skill_name)
                self.assertTrue(fields.get("description"), f"Empty description in {skill_md}")

    def test_ui_sdk_mirror_and_skills_lock(self) -> None:
        self.assertTrue(CLAUDE_UI_SDK_DIR.is_dir(), f"Missing {CLAUDE_UI_SDK_DIR}")
        self.assertTrue(AGENTS_UI_SDK_DIR.is_dir(), f"Missing {AGENTS_UI_SDK_DIR}")

        claude_tree = _snapshot_tree(CLAUDE_UI_SDK_DIR)
        agents_tree = _snapshot_tree(AGENTS_UI_SDK_DIR)
        self.assertGreater(len(claude_tree), 0)
        self.assertEqual(set(agents_tree.keys()), set(claude_tree.keys()))
        for rel_path, expected_bytes in claude_tree.items():
            with self.subTest(file=rel_path):
                self.assertEqual(agents_tree[rel_path], expected_bytes)

        self.assertTrue(SKILLS_LOCK_PATH.is_file(), f"Missing {SKILLS_LOCK_PATH}")
        lock_data = json.loads(SKILLS_LOCK_PATH.read_text(encoding="utf-8"))
        self.assertIsInstance(lock_data, dict)
        skills_map = lock_data.get("skills")
        self.assertIsInstance(skills_map, dict)
        self.assertIsInstance(skills_map.get("ui-sdk"), dict)

    def test_agents_skills_json_discovery_config(self) -> None:
        skills_json_path = AGENTS_DIR / "skills.json"
        self.assertTrue(skills_json_path.is_file(), f"Missing {skills_json_path}")
        data = json.loads(skills_json_path.read_text(encoding="utf-8"))
        self.assertIsInstance(data, dict)
        entries = data.get("entries")
        self.assertIsInstance(entries, list)
        self.assertIn({"path": ".claude/skills", "exclude": ["ui-sdk"]}, entries)

    def test_specify_scaffold_and_bash_scripts(self) -> None:
        self.assertTrue((SPECIFY_DIR / ".gitignore").is_file())

        init_options_path = SPECIFY_DIR / "init-options.json"
        self.assertTrue(init_options_path.is_file())
        init_options = json.loads(init_options_path.read_text(encoding="utf-8"))
        self.assertEqual(init_options.get("script"), "sh")

        scripts_dir = SPECIFY_DIR / "scripts" / "bash"
        for script_name in EXPECTED_BASH_SCRIPTS:
            script_path = scripts_dir / script_name
            with self.subTest(script=script_name):
                self.assertTrue(script_path.is_file(), f"Missing {script_path}")
                if os.name == "posix":
                    self.assertTrue(
                        os.access(script_path, os.X_OK),
                        f"Script is not executable: {script_path}",
                    )
                raw = script_path.read_bytes()
                self.assertNotIn(b"\r\n", raw, f"CRLF found in {script_path}")
                result = subprocess.run(
                    ["bash", "-n", str(script_path)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(
                    result.returncode,
                    0,
                    f"bash -n failed for {script_path}: {result.stderr}",
                )

        templates_dir = SPECIFY_DIR / "templates"
        for template_name in EXPECTED_TEMPLATES:
            with self.subTest(template=template_name):
                self.assertTrue((templates_dir / template_name).is_file())

        self.assertTrue((SPECIFY_DIR / "workflows" / "speckit" / "workflow.yml").is_file())
        registry_path = SPECIFY_DIR / "workflows" / "workflow-registry.json"
        self.assertTrue(registry_path.is_file())
        json.loads(registry_path.read_text(encoding="utf-8"))

    def test_speckit_resolve_template_smoke_check(self) -> None:
        script_path = SPECIFY_DIR / "scripts" / "bash" / "resolve-template.sh"
        result = subprocess.run(
            [str(script_path), "spec-template", "--json"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            result.returncode,
            0,
            f"resolve-template.sh failed: stdout={result.stdout!r} stderr={result.stderr!r}",
        )
        data = json.loads(result.stdout)
        content = data.get("TEMPLATE_CONTENT")
        self.assertIsInstance(content, str)
        self.assertTrue(content.strip(), "TEMPLATE_CONTENT must be non-empty")

    def test_preserved_curemed_files_and_exclusions(self) -> None:
        constitution_path = SPECIFY_DIR / "memory" / "constitution.md"
        self.assertTrue(constitution_path.is_file(), f"Missing {constitution_path}")
        self.assertTrue(
            constitution_path.read_text(encoding="utf-8").startswith("# CureMed Constitution"),
            "Constitution header must stay '# CureMed Constitution'",
        )
        self.assertTrue((CLAUDE_DIR / "settings.json").is_file())
        self.assertTrue((CLAUDE_DIR / "statusline-command.sh").is_file())
        self.assertFalse((CLAUDE_DIR / "launch.json").exists())

    def test_no_pospay_leaks(self) -> None:
        offenders: list[str] = []
        targets = (CLAUDE_SKILLS_DIR, AGENTS_DIR, SPECIFY_DIR, SKILLS_LOCK_PATH)
        for target in targets:
            files = [target] if target.is_file() else sorted(p for p in target.rglob("*") if p.is_file())
            for path in files:
                try:
                    text = path.read_text(encoding="utf-8")
                except UnicodeDecodeError:
                    continue
                match = LEAK_PATTERN.search(text)
                if match:
                    offenders.append(f"{path.relative_to(REPO_ROOT)}: {match.group(0)}")
        self.assertEqual(offenders, [])

    def test_mjs_scripts_are_self_contained_and_valid_syntax(self) -> None:
        mjs_files = sorted(CLAUDE_SKILLS_DIR.rglob("*.mjs"))
        self.assertEqual(len(mjs_files), EXPECTED_MJS_COUNT)

        offenders: list[str] = []
        for path in mjs_files:
            text = path.read_text(encoding="utf-8")
            for match in IMPORT_PATTERN.finditer(text):
                specifier = next(group for group in match.groups() if group)
                if not specifier.startswith(ALLOWED_MJS_PREFIXES):
                    offenders.append(f"{path.relative_to(REPO_ROOT)}: {specifier}")
        self.assertEqual(offenders, [])

        node_bin = shutil.which("node")
        if node_bin:
            for path in mjs_files:
                with self.subTest(mjs=path.relative_to(REPO_ROOT).as_posix()):
                    result = subprocess.run(
                        [node_bin, "--check", str(path)],
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertEqual(
                        result.returncode,
                        0,
                        f"node --check failed for {path}: {result.stderr}",
                    )


if __name__ == "__main__":
    unittest.main()
