"""Parts of a characterisation: kept one by one, made again only when their settings changed."""

import sys

import pytest
from characterise_support import EXAMPLE, SYNAPSE, VERSION, model
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.options import DEFAULTS, PARTS, parse_options, parse_parts, part_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore
from nestml_codium.model.characterise.suite import characterise
from nestml_codium.model.characterise.version import nestml_version


def test_the_parts_to_make_are_checked_and_come_in_the_order_they_are_made():
    assert parse_parts(None) == PARTS
    assert parse_parts(["fi", "psp"]) == ["psp", "fi"]
    assert parse_parts([]) == []
    for bad in ("fi", ["nope"], [1], {"fi": 1}):
        with pytest.raises(ValueError):
            parse_parts(bad)


def test_each_part_depends_on_its_own_settings_and_the_step_and_the_sweep_on_the_train_too():
    base = parse_options({})
    keys = {p: part_options(p, base).keys() for p in [*PARTS, "meta"]}
    assert set(keys["meta"]) == {"step"} and "step" in keys["fi"] and "step" in keys["psp"]
    assert "fi_max" in keys["fi"] and "fi_max" not in keys["pulse"] and "pulse_start" not in keys["fi"]
    assert {"train_rate", "train_weight", "train_seed"} <= set(
        keys["sweep"]
    )  # the weight and the seeds are the train's
    assert "train_duration" not in keys["sweep"] and "train_duration" in keys["train"]
    assert set(keys["psp"]) == {"step", "weight"}


def test_events_of_a_kept_part_make_the_part_again_as_it_was(tmp_path):
    from nestml_codium.model.characterise.events import events_of

    opts = parse_options({"fi_points": 3, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0})
    result = characterise(model(), opts)
    for part in ("psp", "train", "sweep", "pulse", "fi"):
        again = fresh()
        for event in events_of(part, result[part]):
            merge(again, event)
        assert again[part] == result[part], part


class Counting:
    """The runner with its worker counted: which parts each call of the worker was asked to make."""

    def __init__(self, runner):
        self.calls: list[list[str]] = []
        original = runner._events

        def counted(code, options, parts, state):
            self.calls.append(list(parts))
            return original(code, options, parts, state)

        runner._events = counted


@pytest.fixture(scope="module")
def parts_runner(tmp_path_factory):
    root = tmp_path_factory.mktemp("parts")
    runner = Characteriser(sys.executable, store=ResultStore(root / "runs"), generated=root / "generated")
    return runner, Counting(runner), EXAMPLE.read_text(encoding="utf-8")


QUICK = {"fi_points": 3, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0, "train_duration": 100.0}


def test_a_run_of_one_part_makes_that_part_only_and_the_others_are_served_as_they_were(parts_runner):
    runner, counted, code = parts_runner
    first = runner.run(code, QUICK)
    assert counted.calls[-1] == PARTS and first["fi"]["rates"][-1] is not None
    events = list(runner.stream(code, {**QUICK, "fi_points": 4}, ["fi"]))
    assert counted.calls[-1] == ["fi"]  # only the curve was made again
    parts = [e["part"] for e in events]
    assert "fi_plan" in parts and "fi_point" in parts
    assert not {"psp", "train", "sweep_plan", "pulse"} & set(parts)  # the others were not asked for
    assert parts[:3] == ["verdict", "meta", "notes"]  # the facts were served at once, from what was kept
    assert len(next(e["data"] for e in events if e["part"] == "fi_plan")["currents"]) > 3


def test_asking_for_all_after_one_setting_changed_makes_only_what_depends_on_it(parts_runner):
    runner, counted, code = parts_runner
    before = len(counted.calls)
    result = runner.run(code, {**QUICK, "pulse_amplitude": 400.0})  # all the parts, one setting changed
    assert counted.calls[before:] == [["pulse"]]  # the pulse only: the others are kept
    assert result["pulse"]["amplitude"] == 400.0 and result["psp"] and result["fi"]["rates"][-1] is not None


def test_a_train_setting_makes_the_train_the_mix_and_the_sweep_and_the_train_length_the_train_only(parts_runner):
    runner, counted, code = parts_runner
    before = len(counted.calls)
    runner.run(code, {**QUICK, "train_duration": 150.0})  # the sweep does not depend on it
    runner.run(code, {**QUICK, "train_rate": 150.0})  # the mix and the sweep take the weights of the train
    assert counted.calls[before:] == [["train"], ["train", "mix", "sweep"]]


def test_a_part_that_was_made_is_found_again_by_a_new_server_from_the_files(parts_runner, tmp_path):
    runner, _, code = parts_runner
    runner.run(code, {**QUICK, "pulse_amplitude": 400.0})  # made here, so that this test stands on its own
    store = runner._store
    again = Characteriser(
        "/nonexistent/python", nestml=VERSION, store=store, generated=None
    )  # no memory, no Python: only the files
    stored = again.stored(code, {**QUICK, "pulse_amplitude": 400.0})
    assert stored is not None and stored["cached"] is True and stored["pulse"]["amplitude"] == 400.0
    assert again.stored(code, {**QUICK, "pulse_amplitude": 123.0}) is None  # this one was never made


def test_the_generated_code_is_kept_so_that_a_run_of_one_part_does_not_wait_for_nestml(parts_runner):
    runner, _, code = parts_runner
    assert (runner._code.folder(code) / "characterise_out").is_dir() and (
        runner._code.folder(code) / "info.json"
    ).is_file()
    stages = [e["data"] for e in runner.stream(code, {**QUICK, "fi_points": 5}, ["fi"]) if e["part"] == "stage"]
    assert stages == ["simulating"]  # no "generating": the code was there


def test_only_the_generated_code_of_the_models_used_last_is_kept(tmp_path):
    runner = Characteriser(sys.executable, generated=tmp_path / "generated")
    for i in range(10):
        (tmp_path / "generated" / f"{i:02d}" / "x").mkdir(parents=True)
    runner._code.prune()
    assert len(list((tmp_path / "generated").iterdir())) == 8


def test_a_model_that_cannot_be_simulated_is_said_so_again_without_a_worker(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path / "runs"), generated=tmp_path / "generated")
    first = runner.run(SYNAPSE, QUICK)
    assert first["verdict"] == "cannot_simulate"
    runner._python = "/nonexistent/python"
    again = runner.run(SYNAPSE, {**QUICK, "fi_points": 7})  # any settings: the verdict is of the model
    assert again["verdict"] == "cannot_simulate" and again["detail"] == first["detail"]


def test_every_setting_belongs_to_some_part_or_a_change_of_it_would_not_make_anything_again():
    from nestml_codium.model.characterise.options import PART_KEYS

    used = {key for keys in PART_KEYS.values() for key in keys}
    # the time budgets decide how far a figure or a run gets, not what a figure holds: a part that was made whole is
    # right for any
    assert set(DEFAULTS) - {"part_budget", "run_budget"} <= used, sorted(set(DEFAULTS) - used)
    assert all(key in DEFAULTS for keys in PART_KEYS.values() for key in keys)  # and no key that is not a setting


# -- only the parts asked for: a figure that is closed is not made, and is not needed to say a result is kept -----


def test_a_result_is_kept_for_the_parts_asked_for_even_when_the_others_were_never_made(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path / "runs"), generated=tmp_path / "generated")
    code = EXAMPLE.read_text(encoding="utf-8")
    runner.run(code, QUICK, ["psp", "pulse"])  # only these two were made
    again = Characteriser("/nonexistent/python", nestml=VERSION, store=runner._store)
    assert again.stored(code, QUICK) is None  # not all the parts: the train was never made
    assert again.stored(code, QUICK, ["fi"]) is None
    some = again.stored(code, QUICK, ["psp", "pulse"])
    assert some is not None and some["psp"] and some["pulse"]["spikes"]
    assert some["train"] == [] and some["fi"] is None  # the parts that were not asked for are not there
    with pytest.raises(ValueError):
        again.stored(code, QUICK, ["nope"])


def test_the_stored_route_takes_the_parts_too(tmp_path):
    from nestml_codium.wiring import build_parts

    parts = build_parts(tmp_path)
    seen = []
    parts.core.characterise.stored = lambda code, options=None, wanted=None: seen.append(wanted) or None
    assert parts.core.characterisation_stored("model m:\n", {}, ["fi"]) is None
    assert parts.core.characterisation_stored("model m:\n", {}) is None
    assert seen == [["fi"], None]


def test_a_part_kept_in_a_file_belongs_to_the_version_of_nestml_that_made_it(tmp_path):
    code = EXAMPLE.read_text(encoding="utf-8")
    options = parse_options(None)
    old = Characteriser(sys.executable, store=ResultStore(tmp_path), nestml="9.0.0")
    new = Characteriser(sys.executable, store=ResultStore(tmp_path), nestml="9.0.1")
    assert old._parts.key("psp", code, options) != new._parts.key("psp", code, options)
    assert old._parts.key("verdict", code, options) != new._parts.key("verdict", code, options)
    assert old._parts.key("psp", code, options) == Characteriser(
        sys.executable, store=ResultStore(tmp_path), nestml="9.0.0"
    )._parts.key("psp", code, options)


def test_the_version_is_asked_of_the_interpreter_once_and_an_interpreter_that_cannot_say_is_unknown():
    assert nestml_version(sys.executable) not in ("", "?")
    assert nestml_version("/nonexistent/python") == "?"
