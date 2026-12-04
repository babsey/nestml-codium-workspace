"""A neuron made with a parameter set from the start: the state and the internals that depend on it follow."""

from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.pinned import construct, write_parameters
from nestml_codium.model.characterise.screen import changed


class Generated:
    """The shape of NESTML's Python code: the constructor assigns the parameters, then works out the rest."""

    class Parameters_:
        pass

    class State_:
        pass

    def __init__(self, timestep: float) -> None:
        self.P_ = self.Parameters_()
        self.S_ = self.State_()
        self.P_.E_L = -70.0
        self.P_.V_reset = self.P_.E_L  # a parameter that is worked out from another
        self.P_.tau_m = 10.0
        self.S_.V_m = self.P_.E_L
        self.recompute_internal_variables(timestep)

    def recompute_internal_variables(self, timestep: float) -> None:
        self.decay = 1.0 - timestep / self.P_.tau_m


def test_the_state_and_the_parameters_worked_out_from_a_parameter_follow_it():
    neuron = construct(Generated, 0.1, {"E_L": -60.0})
    assert neuron.P_.E_L == -60.0
    assert neuron.S_.V_m == -60.0  # the state it starts from
    assert neuron.P_.V_reset == -60.0  # a parameter that is E_L in the model
    assert construct(Generated, 0.1, {}).S_.V_m == -70.0


def test_the_internal_variables_are_made_from_the_value_and_a_neuron_that_is_made_again_is_not_pinned():
    neuron = construct(Generated, 0.1, {"tau_m": 20.0})
    assert neuron.decay == 1.0 - 0.1 / 20.0
    neuron.P_.tau_m = 5.0  # a parameter set later is the caller's
    assert neuron.P_.tau_m == 5.0
    assert Generated(0.1).P_.tau_m == 10.0  # the class itself is not changed


def test_a_value_the_constructor_does_not_assign_is_written_afterwards_and_a_class_without_parameters_is_written_to():
    neuron = construct(Generated, 0.1, {"extra": 3.0})
    assert neuron.P_.extra == 3.0

    class Plain:
        def __init__(self, step: float) -> None:
            self.P_ = type("P", (), {"tau_m": 10.0})()
            self.decay = 0.0

        def recompute_internal_variables(self, step: float) -> None:
            self.decay = step / self.P_.tau_m

    plain = construct(Plain, 0.1, {"tau_m": 50.0})
    assert plain.P_.tau_m == 50.0 and plain.decay == 0.1 / 50.0


def test_changed_makes_a_neuron_with_the_values_from_the_start_and_keeps_an_earlier_one():
    model = Model(
        make=lambda step: Generated(step), name="g", build=lambda step, values: construct(Generated, step, values)
    )
    both = changed(changed(model, "E_L", -55.0), "tau_m", 20.0)
    neuron = both.make(0.1)
    assert (neuron.S_.V_m, neuron.P_.tau_m) == (-55.0, 20.0)
    assert model.make(0.1).S_.V_m == -70.0  # the model itself is not changed


def test_a_model_without_a_build_gets_the_value_written_into_the_neuron():
    model = Model(make=lambda step: Generated(step), name="g")
    neuron = changed(model, "tau_m", 20.0).make(0.1)
    assert neuron.P_.tau_m == 20.0 and neuron.decay == 1.0 - 0.1 / 20.0
    other = Generated(0.1)
    write_parameters(other, {"E_L": -60.0}, 0.1)
    assert other.S_.V_m == -70.0  # this way the state keeps its value
