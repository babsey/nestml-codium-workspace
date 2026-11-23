import json

import pytest
from nestml_codium.model.spec import cli
from nestml_codium.model.spec.build import SpecError, fact_part, merge, parse_docs, run_generator
from nestml_codium.model.spec.generate import expand_units
from nestml_codium.model.spec.load import installed_version, load_spec, snapshot_path, validate_spec

DOCS = """> Source: https://example/doc.rst · nest/nestml v9.0.1

#### Predefined functions

| Name | Parameters | Description |
| --- | --- | --- |
| `min` | x, y | Returns the minimum. |
| `ghost` | x | Only the docs know it. |

#### Predefined variables and constants

| Name | Description |
| --- | --- |
| `pi` | pi (3.14159...) |
| `inf` | Floating point infinity |

#### Print function
"""
FACTS = {
    "nestml_version": "9.0.1",
    "lexicon": {
        "types": ["real"],
        "blocks": ["state"],
        "handlers": [],
        "keywords": ["inf", "kernel"],
        "decorators": ["@homogeneous"],
        "operators": ["+"],
        "literals": ["true", "false"],
    },
    "functions": {
        "min": {"params": ["T0", "T0"], "returns": "T0"},
        "pow": {"params": ["T0", "T1"], "returns": "T0"},
    },
    "variables": {"pi": {"type": "real"}, "t": {"type": "ms"}},
    "units": {
        "prefixes": {"si": ["m"]},
        "base": ["V"],
        "prefixed": {"V": "si"},
        "dimensions": {"V": "electrical potential"},
    },
}


def test_docs_tables_are_parsed():
    docs = parse_docs(DOCS)
    assert docs["ref"] == "v9.0.1"
    assert docs["functions"]["min"] == {"doc_params": "x, y", "description": "Returns the minimum."}
    assert set(docs["functions"]) == {"min", "ghost"} and set(docs["variables"]) == {"pi", "inf"}


def test_merge_lets_pynestml_win_and_records_every_difference():
    spec = merge(FACTS, parse_docs(DOCS))
    assert validate_spec(spec) == []
    assert spec["functions"]["min"]["documented"] and spec["functions"]["min"]["description"] == "Returns the minimum."
    assert spec["functions"]["pow"] == {"params": ["T0", "T1"], "returns": "T0", "documented": False}
    assert "ghost" not in spec["functions"]
    assert spec["descriptions"]["state"] and spec["descriptions"]["kernel"]
    found = spec["discrepancies"]
    assert found["words_without_description"] == ["@homogeneous"]
    assert found["functions_not_in_docs"] == ["pow"] and found["functions_only_in_docs"] == ["ghost"]
    assert found["variables_not_in_docs"] == ["t"] and found["variables_only_in_docs"] == ["inf"]


def test_without_docs_nothing_is_claimed_about_them():
    spec = merge(FACTS, None)
    assert spec["docs_ref"] is None and "functions_not_in_docs" not in spec["discrepancies"]
    assert all(f["documented"] is False for f in spec["functions"].values())


def test_fact_part_ignores_the_docs():
    with_docs, without = merge(FACTS, parse_docs(DOCS)), merge(FACTS, None)
    assert fact_part(with_docs) == fact_part(without)


@pytest.mark.parametrize(
    "mutate, message",
    [
        (lambda s: s.pop("units"), "missing section: units"),
        (lambda s: s["lexicon"].pop("types"), "lexicon.types"),
        (lambda s: s["functions"]["min"].pop("returns"), "function min"),
        (lambda s: s["variables"]["pi"].pop("type"), "variable pi"),
        (lambda s: s["units"].pop("base"), "units needs"),
    ],
)
def test_validate_spec_names_the_problem(mutate, message):
    spec = json.loads(json.dumps(merge(FACTS, parse_docs(DOCS))))
    mutate(spec)
    assert any(message in p for p in validate_spec(spec))
    assert validate_spec([]) == ["the spec must be an object"]


def test_units_expand_exactly():
    names = expand_units(FACTS["units"])
    assert names == {"V", "mV"}
    assert expand_units({**FACTS["units"], "prefixed": {"V": ["k"]}, "prefixes": {"si": ["m"]}}) == {"V", "kV"}


def test_load_spec_errors(tmp_path):
    with pytest.raises(ValueError, match="no spec snapshot for NESTML 1.2.3"):
        load_spec("1.2.3", tmp_path)
    snapshot_path("1.2.3", tmp_path).write_text('{"nestml_version": "1.2.3"}')
    with pytest.raises(ValueError, match="not a valid spec"):
        load_spec("1.2.3", tmp_path)


def test_generator_that_cannot_run_is_a_clear_error():
    with pytest.raises(SpecError, match="cannot run"):
        run_generator("/nonexistent/python")


# -- against the real NESTML and the committed snapshot -------------------------------------------------------------
def test_the_committed_snapshot_is_current(capsys):
    assert installed_version(), "NESTML is needed for the tests"
    assert cli.main(["--check"]) == 0, "run `uv run nestml-gen-spec` and commit the snapshot"
    assert "is current" in capsys.readouterr().out


def test_the_snapshot_says_what_is_known_today():
    spec = load_spec()
    assert spec["nestml_version"] == installed_version()
    assert "pow" in spec["functions"] and spec["functions"]["pow"]["documented"] is False
    assert spec["discrepancies"] == {
        "words_without_description": ["@heterogeneous", "@homogeneous"],
        "descriptions_for_unknown_words": [],
        "functions_not_in_docs": ["pow"],
        "functions_only_in_docs": [],
        "variables_not_in_docs": [],
        "variables_only_in_docs": ["inf"],  # the docs list inf as a variable; NESTML lexes it as a keyword
    }
    names = expand_units(spec["units"])
    assert {"mV", "uV", "µV", "Mohm", "pA", "ms", "Hz", "kg"} <= names and "min" not in names
    assert spec["lexicon"]["types"] == ["integer", "real", "string", "boolean", "void"]
