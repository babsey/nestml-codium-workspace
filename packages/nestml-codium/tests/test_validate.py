import pytest
from nestml_codium.core.findings import has_errors
from nestml_codium.validate.checker import check_code

GOOD = "model m:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m += 1 mV\n"


def test_valid_model_has_no_findings():
    assert check_code(GOOD) == []


def test_syntax_error_has_line_and_column():
    findings = check_code(GOOD.replace("V_m +=", "V_m +"))
    assert has_errors(findings)
    assert (findings[0].line, findings[0].code) == (5, "NML_SYNTAX")


def test_unresolved_symbol():
    findings = check_code(GOOD.replace("V_m += 1 mV", "V_m = zzz"))
    assert any(f.code == "SYMBOL_NOT_RESOLVED" and f.line == 5 for f in findings)


def test_non_string_rejected():
    with pytest.raises(ValueError):
        check_code(123)  # type: ignore[arg-type]
