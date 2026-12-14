#!/usr/bin/env python3
"""
从 APK 里提取 cocos2d Web 游戏资源到 public/game/

支持两种模式:
1. 标准模式: zipfile.ZipFile (依赖 Central Directory)
2. 损坏恢复模式: 手动硬扫 Local File Header (PK\x03\x04)
                当 APK 因下载不完整导致 EOCD 缺失时自动启用

用法: python extract-game.py <APK> <目标目录> [manifest版本号]
"""

import zipfile
import os
import sys
import json
import re
import struct
import zlib
import shutil
from pathlib import Path

# ──────────────────────────────────────────────────────────────────────
# 配置
# ──────────────────────────────────────────────────────────────────────

# 我们本地已有的文件(这些可能是 Web 版构建产物,需要从 APK 里找同名或类似的)
KNOWN_PATTERNS = [
    re.compile(r'^index\.html$'),
    re.compile(r'^main\.[a-f0-9]+\.js$'),
    re.compile(r'^cocos2d-js-min\.[a-f0-9]+\.js$'),
    re.compile(r'^game-defines\.[a-f0-9]+\.js$'),
    re.compile(r'^sh1\.js$'),
    re.compile(r'^xh\.js$'),
    re.compile(r'^diagnose_require\.js$'),
    re.compile(r'^style-mobile\.[a-f0-9]+\.css$'),
    re.compile(r'^splash\.[a-f0-9]+\.png$'),
    re.compile(r'^patch\.js$'),
    re.compile(r'^patch\.decrypted_readable\.js$'),
    re.compile(r'^multi-game.*\.js$'),
    re.compile(r'^multi-game\.html$'),
]

# 需要整个目录保留的资源类型
BUNDLE_DIR_KEYWORDS = [
    'assets/internal',
    'assets/launcher',
    'internal/config.json',
    'internal/index.js',
]

# ZIP 签名
LFH_SIG = b'PK\x03\x04'     # Local File Header
EOCD_SIG = b'PK\x05\x06'    # End of Central Directory


# ──────────────────────────────────────────────────────────────────────
# ZIP 完整性检测
# ──────────────────────────────────────────────────────────────────────

def check_zip_integrity(apk_path: str) -> dict:
    """
    检查 ZIP 完整性。返回 dict:
      { 'is_valid': True/False, 'has_eocd': True/False,
        'total_lfh': int, 'warning': str }
    """
    result = {'is_valid': False, 'has_eocd': False, 'total_lfh': 0, 'warning': None}
    file_size = os.path.getsize(apk_path)

    # 1. 检查文件头
    with open(apk_path, 'rb') as f:
        header = f.read(4)
        if header != LFH_SIG:
            result['warning'] = f'不是 ZIP 格式 (文件头是 {header.hex()})'
            return result

    # 2. 检查 EOCD(在文件末尾 64KB 范围内搜索)
    search_size = min(65536, file_size)
    with open(apk_path, 'rb') as f:
        f.seek(max(0, file_size - search_size))
        tail = f.read()
        if EOCD_SIG in tail:
            result['has_eocd'] = True
        else:
            # 扩大搜索范围到 1MB
            f.seek(max(0, file_size - min(1048576, file_size)))
            tail2 = f.read()
            if EOCD_SIG in tail2:
                result['has_eocd'] = True

    # 3. 标准 zipfile 能不能打开
    try:
        with zipfile.ZipFile(apk_path, 'r') as zf:
            _ = zf.namelist()
        result['is_valid'] = True
    except zipfile.BadZipFile:
        result['is_valid'] = False

    # 4. 统计 Local File Headers(硬扫)
    result['total_lfh'] = count_lfhs(apk_path)

    if not result['is_valid']:
        if result['has_eocd']:
            result['warning'] = 'ZIP 有 EOCD 但 zipfile 打不开 — Central Directory 损坏'
        else:
            result['warning'] = (
                f'ZIP 缺失 EOCD 签名(文件可能截断) '
                f'实际大小 {file_size/1024/1024:.1f}MB, '
                f'扫描到 {result["total_lfh"]} 个 Local File Headers'
            )

    return result


def count_lfhs(apk_path: str) -> int:
    """硬扫统计 Local File Header 数量"""
    count = 0
    with open(apk_path, 'rb') as f:
        while True:
            chunk = f.read(1024 * 1024)  # 1MB chunks
            if not chunk:
                break
            count += chunk.count(LFH_SIG)
    return count


# ──────────────────────────────────────────────────────────────────────
# 损坏 ZIP 恢复:手动硬扫 Local File Header
# ──────────────────────────────────────────────────────────────────────

class RecoveredZipFile:
    """
    损坏 ZIP 的恢复读取器。
    跳过 Central Directory,直接从 Local File Header 硬扫所有文件。
    """

    def __init__(self, apk_path: str):
        self.apk_path = apk_path
        self.members = []  # [(offset_in_file, filename, compressed_size, uncompressed_size, method)]
        self._scan()

    def _scan(self):
        """扫描所有 Local File Headers"""
        filesize = os.path.getsize(self.apk_path)
        pos = 0

        with open(self.apk_path, 'rb') as f:
            while pos < filesize - 30:
                f.seek(pos)
                sig = f.read(4)

                if sig == LFH_SIG:
                    # 读取 LFH 固定头 (26 bytes after sig)
                    header = f.read(26)
                    if len(header) < 26:
                        break

                    version = struct.unpack_from('<H', header, 0)[0]
                    flags = struct.unpack_from('<H', header, 2)[0]
                    method = struct.unpack_from('<H', header, 4)[0]
                    compressed_size = struct.unpack_from('<I', header, 14)[0]
                    uncompressed_size = struct.unpack_from('<I', header, 18)[0]
                    filename_len = struct.unpack_from('<H', header, 22)[0]
                    extra_len = struct.unpack_from('<H', header, 24)[0]

                    filename = f.read(filename_len).decode('utf-8', errors='replace')

                    # 数据位于: LFH(30) + filename + extra
                    data_offset = pos + 30 + filename_len + extra_len

                    # 处理 data descriptor (bit 3 of flags)
                    if flags & 0x08:
                        # data descriptor 在 data 之后 16 bytes,里面有真实大小
                        # 但我们先用 header 里的值,后续校验
                        pass

                    self.members.append({
                        'offset': data_offset,
                        'filename': filename,
                        'compressed_size': compressed_size,
                        'uncompressed_size': uncompressed_size,
                        'method': method,  # 0=STORED, 8=DEFLATED
                    })

                    # 移动到下一个文件
                    pos = data_offset + compressed_size
                else:
                    pos += 1

    def namelist(self):
        return [m['filename'] for m in self.members]

    def open(self, filename):
        """返回文件数据 bytes"""
        member = next((m for m in self.members if m['filename'] == filename), None)
        if not member:
            raise KeyError(filename)

        with open(self.apk_path, 'rb') as f:
            f.seek(member['offset'])

            cs = member['compressed_size']
            us = member['uncompressed_size']
            method = member['method']

            if cs == 0 and us == 0 and method == 0:
                return b''

            data = f.read(cs if cs > 0 else us)

            if method == 0:
                return data  # STORED, 未压缩
            elif method == 8:
                # DEFLATED: zlib 需要跳过前 2 bytes 的 header
                try:
                    return zlib.decompress(data, -15)
                except zlib.error:
                    # 可能没有 zlib header,直接尝试 raw deflate
                    try:
                        return zlib.decompress(data)
                    except zlib.error:
                        print(f"   ⚠️ 无法解压 {filename},跳过 (compressed={cs}, method={method})")
                        return None
            else:
                print(f"   ⚠️ 不支持的压缩方法 {method} for {filename},跳过")
                return None

    def extract(self, filename, dest_path):
        """提取单个文件到指定路径"""
        data = self.open(filename)
        if data is None:
            return False
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        with open(dest_path, 'wb') as out:
            out.write(data)
        return True


# ──────────────────────────────────────────────────────────────────────
# 资源扫描和提取
# ──────────────────────────────────────────────────────────────────────

def find_game_resources(members_list: list):
    """扫描成员列表,找到所有可能是 cocos2d Web 资源的文件"""
    found = {
        'root_files': [], 'settings_js': [], 'bundle_dirs': {},
        'game_defines': [], 'cocos2d_core': [],
        'has_launcher': False, 'has_internal': False,
    }

    for m in members_list:
        name = m['filename'] if isinstance(m, dict) else m
        base = os.path.basename(name)
        lower = name.lower()

        if isinstance(m, dict) and m['compressed_size'] == 0 and not name.endswith('/'):
            # 跳过空文件
            continue

        # 顶层 Web 文件匹配
        for pat in KNOWN_PATTERNS:
            if pat.match(base):
                found['root_files'].append(name)
                break

        if 'settings' in lower and base.endswith('.js'):
            found['settings_js'].append(name)
        if 'game-defines' in lower and base.endswith('.js'):
            found['game_defines'].append(name)
        if 'cocos2d' in lower and base.endswith('.js'):
            found['cocos2d_core'].append(name)

        if 'launcher' in lower and not base.endswith(('.so', '.xml')):
            if 'HSDK' in name or 'settings' in name or base.endswith('.js') or base.endswith('.json') or base.endswith('.png') or '/import/' in lower:
                found['has_launcher'] = True
        if 'internal' in lower and not base.endswith('.so'):
            found['has_internal'] = True

    return found


def extract_all(zf_interface, found: dict, target_dir: Path):
    """执行提取 — 兼容 zipfile.ZipFile 和 RecoveredZipFile"""
    stats = {'files_extracted': 0, 'skipped': 0}
    members = found['_members_raw'] if '_members_raw' in found else []

    def get_filename(m):
        return m['filename'] if isinstance(m, dict) else m

    def read_member(m):
        if hasattr(zf_interface, 'open') and callable(zf_interface.open):
            name = get_filename(m)
            # zipfile.ZipFile.open 返回 file-like; RecoveredZipFile.open 返回 bytes
            result = zf_interface.open(name)
            if hasattr(result, 'read'):
                return result.read()
            return result
        return None

    # 1. 顶层 Web 文件
    if found['root_files']:
        print(f"\n📄 提取顶层 Web 文件 ({len(found['root_files'])} 个)...")
        for m in found['root_files']:
            basename = os.path.basename(get_filename(m))
            dest = target_dir / basename
            data = read_member(m)
            if data is None:
                print(f"   ⚠️ 跳过 {basename} (无法读取)")
                stats['skipped'] += 1
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with open(dest, 'wb') as f:
                f.write(data)
            stats['files_extracted'] += 1
            print(f"   ✅ {basename}")

    # 2. launcher bundle (完整目录提取)
    print(f"\n🚀 提取 launcher/internal bundles...")
    all_members = members or getattr(zf_interface, '_scan_get_members', lambda: [])()

    for m in (all_members if all_members else []):
        name = get_filename(m) if isinstance(m, dict) else m
        lower = name.lower()

        # 跳过空目录
        if name.endswith('/'):
            continue

        # 跳过非资源文件
        base = os.path.basename(name)
        if base.endswith(('.so', '.dex', '.class', '.jar', '.xml', '.arsc', '.png.fs')):
            continue

        # launcher 资源 → src/assets/launcher/
        if 'launcher' in lower:
            parts = Path(name).parts
            target_rel = None
            for i, p in enumerate(parts):
                if p == 'launcher':
                    target_rel = '/'.join(parts[i + 1:])
                    break
                if p == 'assets' and i + 1 < len(parts) and parts[i + 1] == 'launcher':
                    target_rel = '/'.join(parts[i + 2:])
                    break

            if target_rel:
                # 跳过我们自己添加的 multi-game / patch
                if 'multi-game' in target_rel or target_rel.endswith('patch.js'):
                    continue
                dest = target_dir / 'src' / 'assets' / 'launcher' / target_rel
                data = read_member(m)
                if data is None:
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                with open(dest, 'wb') as f:
                    f.write(data)
                stats['files_extracted'] += 1

        # internal 资源 → assets/internal/
        elif 'internal' in lower:
            parts = Path(name).parts
            target_rel = None
            for i, p in enumerate(parts):
                if p == 'internal':
                    target_rel = '/'.join(parts[i + 1:])
                    break
                if p == 'assets' and i + 1 < len(parts) and parts[i + 1] == 'internal':
                    target_rel = '/'.join(parts[i + 2:])
                    break

            if target_rel:
                dest = target_dir / 'assets' / 'internal' / target_rel
                data = read_member(m)
                if data is None:
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                with open(dest, 'wb') as f:
                    f.write(data)
                stats['files_extracted'] += 1

    # 3. game-defines / cocos2d-core 单独提取
    for key, dest_dir in [('game_defines', target_dir), ('cocos2d_core', target_dir)]:
        for m in found.get(key, []):
            name = get_filename(m) if isinstance(m, dict) else m
            basename = os.path.basename(name)
            dest = dest_dir / basename
            data = read_member(m)
            if data is None:
                continue
            with open(dest, 'wb') as f:
                f.write(data)
            stats['files_extracted'] += 1
            print(f"   ✅ {basename}")

    return stats


def update_version_strings(target_root: Path, manifest_version: str = None):
    """更新提取后文件里的版本号"""
    info = {}
    for f in target_root.glob('game-defines.*.js'):
        content = f.read_text(encoding='utf-8', errors='ignore')
        game_match = re.search(r"GAME_VERSION\s*=\s*['\"]([^'\"]+)['\"]", content)
        code_match = re.search(r"CODE_VERSION\s*=\s*['\"]([^'\"]+)['\"]", content)
        if game_match: info['old_game_version'] = game_match.group(1)
        if code_match: info['old_code_version'] = code_match.group(1)
        if manifest_version:
            content = re.sub(
                r"CODE_VERSION\s*=\s*['\"][^'\"]+['\"]",
                f"CODE_VERSION = '{manifest_version}'",
                content)
            content = re.sub(
                r"GAME_VERSION\s*=\s*['\"][^'\"]+['\"]",
                f"GAME_VERSION = '{manifest_version}'",
                content)
            f.write_text(content, encoding='utf-8')
            info['new_code_version'] = manifest_version
            info['new_game_version'] = manifest_version + '-auto'

    for f in target_root.glob('main.*.js'):
        content = f.read_text(encoding='utf-8', errors='ignore')
        if manifest_version:
            content = re.sub(
                r'version=[\d.]+-android',
                f'version={manifest_version}-android',
                content)
            f.write_text(content, encoding='utf-8')
            info['manifest_url_version'] = manifest_version
    return info


# ──────────────────────────────────────────────────────────────────────
# 主流程
# ──────────────────────────────────────────────────────────────────────

def main():
    if len(sys.argv) < 3:
        print("用法: python extract-game.py <APK文件路径> <目标目录> [manifest版本号]")
        sys.exit(1)

    apk_path = sys.argv[1]
    target_dir = Path(sys.argv[2])
    manifest_version = sys.argv[3] if len(sys.argv) > 3 else None

    if not os.path.exists(apk_path):
        print(f"❌ APK 文件不存在: {apk_path}")
        sys.exit(1)

    print(f"📦 解压 APK: {apk_path}")
    print(f"🎯 目标目录: {target_dir}")
    print(f"🔢 manifest 版本: {manifest_version or '(跳过自动更新版本号)'}")

    # ── 完整性检查 ──
    integrity = check_zip_integrity(apk_path)
    print(f"\n🔍 ZIP 完整性检查:")
    print(f"   zipfile 可打开: {'✅' if integrity['is_valid'] else '❌'}")
    print(f"   有 EOCD 签名:   {'✅' if integrity['has_eocd'] else '❌ (文件可能截断)'}")
    print(f"   Local File Headers: {integrity['total_lfh']} 个")

    target_dir.mkdir(parents=True, exist_ok=True)
    stats = {'files_extracted': 0, 'skipped': 0}
    web_launcher_found = False

    if integrity['is_valid']:
        # ── 标准模式: zipfile.ZipFile ──
        print(f"\n✅ 使用标准 zipfile 模式")
        with zipfile.ZipFile(apk_path, 'r') as zf:
            members = zf.namelist()
            found = find_game_resources([{'filename': m} for m in members])
            found['_members_raw'] = [{'filename': m} for m in members]

            print(f"\n📋 APK 资源扫描结果:")
            print(f"   顶层 Web 文件: {len(found['root_files'])} 个")
            print(f"   settings.js:   {len(found['settings_js'])} 个")
            print(f"   game-defines:  {len(found['game_defines'])} 个")
            print(f"   cocos2d-core:  {len(found['cocos2d_core'])} 个")
            print(f"   launcher:      {'✅' if found['has_launcher'] else '❌'}")
            print(f"   internal:      {'✅' if found['has_internal'] else '❌'}")

            if len(found['root_files']) > 0:
                web_launcher_found = True

            stats = extract_all(zf, found, target_dir)

    else:
        # ── 损坏恢复模式: 手动硬扫 LFH ──
        print(f"\n⚠️ ZIP 损坏,启用 Local File Header 硬扫恢复模式...")
        if integrity['warning']:
            print(f"   {integrity['warning']}")

        recovered = RecoveredZipFile(apk_path)
        print(f"   恢复到 {len(recovered.members)} 个文件")

        found = find_game_resources(recovered.members)
        found['_members_raw'] = recovered.members

        print(f"\n📋 资源扫描结果:")
        print(f"   顶层 Web 文件: {len(found['root_files'])} 个")
        print(f"   settings.js:   {len(found['settings_js'])} 个")
        print(f"   game-defines:  {len(found['game_defines'])} 个")
        print(f"   cocos2d-core:  {len(found['cocos2d_core'])} 个")
        print(f"   launcher:      {'✅' if found['has_launcher'] else '❌'}")
        print(f"   internal:      {'✅' if found['has_internal'] else '❌'}")

        if len(found['root_files']) > 0:
            web_launcher_found = True

        stats = extract_all(recovered, found, target_dir)

    # ── 关键检查: Web 启动器文件是否存在 ──
    if not web_launcher_found:
        print(f"\n{'='*60}")
        print(f"⚠️  警告: APK 里没找到 Web 启动器文件!")
        print(f"   (index.html, main.js, cocos2d-js-min.js, game-defines.js)")
        print(f"   这说明 APK 下载不完整,缺失了尾部 ~200MB")
        print(f"   请用其他渠道(浏览器直下 / TapTap 桌面版)重新下载完整 APK")
        print(f"   推荐大小: ~477MB (你当前: {os.path.getsize(apk_path)/1024/1024:.0f}MB)")
        print(f"{'='*60}")
        # 非致命错误,继续尝试提取资源 bundle,但退出码设为 1
        sys.exit(1)

    # ── 更新版本号 ──
    if manifest_version:
        info = update_version_strings(target_dir, manifest_version)
        print(f"\n🔧 版本号更新:")
        for k, v in info.items():
            print(f"   {k}: {v}")

    print(f"\n✅ 完成!共提取 {stats['files_extracted']} 个文件")


if __name__ == '__main__':
    main()
