import json

import pytest
from nestml_codium.model.spec import cli
from nestml_codium.model.spec.build import SpecError, fact_part, merge, parse_docs, run_generator
from nestml_codium.model.spec.generate import expand_units
from nestml_codium.model.spec.load import (
    DATA_DIR,
    available_versions,
    default_specs_dir,
    installed_version,
    load_best_spec,
    load_spec,
    snapshot_path,
    validate_spec,
)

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
    assert cli.main(["--shipped", "--check"]) == 0, "run `uv run nestml-gen-spec --shipped` and commit the snapshot"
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


# -- where the generated spec is stored: the user's folder, then the shipped snapshots -------------------------------
def shipped(version=None):
    return json.loads(snapshot_path(version or installed_version(), DATA_DIR).read_text(encoding="utf-8"))


def put(folder, spec):
    folder.mkdir(parents=True, exist_ok=True)
    snapshot_path(spec["nestml_version"], folder).write_text(json.dumps(spec), encoding="utf-8")


def test_the_default_folder_is_model_specs_in_the_data_home(monkeypatch, tmp_path):
    monkeypatch.delenv("NESTML_SPECS_DIR")
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))
    assert default_specs_dir() == tmp_path / "xdg" / "nestml" / "model_specs"
    monkeypatch.delenv("XDG_DATA_HOME")
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    assert default_specs_dir() == tmp_path / "home" / ".local" / "share" / "nestml" / "model_specs"
    monkeypatch.setenv("NESTML_SPECS_DIR", str(tmp_path / "mine"))
    assert default_specs_dir() == tmp_path / "mine"


def test_the_tests_never_see_the_real_home_folder(tmp_path):
    assert default_specs_dir() != tmp_path and "nestml-specs-" in str(default_specs_dir())  # see conftest.py


def test_gen_spec_writes_to_the_user_folder_and_checks_it(monkeypatch, tmp_path, capsys):
    where = tmp_path / "model_specs"
    monkeypatch.setenv("NESTML_SPECS_DIR", str(where))
    assert cli.main(["--check", "--docs", str(tmp_path / "no-docs")]) == 1  # nothing written yet
    assert "is missing" in capsys.readouterr().err
    assert cli.main(["--docs", str(tmp_path / "no-docs")]) == 0
    written = snapshot_path(installed_version(), where)
    assert str(written) in capsys.readouterr().out and written.is_file()
    assert validate_spec(json.loads(written.read_text(encoding="utf-8"))) == []
    assert cli.main(["--check", "--docs", str(tmp_path / "no-docs")]) == 0
    assert shipped() == json.loads(
        snapshot_path(installed_version(), DATA_DIR).read_text(encoding="utf-8")
    )  # untouched


def test_the_user_folder_wins_over_the_shipped_snapshot(monkeypatch, tmp_path):
    monkeypatch.setenv("NESTML_SPECS_DIR", str(tmp_path))
    assert load_spec()["docs_ref"] == shipped()["docs_ref"]
    put(tmp_path, {**shipped(), "docs_ref": "from-the-user-folder"})
    assert load_spec()["docs_ref"] == "from-the-user-folder" and load_best_spec()["docs_ref"] == "from-the-user-folder"
    assert load_spec(data_dir=DATA_DIR)["docs_ref"] != "from-the-user-folder"  # an explicit folder is the only one used


def test_a_broken_user_file_does_not_take_the_editor_down(monkeypatch, tmp_path):
    monkeypatch.setenv("NESTML_SPECS_DIR", str(tmp_path))
    snapshot_path(installed_version(), tmp_path).write_text("{not json", encoding="utf-8")
    assert load_spec()["nestml_version"] == installed_version()
    snapshot_path("77.0.0", tmp_path).write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="not a valid spec"):
        load_spec("77.0.0")  # nothing else has this version: the problem is reported


def test_a_newer_version_in_the_user_folder_is_what_a_newer_nestml_gets(monkeypatch, tmp_path):
    from nestml_codium.model.spec import load

    monkeypatch.setenv("NESTML_SPECS_DIR", str(tmp_path))
    put(tmp_path, {**shipped(), "nestml_version": "99.1.0", "docs_ref": "v99.1.0"})
    monkeypatch.setattr(load, "installed_version", lambda: "98.0.0")
    assert available_versions()[0] == "99.1.0" and {"9.0.0", "9.0.1"} <= set(available_versions())
    assert load_best_spec()["docs_ref"] == "v99.1.0"
