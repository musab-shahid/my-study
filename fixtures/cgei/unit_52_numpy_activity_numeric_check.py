#!/usr/bin/env python3
"""Numerical regression checks for the CGEI Unit 5.2 NumPy lab examples."""
from __future__ import annotations

import numpy as np

baseline = np.array([
    [24.0, 25.0, 26.0],
    [24.5, 25.5, 26.5],
])
time_offset = np.array([0.0, 1.0])[:, None, None]
temperature = baseline[None, :, :] + time_offset

assert temperature.shape == (2, 2, 3)
assert np.allclose(
    temperature.mean(axis=0),
    np.array([[24.5, 25.5, 26.5], [25.0, 26.0, 27.0]]),
)

observations = temperature.copy()
observations[0, 0, 1] = np.nan
observations[1, 1, 2] = -9999.0
valid = np.isfinite(observations) & (observations != -9999.0)
clean = np.where(valid, observations, np.nan)

assert np.array_equal(
    valid.sum(axis=0),
    np.array([[2, 1, 2], [2, 2, 1]]),
)
assert np.allclose(
    np.nanmean(clean, axis=0),
    np.array([[24.5, 26.0, 26.5], [25.0, 26.0, 26.5]]),
)

rain_mm = np.array([
    [12.0, 0.0],
    [np.nan, 18.0],
    [-9999.0, 7.0],
    [4.0, np.nan],
])
rain_valid = np.isfinite(rain_mm) & (rain_mm != -9999.0)
rain_clean = np.where(rain_valid, rain_mm, np.nan)
assert np.array_equal(rain_valid.sum(axis=0), np.array([2, 3]))
assert np.allclose(np.nanmean(rain_clean, axis=0), np.array([8.0, 25.0 / 3.0]))
assert rain_valid[0, 1]  # zero rainfall is valid, not missing

first = np.random.default_rng(seed=52).normal(0.0, 0.2, size=temperature.shape)
second = np.random.default_rng(seed=52).normal(0.0, 0.2, size=temperature.shape)
assert np.array_equal(first, second)

print("Unit 5.2 NumPy activity numeric checks passed (shape, axis, mask, counts, means, transfer, seed).")
