import re

import pytest
from nestml_codium.core.findings import has_errors
from nestml_codium.model.spec import completions
from nestml_codium.model.spec.completions import complete, hover
from nestml_codium.model.spec.load import load_best_spec
from nestml_codium.model.validate.checker import check_code

SPEC = load_best_spec()
NOT_FUNCTIONS = ("sqrt", "log")  # look predefined but NESTML 9 does not resolve them


def model(update: str = "        x = 1.0\n", state: str = "") -> str:
    return f"model m:\n    state:\n        x real = 1.0\n{state}    update:\n{update}"


def unresolved(names) -> set[str]:
    """The names NESTML cannot resolve when each is called once (wrong arguments are other findings)."""
    findings = check_code(model("".join(f"        x = {n}(x)\n" for n in names)))
    return {m.group(1) for f in findings if f.code == "SYMBOL_NOT_RESOLVED" and (m := re.search(r'"(\w+)"', f.message))}


def offered(kind: str) -> list[str]:
    return [i["label"] for i in completions._tables()[0] if i["type"] == kind]


def test_every_offered_function_is_known_to_nestml():
    assert set(offered("function")) == set(SPEC["functions"])
    assert unresolved(offered("function")) == set()


def test_functions_nestml_does_not_have_are_not_offered():
    assert unresolved(NOT_FUNCTIONS) == set(NOT_FUNCTIONS)  # the check can see an unknown name
    for name in NOT_FUNCTIONS:
        assert name not in offered("function") and name not in [i["label"] for i in complete(name)]
        assert hover(name) is None


def test_pow_is_offered_although_the_docs_do_not_list_it():
    assert [i["detail"] for i in complete("pow") if i["label"] == "pow"] == ["pow(T0, T1)"]
    assert "not in its docs" in hover("pow")


def test_function_details_are_the_signature_and_hover_adds_the_docs():
    detail = {i["label"]: i["detail"] for i in complete("min") if i["type"] == "function"}
    assert detail == {"min": "min(x, y)"}
    assert hover("min").startswith("`min(x, y)`: Returns the minimum of x and y")
    assert all("\n" not in hover(n) for n in offered("function"))


def test_predefined_variables_resolve_and_are_offered():
    names = offered("variable")
    assert names == ["e", "pi", "t"]
    findings = check_code(model("".join(f"        x = {n}\n" for n in names)))
    assert not [f for f in findings if f.code == "SYMBOL_NOT_RESOLVED"]
    assert hover("t") == "t ms: The current simulation time (read only)"
    assert [i["label"] for i in complete("pi")] == ["pi"]


def test_every_offered_unit_is_a_unit_of_nestml():
    units = offered("unit")
    assert {"s", "ms", "mV", "uV", "pA", "nS", "Hz", "kg", "ohm", "Mohm", "pF"} <= set(units)
    state = "".join(f"        v{i} {u} = 1 {u}\n" for i, u in enumerate(units))
    assert not has_errors(check_code(model(state=state)))


def test_units_are_case_sensitive_and_the_exact_name_comes_first():
    assert [i["label"] for i in complete("mV")] == ["mV"]
    assert "MV" in [i["label"] for i in complete("MV")] and "mV" not in [i["label"] for i in complete("MV")]
    assert complete("s")[0]["label"] == "s"
    assert complete("e")[0]["label"] == "e"
    assert len(complete("")) == 50  # the limit still applies


def test_keywords_blocks_and_types_come_from_the_spec():
    labels = {i["label"]: i for i in complete("")} | {
        i["label"]: i for p in ("st", "re", "tr", "in", "ou") for i in complete(p)
    }
    assert labels["state"]["type"] == "keyword" and "state" in hover("state")
    assert hover("true") == "Boolean literal." and hover("update").startswith("`update:`")
    assert [i["type"] for i in complete("integer")] == ["type"] and hover("integer") is None
    assert hover("@homogeneous") is None and hover("zzz") is None


def test_a_newer_nestml_without_a_snapshot_uses_the_newest_shipped(monkeypatch):
    from nestml_codium.model.spec import load

    newest = max(load.DATA_DIR.glob("nestml-*.json"), key=lambda p: load._version_key(p.stem.removeprefix("nestml-")))
    monkeypatch.setattr(load, "installed_version", lambda: "99.0.0")
    assert load.load_best_spec()["nestml_version"] == newest.stem.removeprefix("nestml-")


def test_the_highlighter_vocabulary_comes_from_the_same_spec_and_unit_list():
    vocabulary = completions.vocabulary()
    assert vocabulary["nestml_version"] == SPEC["nestml_version"]
    assert vocabulary["types"] == SPEC["lexicon"]["types"]
    assert set(SPEC["lexicon"]["blocks"] + SPEC["lexicon"]["handlers"]) == set(vocabulary["blocks"])
    assert set(vocabulary["keywords"]) == set(SPEC["lexicon"]["keywords"])
    assert set(vocabulary["units"]) == set(offered("unit"))  # what completion offers is what is coloured
    assert vocabulary["atoms"] == ["true", "True", "false", "False"]  # NESTML's lexer accepts both spellings
    assert [i["label"] for i in complete("tr")] == ["true"]  # but only the written one is suggested


def test_types_keep_only_those_kinds_before_the_cap():
    assert {i["type"] for i in complete("m", types=["unit"])} == {"unit"}
    assert {i["type"] for i in complete("m", types=["type", "unit"])} == {"unit"}  # no type starts with m
    assert {i["type"] for i in complete("s", types=["type", "unit"])} == {"type", "unit"}  # string, s, ms...
    assert [i["label"] for i in complete("", limit=3, types=["type"])] == ["integer", "real", "string"]
    assert complete("m", types=[]) == []
    # the cap counts what is kept: the units are not cut off by the keywords and functions before them
    assert len(complete("", types=["unit"])) == 50 and {i["type"] for i in complete("", types=["unit"])} == {"unit"}


@pytest.mark.parametrize("bad", ["unit", ["nonsense"], ["unit", 3]])
def test_types_must_be_a_list_of_known_kinds(bad):
    with pytest.raises(ValueError, match="types must be a list of"):
        complete("m", types=bad)


def test_a_unit_says_what_it_measures_and_how_a_prefix_relates_to_its_base():
    assert hover("V") == "`V`: a unit of electrical potential"
    assert hover("mV") == "`mV` = 10^-3 V: a unit of electrical potential"
    assert hover("uV") == "`uV` = 10^-6 V: a unit of electrical potential"
    assert hover("kg") == "`kg` = 10^3 g: a unit of mass"
    assert hover("Mohm").startswith("`Mohm` = 10^6 ohm: a unit of electrical")
    assert hover("J") == "`J`: a unit of energy, torque, work"  # the spec's "energy/torque/work"


def test_every_offered_unit_has_a_one_line_tooltip_and_a_name_with_another_meaning_keeps_it():
    for unit in offered("unit"):
        text = hover(unit)
        assert text and text.startswith(f"`{unit}`") and "\n" not in text and "a unit of" in text, unit
    assert hover("AU") is None  # a unit NESTML knows but completion does not offer
    assert hover("min").startswith("`min(x, y)`")  # the function, not the unit `min` of minutes
    assert hover("state").startswith("`state:`")
