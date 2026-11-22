import threading

import pytest
from nestml_codium.core.workspace import ConflictError, Workspace


def test_save_creates_new_versions_and_never_overwrites(tmp_path):
    ws = Workspace(tmp_path)
    assert ws.save("iaf", "model a:\n").version == 1
    assert ws.save("iaf", "model b:\n").version == 2
    assert ws.versions("iaf") == [1, 2]
    assert ws.read("iaf", 1)[1] == "model a:\n"
    assert ws.read("iaf")[0] == 2


def test_stale_base_is_refused_with_diff(tmp_path):
    ws = Workspace(tmp_path)
    ws.save("iaf", "model a:\n")
    ws.save("iaf", "model b:\n")
    with pytest.raises(ConflictError) as err:
        ws.save("iaf", "model c:\n", base_version=1)
    assert "model b" in err.value.diff


@pytest.mark.parametrize("bad", ["", "../x", "a/b", "1abc", "a b", "x" * 65])
def test_invalid_ids_rejected(tmp_path, bad):
    with pytest.raises(ValueError):
        Workspace(tmp_path).save(bad, "model a:\n")


def test_oversized_code_rejected(tmp_path):
    with pytest.raises(ValueError):
        Workspace(tmp_path).save("iaf", "x" * 1_000_001)


def test_unknown_model_and_version(tmp_path):
    ws = Workspace(tmp_path)
    with pytest.raises(ValueError):
        ws.read("nope")
    ws.save("iaf", "model a:\n")
    with pytest.raises(ValueError):
        ws.read("iaf", 9)


def test_list_models(tmp_path):
    ws = Workspace(tmp_path)
    ws.save("b", "x")
    ws.save("a", "x")
    ws.save("a", "y")
    assert ws.list_models() == [{"id": "a", "latest": 2}, {"id": "b", "latest": 1}]


def stale_first_read(ws, monkeypatch, first):
    """Make the first versions() call return `first`, as if another process saved right after we looked."""
    real, calls = ws.versions, []

    def versions(model_id):
        calls.append(1)
        return first if len(calls) == 1 else real(model_id)

    monkeypatch.setattr(ws, "versions", versions)


def test_taken_version_number_is_retried_when_there_is_no_base(tmp_path, monkeypatch):
    ws = Workspace(tmp_path)
    ws.save("iaf", "other\n")  # v1, written by someone else
    stale_first_read(ws, monkeypatch, first=[])  # we looked before they finished
    saved = ws.save("iaf", "mine\n")
    assert saved.version == 2
    assert ws.read("iaf", 1)[1] == "other\n" and ws.read("iaf", 2)[1] == "mine\n"


def test_lost_race_with_a_base_version_is_a_conflict_not_a_crash(tmp_path, monkeypatch):
    ws = Workspace(tmp_path)
    ws.save("iaf", "v1\n")
    ws.save("iaf", "v2 by someone else\n")
    stale_first_read(ws, monkeypatch, first=[1])  # we edited v1; v2 appeared after we looked
    with pytest.raises(ConflictError) as err:
        ws.save("iaf", "mine\n", base_version=1)
    assert "v2 by someone else" in err.value.diff
    assert ws.versions("iaf") == [1, 2]  # nothing of ours was written


def run_threads(n, fn):
    barrier, results = threading.Barrier(n), []

    def worker(i):
        barrier.wait()  # start together to provoke the race
        try:
            results.append(fn(i))
        except Exception as exc:  # noqa: BLE001 (the test reports whatever escaped)
            results.append(f"escaped: {type(exc).__name__}: {exc}")

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


def test_many_concurrent_saves_without_base_all_succeed_with_distinct_versions(tmp_path):
    ws = Workspace(tmp_path)
    results = run_threads(8, lambda i: ws.save("iaf", f"model m{i}:\n").version)
    assert sorted(results) == list(range(1, 9))
    assert {ws.read("iaf", v)[1] for v in range(1, 9)} == {f"model m{i}:\n" for i in range(8)}
    assert not list(tmp_path.rglob(".part-*"))  # no temp files left behind


def test_concurrent_saves_from_the_same_base_let_exactly_one_win(tmp_path):
    ws = Workspace(tmp_path)
    ws.save("iaf", "base\n")

    def attempt(i):
        edit = f"edit {i}\n"  # not inline: backslashes inside f-string expressions are invalid before Python 3.12
        try:
            return f"ok v{ws.save('iaf', edit, base_version=1).version}"
        except ConflictError:
            return "conflict"

    results = run_threads(8, attempt)
    assert results.count("ok v2") == 1 and results.count("conflict") == 7, results
    assert ws.versions("iaf") == [1, 2]


def test_a_version_file_never_appears_empty_or_partial(tmp_path):
    ws = Workspace(tmp_path)
    big = "# line\n" * 20000
    saved = ws.save("iaf", big)
    assert saved.path.read_text() == big  # complete as soon as it is visible under its final name
