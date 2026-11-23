import pytest
from nestml_codium.core.findings import has_errors
from nestml_codium.model.validate.checker import check_code
from nestml_codium.model.validate.worker import findings_from_log, unit_factor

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


class _Named:  # stands in for pynestml's LoggingLevel / MessageCode enums, which only need a .name here
    def __init__(self, name):
        self.name = name


class _Position:  # stands in for ASTSourceLocation
    def __init__(self, line, column):
        self.line, self.column = line, column

    def is_predefined_source_position(self):
        return False

    def is_added_source_position(self):
        return False

    def get_start_line(self):
        return self.line

    def get_start_column(self):
        return self.column


def test_findings_are_read_from_the_log_mapping_that_every_nestml_version_provides():
    # Logger.get_log() is a map id -> (artifact, node, level, code, position, message) in NESTML 8.2 through 9.x.
    # (Logger.get_messages() with no arguments returned that same map in 8.2 but a list of tuples later.)
    factor = "Implicit magnitude conversion from mV to mV ms / s with factor 0.001 "
    log = {
        0: ("a.nestml", None, _Named("ERROR"), None, _Position(3, 4), "boom"),
        1: ("a.nestml", None, _Named("INFO"), None, None, "just information"),
        2: ("a.nestml", None, _Named("INFO"), _Named("IMPLICIT_CAST"), _Position(5, 0), factor),
        3: ("a.nestml", None, _Named("WARNING"), _Named("SOME_WARNING"), None, "careful"),
        4: ("a.nestml", None, _Named("ERROR"), None, _Position(3, 4), "boom"),  # an exact duplicate
    }
    found = findings_from_log(log)
    assert [(f["severity"], f["code"], f["line"], f["column"]) for f in found] == [
        ("error", "NML_SYNTAX", 3, 4),
        ("warning", "IMPLICIT_UNIT_FACTOR", 5, 0),
        ("warning", "SOME_WARNING", None, None),
    ]
    assert "0.001" in found[1]["message"]
