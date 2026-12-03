"""The characterisation of a model: how the neuron behaves, as the figures on the NESTML model pages show it.

NESTML's model documentation ends each neuron with three figures: the synaptic response (one spike in), the response
to a current pulse, and the f-I curve. The same three are computed here for the model text on the screen, by running the
code that NESTML's pure-Python target generates (no NEST, no compiler).

- ``options.py``: the settings, checked and limited.
- ``experiments.py``, ``train.py``, ``suite.py``: the experiments (synaptic response, spike train, pulse, f-I curve) on
  any object that behaves like the generated neuron (testable without NESTML), and all of them for one model.
- ``worker.py``: the one-shot process that generates the code and runs the experiments.
- ``runner.py``: starts that process, with a timeout and a cache.
"""
