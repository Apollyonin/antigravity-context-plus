#!/usr/bin/env python3
"""
Antigravity Context Plus - 本机 Antigravity 2.0 桌面端无损安装脚本
- 同步插件清单与静态资源到 ~/.gemini/config/plugins/antigravity-context-plus
- 在 app.asar 的 dist/utils.js 中安全挂载 context-plus-main.js（不破坏 Ad Astra 等现有补丁）
- 支持 --check / --sync-plugin / --apply / --restore
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import struct
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
PLUGIN_DEST = Path.home() / ".gemini" / "config" / "plugins" / "antigravity-context-plus"

MAIN_SRC = REPO_ROOT / "desktop" / "context-plus-main.js"
PRELOAD_SRC = REPO_ROOT / "desktop" / "context-plus-preload.js"

UTILS_ENTRY = "dist/utils.js"
MAIN_ENTRY = "dist/context-plus-main.js"
PRELOAD_ENTRY = "dist/context-plus-preload.js"

MARK = "antigravity-context-plus-v1"
ANCHOR = "    registerWindowWebContents(win, hubContents);\n"
SNIPPET = (
    f"    // [{MARK}] Antigravity Context Plus mount\n"
    "    try {\n"
    "        require('./context-plus-main').attach(hubContents, win);\n"
    "    } catch (error) {\n"
    "        console.error('[context-plus] attach error:', error && error.message);\n"
    "    }\n"
)
SNIPPET_RE = re.compile(
    r"    // \[antigravity-context-plus-v1\].*?\n"
    r"    try \{\n"
    r"        require\('\./context-plus-main'\)\.attach\(hubContents, win\);\n"
    r"    \} catch \(error\) \{\n"
    r"        console\.error\('\[context-plus\] attach error:', error && error\.message\);\n"
    r"    \}\n",
    re.DOTALL,
)


def detect_asar_path(explicit: str | None = None) -> Path:
    if explicit:
        p = Path(explicit)
        if p.is_file():
            return p
        candidate = p / "resources" / "app.asar"
        if candidate.is_file():
            return candidate
        raise FileNotFoundError(f"未找到 app.asar：{explicit}")

    local_app_data = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        Path(local_app_data) / "Programs" / "antigravity" / "resources" / "app.asar",
        Path(local_app_data) / "Programs" / "Antigravity" / "resources" / "app.asar",
    ]
    for c in candidates:
        if c.is_file():
            return c
    raise FileNotFoundError("未自动检测到 Antigravity 的 app.asar，请通过 --asar 指定路径")


def read_asar(asar_path: Path) -> tuple[dict, bytes]:
    data = asar_path.read_bytes()
    if len(data) < 16:
        raise ValueError("无效的 ASAR 文件（长度过短）")
    # Chromium Pickle header: [4B payload_size][4B header_size][4B header_size_2][4B string_len][header_json...]
    header_size = struct.unpack_from("<I", data, 4)[0]
    str_len = struct.unpack_from("<I", data, 12)[0]
    header_json = data[16 : 16 + str_len].decode("utf-8")
    header = json.loads(header_json)
    payload_offset = 8 + header_size
    payload = data[payload_offset:]
    return header, payload


def collect_files(node: dict, prefix: str = "") -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    for name, info in node.get("files", {}).items():
        rel = f"{prefix}/{name}" if prefix else name
        if "files" in info:
            out.extend(collect_files(info, rel))
        else:
            out.append((rel, info))
    return out


def extract_file_bytes(header: dict, payload: bytes, rel_path: str) -> bytes | None:
    parts = rel_path.split("/")
    node = header
    for part in parts:
        files = node.get("files")
        if not isinstance(files, dict) or part not in files:
            return None
        node = files[part]
    if "offset" not in node or "size" not in node:
        return None
    offset = int(node["offset"])
    size = int(node["size"])
    return payload[offset : offset + size]


def set_file_node(header: dict, rel_path: str, file_info: dict) -> None:
    parts = rel_path.split("/")
    node = header
    for part in parts[:-1]:
        node = node.setdefault("files", {}).setdefault(part, {"files": {}})
    node.setdefault("files", {})[parts[-1]] = file_info


def remove_file_node(header: dict, rel_path: str) -> bool:
    parts = rel_path.split("/")
    node = header
    for part in parts[:-1]:
        files = node.get("files")
        if not isinstance(files, dict) or part not in files:
            return False
        node = files[part]
    files = node.get("files")
    if isinstance(files, dict) and parts[-1] in files:
        del files[parts[-1]]
        return True
    return False


def write_asar(asar_path: Path, header: dict, payload: bytes, overrides: dict[str, bytes], removals: set[str]) -> None:
    new_header: dict = {"files": {}}
    chunks: list[bytes] = []
    current_offset = 0

    existing = collect_files(header)
    seen: set[str] = set()

    for rel, info in existing:
        if rel in removals:
            continue
        seen.add(rel)
        if info.get("unpacked"):
            set_file_node(new_header, rel, dict(info))
            continue
        if rel in overrides:
            content = overrides[rel]
            set_file_node(new_header, rel, {"size": len(content), "offset": str(current_offset)})
            chunks.append(content)
            current_offset += len(content)
        else:
            offset = int(info["offset"])
            size = int(info["size"])
            content = payload[offset : offset + size]
            new_info = dict(info)
            new_info["offset"] = str(current_offset)
            new_info["size"] = size
            set_file_node(new_header, rel, new_info)
            chunks.append(content)
            current_offset += size

    for rel, content in overrides.items():
        if rel in seen or rel in removals:
            continue
        set_file_node(new_header, rel, {"size": len(content), "offset": str(current_offset)})
        chunks.append(content)
        current_offset += len(content)

    header_bytes = json.dumps(new_header, separators=(",", ":")).encode("utf-8")
    pad_len = (4 - (len(header_bytes) % 4)) % 4
    padded_header = header_bytes + (b"\x00" * pad_len)

    # Pickle framing compatible with Electron ASAR loader
    string_pickle = struct.pack("<I", len(header_bytes)) + padded_header
    inner_pickle = struct.pack("<I", len(string_pickle)) + string_pickle
    outer_header = struct.pack("<II", 4, len(inner_pickle)) + inner_pickle

    tmp_path = asar_path.with_suffix(".asar.acp-tmp")
    with open(tmp_path, "wb") as f:
        f.write(outer_header)
        for chunk in chunks:
            f.write(chunk)

    os.replace(tmp_path, asar_path)


def sync_plugin_dir() -> None:
    PLUGIN_DEST.mkdir(parents=True, exist_ok=True)
    for fname in ("plugin.json", "package.json", "README.md", "LICENSE"):
        src = REPO_ROOT / fname
        if src.is_file():
            shutil.copy2(src, PLUGIN_DEST / fname)

    desktop_dst = PLUGIN_DEST / "desktop"
    desktop_dst.mkdir(parents=True, exist_ok=True)
    for src in (REPO_ROOT / "desktop").iterdir():
        if src.is_file():
            shutil.copy2(src, desktop_dst / src.name)
    print(f"[OK] 已同步插件文件到：{PLUGIN_DEST}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Antigravity Context Plus 本机安装器")
    parser.add_argument("--asar", help="显式指定 app.asar 路径")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="检查当前安装与挂载状态")
    group.add_argument("--sync-plugin", action="store_true", help="仅同步插件文件到 ~/.gemini/config/plugins")
    group.add_argument("--apply", action="store_true", help="同步插件并挂载到 Antigravity app.asar")
    group.add_argument("--restore", action="store_true", help="从 app.asar 安全卸载本插件（保留 Ad Astra 等其他补丁）")
    args = parser.parse_args()

    if args.sync_plugin:
        sync_plugin_dir()
        return 0

    asar_path = detect_asar_path(args.asar)
    header, payload = read_asar(asar_path)
    utils_raw = extract_file_bytes(header, payload, UTILS_ENTRY)
    if utils_raw is None:
        print(f"[ERR] 未在 app.asar 中找到 {UTILS_ENTRY}", file=sys.stderr)
        return 1

    utils_text = utils_raw.decode("utf-8")
    has_anchor = ANCHOR in utils_text
    has_acp = MARK in utils_text
    has_ad_astra = "ad-astra-overlay" in utils_text

    if args.check:
        print(json.dumps({
            "asar": str(asar_path),
            "pluginDest": str(PLUGIN_DEST),
            "pluginSynced": (PLUGIN_DEST / "plugin.json").is_file(),
            "anchorFound": has_anchor,
            "contextPlusPatched": has_acp,
            "adAstraPresent": has_ad_astra,
        }, ensure_ascii=False, indent=2))
        return 0

    if args.apply:
        sync_plugin_dir()
        if not has_anchor:
            print(f"[ERR] 未在 {UTILS_ENTRY} 中找到挂载锚点", file=sys.stderr)
            return 1

        # 保留独立备份（不覆盖已有的 app.asar.bak）
        acp_backup = asar_path.with_suffix(".asar.acp-bak")
        if not acp_backup.exists():
            shutil.copy2(asar_path, acp_backup)

        cleaned = SNIPPET_RE.sub("", utils_text)
        patched_utils = cleaned.replace(ANCHOR, ANCHOR + SNIPPET, 1)

        overrides = {
            UTILS_ENTRY: patched_utils.encode("utf-8"),
            MAIN_ENTRY: MAIN_SRC.read_bytes(),
            PRELOAD_ENTRY: PRELOAD_SRC.read_bytes(),
        }
        write_asar(asar_path, header, payload, overrides=overrides, removals=set())
        print(f"[OK] 已成功将 Antigravity Context Plus 挂载到：{asar_path}")
        print("[OK] 已保留现有 Ad Astra 补丁与备份，重启 Antigravity 即可生效。")
        return 0

    if args.restore:
        cleaned = SNIPPET_RE.sub("", utils_text)
        overrides = {UTILS_ENTRY: cleaned.encode("utf-8")}
        removals = {MAIN_ENTRY, PRELOAD_ENTRY}
        write_asar(asar_path, header, payload, overrides=overrides, removals=removals)
        print(f"[OK] 已从 {asar_path} 安全移除 Antigravity Context Plus（保留其他补丁）。")
        return 0

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
