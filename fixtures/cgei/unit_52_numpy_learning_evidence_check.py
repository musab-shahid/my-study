#!/usr/bin/env python3
"""Acceptance checks for the existing Unit 5.2 NumPy learning objective.

These tests intentionally fail until the NumPy activity elicits evidence for
all parts of its existing objective. They do not change quiz scoring or IDs.
"""
from __future__ import annotations

from pathlib import Path

SOURCE = Path("src/data/cgei/data-science/topics-data-science.ts").read_text(
    encoding="utf-8"
)


def object_for_id(source: str, identifier: str) -> str:
    marker = f'id: "{identifier}"'
    start = source.index(marker)
    end = source.index("\n  },", start)
    return source[start:end]


activity = object_for_id(SOURCE, "cgei-ds-a-52-numpy")
assessment = object_for_id(SOURCE, "cgei-ds-assess-52-arrays")
lesson = object_for_id(SOURCE, "cgei-ds-lesson-5-2-2")

# Preserve the canonical learning-objective and activity/assessment links.
assert "cgei-ds-o-52-arrays" in activity
assert "cgei-ds-a-52-numpy" in assessment
assert "cgei-ds-q-52-003" in assessment
assert "cgei-ds-q-52-004" in assessment
assert "cgei-ds-q-52-013" in assessment
assert "cgei-ds-q-52-010" not in assessment

# The existing objective explicitly includes seeded randomness. Learners need
# to demonstrate it, not merely read about it in the lesson.
activity_text = activity.lower()
assert "seed" in activity_text and (
    "reproduc" in activity_text or "repeat" in activity_text
), "NumPy activity must require an explicit-seed reproducibility demonstration"

# The objective is an application outcome; the activity must end in an
# independent unfamiliar environmental-data task, not only guided practice.
assert "transfer" in activity_text or "unfamiliar" in activity_text, (
    "NumPy activity must require independent transfer to an unfamiliar dataset"
)

# Keep seeded Generator instruction in the canonical lesson itself.
assert "default_rng" in lesson
assert "seed" in lesson.lower()

print("NumPy learning-evidence contract: OK")
