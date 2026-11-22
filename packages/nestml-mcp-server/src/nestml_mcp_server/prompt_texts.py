"""Prompt texts (no SDK import so they are easy to test)."""

from __future__ import annotations


def write_neuron_text(description: str) -> str:
    return (
        "Write a NESTML neuron model for the following description:\n\n"
        f"{description.strip()}\n\n"
        "Steps: use search_syntax for unfamiliar keywords, draft the model, run check_code and fix every "
        "error until `ok` is true, then save_model it and call edit_model so the user can review it."
    )


def debug_model_text(model_id: str, error: str) -> str:
    extra = f"\n\nThe user reports this error:\n{error.strip()}" if error.strip() else ""
    return (
        f"Debug the NESTML model `{model_id}`. Read it with get_model, run validate_model, fix the findings "
        f"(line and column are given), and save the fix as a new version with base_version set.{extra}"
    )
