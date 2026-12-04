"""One run of the worker process: start it, send the request, read its events as they come, and say why it ended
(split from ``runner.py``). Closing the generator, or the timer running out, stops the worker and its process group."""

from __future__ import annotations

import json
import subprocess
import threading
from collections.abc import Iterator

from nestml_codium.model.characterise.run_stream import kill, verdict


def worker_events(python: str, request: dict, limit: float, state: dict, retried: bool = False) -> Iterator[dict]:
    """The events of one worker process for *request*, and ``end`` when it finished by itself. A worker that dies on
    a signal before it said anything is started once more. *limit* is in seconds."""
    if state.get("cancelled"):
        return
    try:
        proc = subprocess.Popen(
            [python, "-m", "nestml_codium.model.characterise.worker"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            start_new_session=True,
        )
    except OSError as exc:
        yield verdict("internal", f"cannot start {python}: {exc}")
        return
    state["proc"] = proc  # so that cancel() can stop it from another thread
    errors: list[str] = []
    timed_out = threading.Event()

    def drain() -> None:  # a full stderr pipe would stop the worker
        for line in proc.stderr:  # type: ignore[union-attr]
            if line.strip():
                errors.append(line.strip())
                del errors[:-20]

    def expire() -> None:
        timed_out.set()
        kill(proc)

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    timer = threading.Timer(limit, expire)
    timer.daemon = True
    timer.start()
    seen = 0  # events that are parts of the result
    try:
        assert proc.stdin is not None and proc.stdout is not None
        try:
            proc.stdin.write(json.dumps(request))
            proc.stdin.close()
        except OSError:
            pass  # the worker is gone: its exit says why
        for line in proc.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue  # not an event: whatever else got onto stdout
            if event.get("part") not in ("stage", None):
                seen += 1
            yield event
        proc.wait()
        reader.join(timeout=2)  # what the worker said last is read before the verdict is made of it
        if timed_out.is_set():
            yield verdict("timeout", f"the simulation did not finish within {limit:.0f} s")
        elif proc.returncode is not None and proc.returncode < 0:  # a native crash, not the model
            if seen == 0 and not retried:
                yield from worker_events(python, request, limit, state, retried=True)
                return
            yield verdict("internal", f"the simulation was killed by signal {-proc.returncode}")
        elif proc.returncode != 0:
            yield verdict("internal", errors[-1] if errors else f"the simulation exited with status {proc.returncode}")
        else:
            yield {"part": "end"}
    finally:
        timer.cancel()
        if proc.poll() is None:  # closed early, or an error: nobody wants the rest
            kill(proc)
        proc.wait()
        for pipe in (proc.stdout, proc.stderr):
            if pipe is not None:
                pipe.close()
