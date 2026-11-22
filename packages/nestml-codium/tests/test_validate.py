import pytest
from nestml_codium.core.findings import has_errors
from nestml_codium.validate.checker import check_code
from nestml_codium.validate.worker import unit_factor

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


# A spike port carries the unit 1/s. "* ms" makes NESTML silently scale the jump by 0.001 (it only logs an
# info message).
SILENT_FACTOR = (
    "model m:\n    state:\n        V_m mV = -70 mV\n    input:\n        spikes <- spike\n"
    "    onReceive(spikes):\n        V_m += spikes * 1 mV * ms\n"
)


def test_a_silent_unit_scale_factor_is_reported_as_a_warning():
    findings = check_code(SILENT_FACTOR)
    assert [f.severity for f in findings] == ["warning"]
    finding = findings[0]
    assert finding.code == "IMPLICIT_UNIT_FACTOR" and finding.line == 7 and "0.001" in finding.message
    assert not has_errors(findings)


def test_matching_units_give_no_warning():
    assert check_code(SILENT_FACTOR.replace("1 mV * ms", "1 mV * s")) == []


def test_unit_factor_is_read_from_the_message_and_only_for_magnitude_conversions():
    assert unit_factor("Implicit magnitude conversion from mV to mV ms / s with factor 0.001 ") == 0.001
    assert unit_factor("Implicit magnitude conversion from pA to pA buffer with factor 1.0 ") == 1.0
    assert unit_factor("Implicit magnitude conversion from pA to mV uS with factor 1000.0000000000001 ") == (
        pytest.approx(1000)
    )
    assert unit_factor('Implicit casting from (compatible) type "mV nS" to "pA".') is None
    assert unit_factor('Implicit casting from (compatible) type "integer" to "real".') is None
    assert unit_factor("") is None
