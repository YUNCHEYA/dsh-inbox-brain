#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Zotero 离线兜底查询。

Zotero 运行时直接读 zotero.sqlite 会 database is locked；这里先把库（含 -wal/-shm）
复制到插件目录下的 .zotero-lookup/，再在副本上查询，不影响正在运行的 Zotero。

用法:
  python zotero-lookup.py --query ViT --limit 10
输出: 单行 JSON（utf-8），字段 ok/source/items/error。
"""

import argparse
import json
import os
import re
import shutil
import sqlite3
import sys
import uuid

DEFAULT_DB = os.path.join(os.path.expanduser("~"), "Zotero", "zotero.sqlite")
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
CACHE = os.path.join(ROOT, ".zotero-lookup")
SKIP_TYPES = ("attachment", "note", "annotation")


def clone_db(src):
    os.makedirs(CACHE, exist_ok=True)
    dst = os.path.join(CACHE, f"zotero-{os.getpid()}-{uuid.uuid4().hex[:8]}.sqlite")
    shutil.copy2(src, dst)
    for suffix in ("-wal", "-shm"):
        side = src + suffix
        if os.path.exists(side):
            try:
                shutil.copy2(side, dst + suffix)
            except OSError:
                pass
    return dst


def value_of(conn, item_id, field):
    row = conn.execute(
        "SELECT v.value FROM itemData d "
        "JOIN fields f ON f.fieldID = d.fieldID "
        "JOIN itemDataValues v ON v.valueID = d.valueID "
        "WHERE d.itemID = ? AND f.fieldName = ?",
        (item_id, field),
    ).fetchone()
    return row[0] if row else None


def creators_of(conn, item_id):
    rows = conn.execute(
        "SELECT c.firstName, c.lastName, c.fieldMode FROM itemCreators ic "
        "JOIN creators c ON c.creatorID = ic.creatorID "
        "WHERE ic.itemID = ? ORDER BY ic.orderIndex",
        (item_id,),
    ).fetchall()
    names = []
    for first, last, mode in rows:
        if mode == 1 and last:
            names.append(last)
        elif last and first:
            names.append(f"{last} {first}")
        elif last:
            names.append(last)
        elif first:
            names.append(first)
    return names


def year_of(conn, item_id):
    raw = value_of(conn, item_id, "date") or ""
    match = re.search(r"(1[6-9]\d{2}|20\d{2})", raw)
    return match.group(1) if match else None


def search(db_path, query, limit):
    copied = None
    try:
        copied = clone_db(db_path)
        conn = sqlite3.connect(copied)
        source = "sqlite-copy"
    except Exception:
        # 极端情况：副本也拿不到，退回只读打开（可能漏 WAL 里最新的改动）
        conn = sqlite3.connect(f"file:{db_path}?mode=ro&immutable=1", uri=True)
        source = "sqlite-readonly"

    try:
        # 短查询（≤4 字符，如 ViT）会被 LIKE 当成子串，命中 activity/visit；加词边界过滤。
        wordy = len(query) <= 4 and bool(re.fullmatch(r"[A-Za-z0-9]+", query))
        pattern = re.compile(rf"(?<![A-Za-z0-9]){re.escape(query)}(?![A-Za-z0-9])", re.IGNORECASE)
        fetch_limit = max(1, limit) * 5 if wordy else max(1, limit)
        like = f"%{query}%"
        rows = conn.execute(
            "SELECT DISTINCT d.itemID FROM itemData d "
            "JOIN fields f ON f.fieldID = d.fieldID "
            "JOIN itemDataValues v ON v.valueID = d.valueID "
            "JOIN items i ON i.itemID = d.itemID "
            "JOIN itemTypes it ON it.itemTypeID = i.itemTypeID "
            "WHERE f.fieldName IN ('title', 'abstractNote') AND v.value LIKE ? "
            f"AND it.typeName NOT IN ({','.join('?' for _ in SKIP_TYPES)}) "
            "ORDER BY d.itemID DESC LIMIT ?",
            (like, *SKIP_TYPES, fetch_limit),
        ).fetchall()

        items = []
        for (item_id,) in rows:
            meta = conn.execute(
                "SELECT i.key, it.typeName FROM items i "
                "JOIN itemTypes it ON it.itemTypeID = i.itemTypeID WHERE i.itemID = ?",
                (item_id,),
            ).fetchone()
            if not meta:
                continue
            key, type_name = meta
            title = value_of(conn, item_id, "title")
            if wordy:
                abstract = value_of(conn, item_id, "abstractNote") or ""
                if not pattern.search(f"{title or ''}\n{abstract}"):
                    continue
            items.append(
                {
                    "key": key,
                    "title": value_of(conn, item_id, "title"),
                    "creators": creators_of(conn, item_id),
                    "year": year_of(conn, item_id),
                    "itemType": type_name,
                    "doi": value_of(conn, item_id, "DOI"),
                    "lastRead": None,
                }
            )
            if len(items) >= limit:
                break
    finally:
        conn.close()
        if copied:
            for path in (copied, copied + "-wal", copied + "-shm"):
                try:
                    os.remove(path)
                except OSError:
                    pass

    return {"ok": True, "source": source, "db": db_path, "total": len(items), "items": items}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", required=True)
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--db", default=DEFAULT_DB)
    args = parser.parse_args()

    if not os.path.exists(args.db):
        print(json.dumps({"ok": False, "error": f"database not found: {args.db}"}, ensure_ascii=False))
        return 1
    try:
        result = search(args.db, args.query, max(1, args.limit))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
