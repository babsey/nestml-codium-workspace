# Shortcuts for the checks. The work is done by packages/nestml-codium/scripts/check-all.sh (see its --help).
#
#   make check-all                  quick: lint, format, Python tests, UI checks, bundle freshness (about a minute)
#   make check-all ARGS=--e2e       also the browser tests;  ARGS=--matrix: NESTML 9.0.0 and 9.0.1 from built wheels;
#   make check-all ARGS=--all       everything

.PHONY: check-all
check-all:
	packages/nestml-codium/scripts/check-all.sh $(ARGS)
