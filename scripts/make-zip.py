#!/usr/bin/env python3
"""
跨平台安全地打包目录为 zip：
- 中文文件名写入 UTF-8 标记（Windows / macOS / Linux 解压不乱码）
- 保留可执行权限（.app 启动器、内置 node、.command、.sh）
- 保留符号链接（node_modules/.bin）
- 跳过 .DS_Store

用法：python3 scripts/make-zip.py <源目录> <目标.zip>
"""
import os
import shutil
import stat
import sys
import time
import zipfile


def zip_time(mtime):
    t = time.localtime(mtime)
    return (
        max(1980, t.tm_year),
        t.tm_mon,
        t.tm_mday,
        t.tm_hour,
        t.tm_min,
        t.tm_sec,
    )


def mark_utf8(info, name):
    try:
        name.encode("ascii")
    except UnicodeEncodeError:
        info.flag_bits |= 0x800
    return info


def add_path(zf, path, arcname):
    st = os.lstat(path)
    if stat.S_ISLNK(st.st_mode):
        info = zipfile.ZipInfo(arcname, zip_time(st.st_mtime))
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        info.compress_type = zipfile.ZIP_STORED
        mark_utf8(info, arcname)
        zf.writestr(info, os.readlink(path).encode("utf-8"))
        return

    if stat.S_ISDIR(st.st_mode):
        arc = arcname if arcname.endswith("/") else arcname + "/"
        info = zipfile.ZipInfo(arc, zip_time(st.st_mtime))
        info.create_system = 3
        info.external_attr = (stat.S_IFDIR | 0o755) << 16
        info.compress_type = zipfile.ZIP_STORED
        mark_utf8(info, arc)
        zf.writestr(info, b"")
        for name in sorted(os.listdir(path)):
            if name == ".DS_Store":
                continue
            add_path(zf, os.path.join(path, name), arc + name)
        return

    if stat.S_ISREG(st.st_mode):
        info = zipfile.ZipInfo(arcname, zip_time(st.st_mtime))
        info.create_system = 3
        info.external_attr = (st.st_mode & 0xFFFF) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        mark_utf8(info, arcname)
        with open(path, "rb") as src, zf.open(info, "w", force_zip64=True) as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)
        return


def main():
    if len(sys.argv) != 3:
        print("用法：python3 scripts/make-zip.py <源目录> <目标.zip>", file=sys.stderr)
        sys.exit(2)
    src_dir = os.path.abspath(sys.argv[1])
    out_zip = os.path.abspath(sys.argv[2])
    if not os.path.isdir(src_dir):
        print(f"源目录不存在：{src_dir}", file=sys.stderr)
        sys.exit(1)

    top_name = os.path.basename(src_dir.rstrip("/"))
    if os.path.exists(out_zip):
        os.remove(out_zip)
    os.makedirs(os.path.dirname(out_zip), exist_ok=True)

    count = 0
    with zipfile.ZipFile(
        out_zip,
        mode="w",
        compression=zipfile.ZIP_DEFLATED,
        allowZip64=True,
        compresslevel=6,
    ) as zf:
        before = len(zf.infolist())
        add_path(zf, src_dir, top_name)
        count = len(zf.infolist()) - before
    size_mb = os.path.getsize(out_zip) / (1024 * 1024)
    print(f"已打包 {count} 个条目 → {out_zip}（{size_mb:.1f} MB）")


if __name__ == "__main__":
    main()