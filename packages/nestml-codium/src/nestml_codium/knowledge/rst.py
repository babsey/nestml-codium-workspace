"""Small reStructuredText -> Markdown converter for NEST/NESTML docs.

Handles what these docs use: section titles, ``literals``, math, notes, code
blocks, simple tables, links and common roles. Unknown directives are dropped
(their indented body is kept).
"""

import csv
import re

_UNDERLINE = re.compile(r"^([=\-~^\"'`#*+.:_])\1{2,}\s*$")
_BORDER = re.compile(r"^=+(\s+=+)+\s*$")
_DIRECTIVE = re.compile(r"^(\s*)\.\.\s+([\w-]+)::\s*(.*)$")
_OPTION = re.compile(r"^\s*:[\w-]+:(\s|$)")
_ADMONITIONS = {"note", "warning", "seealso", "tip", "important", "hint", "caution"}
_DROP_WITH_BODY = {
    "toctree",
    "only",
    "ifconfig",
    "raw",
    "include",
    "figure",
    "image",
    "versionadded",
}


def inline(text: str) -> str:
    text = re.sub(r":math:`([^`]*)`", r"$\1$", text)
    text = re.sub(
        r":(?:doc|ref|class|func|meth|py:\w+|cite|numref|term|abbr):`[.~]?([^`<]*?)\s*<[^`]*>`",
        r"\1",
        text,
    )
    text = re.sub(r":(?:doc|ref|class|func|meth|py:\w+|cite|numref|term|abbr):`[.~]?([^`]*)`", r"\1", text)
    text = re.sub(r"`([^`<]+?)\s*<(https?://[^>]+)>`_{1,2}", r"[\1](\2)", text)
    text = re.sub(r"`([^`<]+?)\s*<[^>`]+>`_{1,2}", r"\1", text)
    text = re.sub(r"``([^`]+)``", r"`\1`", text)
    text = re.sub(r"(\[[\w.-]+\])_", r"\1", text)
    text = re.sub(r"\|br\|", " ", text)
    return text


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _block(lines: list[str], i: int, base: int) -> tuple[list[str], int]:
    """Collect indented block (blank lines allowed) deeper than *base*."""
    body: list[str] = []
    while i < len(lines) and (not lines[i].strip() or _indent(lines[i]) > base):
        body.append(lines[i])
        i += 1
    while body and not body[-1].strip():
        body.pop()
    return body, i


def _dedent(body: list[str]) -> list[str]:
    nonblank = [_indent(b) for b in body if b.strip()]
    cut = min(nonblank) if nonblank else 0
    return [b[cut:] if b.strip() else "" for b in body]


def _trim(body: list[str]) -> list[str]:
    """Drop leading blank lines (a block's blank separator line is not part of its content)."""
    start = next((i for i, b in enumerate(body) if b.strip()), len(body))
    return body[start:]


def _table(lines: list[str], i: int) -> tuple[list[str], int]:
    cols = [m.start() for m in re.finditer(r"=+", lines[i])]
    rows: list[list[str]] = []
    borders = 1
    i += 1
    while i < len(lines):
        line = lines[i]
        i += 1
        if _BORDER.match(line.strip()):
            borders += 1
            if i >= len(lines) or not lines[i].strip():
                break  # closing border: followed by a blank line or end of text
        elif line.strip():
            cells = []
            for n, s in enumerate(cols):
                end = None if n == len(cols) - 1 else cols[n + 1]
                cells.append(inline(line[s:end].strip()).replace("|", "\\|"))
            rows.append(cells)
    if not rows:
        return [], i
    if borders < 3:  # headerless table: markdown still needs a (blank) header row
        rows.insert(0, [""] * len(cols))
    out = ["| " + " | ".join(rows[0]) + " |", "|" + "|".join(" --- " for _ in cols) + "|"]
    out += ["| " + " | ".join(r) + " |" for r in rows[1:]]
    return out + [""], i


def _md_row(cells: list[str]) -> str:
    return "| " + " | ".join(inline(c.strip()).replace("|", "\\|") for c in cells) + " |"


def _csv_table(arg: str, body: list[str]) -> list[str]:
    """``.. csv-table::`` -> Markdown table; the ``:header:`` option gives the column titles."""
    options = {}
    rows = []
    for line in body:
        opt = re.match(r"^\s*:([\w-]+):\s*(.*)$", line)
        if opt:
            options[opt.group(1)] = opt.group(2)
        elif line.strip():
            rows.append(line.strip())
    parsed = list(csv.reader(rows, skipinitialspace=True))
    header = next(csv.reader([options["header"]], skipinitialspace=True), []) if "header" in options else []
    width = max([len(header), *(len(r) for r in parsed)], default=0)
    if not width:
        return []
    pad = lambda r: [*r, *[""] * (width - len(r))]  # noqa: E731
    out = [f"**{inline(arg)}**", ""] if arg else []
    out += [_md_row(pad(header)), "|" + "|".join(" --- " for _ in range(width)) + "|"]
    return out + [_md_row(pad(r)) for r in parsed] + [""]


def _list_table(arg: str, body: list[str]) -> list[str]:
    """``.. list-table::`` (``* - cell`` rows, ``- cell`` columns) -> Markdown table; ``:header-rows:`` is honoured."""
    header_rows = 0
    rows: list[list[str]] = []
    for line in body:
        opt = re.match(r"^\s*:([\w-]+):\s*(.*)$", line)
        if opt:
            if opt.group(1) == "header-rows" and opt.group(2).strip().isdigit():
                header_rows = int(opt.group(2))
        elif re.match(r"^\*\s+-(\s|$)", line):
            rows.append([line[line.index("-") + 1 :].strip()])
        elif rows and re.match(r"^\s+-(\s|$)", line):
            rows[-1].append(line.strip()[1:].strip())
        elif rows and line.strip():
            rows[-1][-1] = f"{rows[-1][-1]} {line.strip()}".strip()
    width = max((len(r) for r in rows), default=0)
    if not width:
        return []
    pad = lambda r: [*r, *[""] * (width - len(r))]  # noqa: E731
    header = pad(rows[0]) if header_rows else [""] * width
    rest = rows[header_rows:] if header_rows else rows
    out = [f"**{inline(arg)}**", ""] if arg else []
    out += [_md_row(header), "|" + "|".join(" --- " for _ in range(width)) + "|"]
    return out + [_md_row(pad(r)) for r in rest] + [""]


def rst_to_md(text: str, base_level: int = 1) -> str:
    lines = text.expandtabs(4).splitlines()
    out: list[str] = []
    levels: dict[str, int] = {}
    i = 0
    while i < len(lines):
        line = lines[i]
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        if _BORDER.match(line.strip()):
            table, i = _table(lines, i)
            out += table
            continue
        if (
            line.strip()
            and not line.startswith(" ")
            and _UNDERLINE.match(nxt)
            and len(nxt.strip()) >= len(line.strip())
        ):
            char = nxt.strip()[0]
            level = levels.setdefault(char, len(levels) + base_level)
            out += [f"{'#' * min(level, 6)} {inline(line.strip())}", ""]
            i += 2
            continue
        m = _DIRECTIVE.match(line)
        if m:
            base, name, arg = len(m.group(1)), m.group(2), m.group(3).strip()
            body, i = _block(lines, i + 1, base)
            body = _dedent(body)
            if name == "csv-table":
                out += _csv_table(arg, body)
                continue
            if name == "list-table":
                out += _list_table(arg, body)
                continue
            body = [b for b in body if not _OPTION.match(b)]
            if name == "math":
                eq = ([arg] if arg else []) + [b for b in body if b.strip()]
                out += ["$$", *eq, "$$", ""]
            elif name in ("code-block", "code", "sourcecode"):
                out += [f"```{arg}", *_trim(body), "```", ""]
            elif name in _ADMONITIONS:
                first = ([arg] if arg else []) + body
                while first and not first[0].strip():
                    first.pop(0)
                out += [f"> **{name.capitalize()}:** " + inline(first[0].strip()) if first else ">"]
                out += ["> " + inline(b) if b else ">" for b in first[1:]] + [""]
            elif name in _DROP_WITH_BODY:
                pass
            else:
                out += [inline(b) for b in body] + [""]
            continue
        if re.match(r"^\s*\.\. (_[^:]+:|\|)", line) or re.match(r"^\s*\.\.\s*$", line):
            i += 1
            continue
        fn = re.match(r"^\.\. (\[[^\]]+\])\s*(.*)$", line)
        if fn:
            out.append(f"{fn.group(1)} {inline(fn.group(2))}")
            i += 1
            continue
        if line.rstrip().endswith("::") and not line.strip().startswith(".."):
            body, j = _block(lines, i + 1, _indent(line))
            if body:
                head = line.rstrip()[:-2].rstrip()
                out += ([inline(head)] if head else []) + [
                    "",
                    "```",
                    *_trim(_dedent(body)),
                    "```",
                    "",
                ]
                i = j
                continue
        out.append(inline(line))
        i += 1
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip() + "\n"
