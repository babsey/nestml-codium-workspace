import re
from pathlib import Path

import pytest
from nestml_codium.knowledge.completions import FUNCTIONS, VARIABLES, complete, hover
from nestml_codium.library.fetch_docs import default_docs_dir
from nestml_codium.validate.checker import check_code

NOT_FUNCTIONS = ("sqrt", "log")  # look predefined but NESTML 9 does not resolve them


def unresolved(names) -> set[str]:
    """The names NESTML cannot resolve when each is called once (wrong arguments are other findings)."""
    calls = "".join(f"        x = {n}(x)\n" for n in names)
    findings = check_code(f"model m:\n    state:\n        x real = 1.0\n    update:\n{calls}")
    return {m.group(1) for f in findings if f.code == "SYMBOL_NOT_RESOLVED" and (m := re.search(r'"(\w+)"', f.message))}


def test_every_listed_function_is_known_to_nestml():
    assert unresolved(FUNCTIONS) == set()


def test_functions_nestml_does_not_have_are_not_offered():
    assert unresolved(NOT_FUNCTIONS) == set(NOT_FUNCTIONS)  # the check can see an unknown name
    for name in NOT_FUNCTIONS:
        assert name not in FUNCTIONS and name not in [i["label"] for i in complete(name)] and hover(name) is None


def test_predefined_variables_resolve_and_are_offered():
    calls = "".join(f"        x = {n}\n" for n in VARIABLES)
    findings = check_code(f"model m:\n    state:\n        x real = 1.0\n    update:\n{calls}")
    assert not [f for f in findings if f.code == "SYMBOL_NOT_RESOLVED"]
    types = {n: [i["type"] for i in complete(n) if i["label"] == n] for n in VARIABLES}
    assert types == {"t": ["variable"], "e": ["constant"], "pi": ["constant"]}
    assert all(hover(n) for n in VARIABLES)
    assert [i["label"] for i in complete("pi")] == ["pi"]


def test_descriptions_are_single_lines_with_the_signature():
    for name, text in FUNCTIONS.items():
        assert text.startswith(f"`{name}(") and "\n" not in text


def documented_functions() -> set[str]:
    section = (default_docs_dir() / "functions.md").read_text(encoding="utf-8")
    table = section.split("#### Predefined functions")[1].split("####")[0]
    return set(re.findall(r"^\| `(\w+)` \|", table, re.M))


@pytest.mark.skipif(not Path(default_docs_dir(), "functions.md").is_file(), reason="run nestml-fetch-docs first")
def test_list_matches_the_fetched_function_docs():
    documented = documented_functions()
    assert documented, "the docs have no function table: did the heading or the table format change?"
    assert set(FUNCTIONS) == documented


@pytest.mark.skipif(not Path(default_docs_dir(), "functions.md").is_file(), reason="run nestml-fetch-docs first")
def test_variables_match_the_fetched_docs():
    text = (default_docs_dir() / "functions.md").read_text(encoding="utf-8")
    table = text.split("#### Predefined variables and constants")[1].split("####")[0]
    documented = set(re.findall(r"^\| `(\w+)` \|", table, re.M))
    assert documented == set(VARIABLES) | {"inf"}  # inf is offered as a keyword
