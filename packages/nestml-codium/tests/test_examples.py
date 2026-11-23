from pathlib import Path

import pytest
from nestml_codium.core.findings import has_errors
from nestml_codium.model.validate.checker import check_code

EXAMPLES = sorted((Path(__file__).parents[3] / "examples").glob("*.nestml"))


def test_examples_exist():
    assert EXAMPLES, "expected at least one example in examples/"


@pytest.mark.parametrize("path", EXAMPLES, ids=lambda p: p.name)
def test_example_validates_cleanly(path):
    findings = check_code(path.read_text(encoding="utf-8"))
    assert not has_errors(findings), [f.to_dict() for f in findings]
    assert findings == [], "examples must also be free of warnings (e.g. silent unit factors)"
