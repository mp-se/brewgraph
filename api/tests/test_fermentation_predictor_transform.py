# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
"""The predictor undoes the log transform the model was trained with."""

from datetime import datetime, timedelta
from types import SimpleNamespace

import numpy as np
import pytest

from core.ml.fermentation_completion_predictor import FermentationCompletionPredictor


def _history(hours):
    """Three readings spanning *hours*."""
    now = datetime(2026, 1, 10, 12, 0)
    return [
        (now - timedelta(hours=hours), 1.050, 19.0),
        (now - timedelta(hours=hours / 2), 1.035, 19.5),
        (now, 1.025, 19.5),
    ]


def _predict(predictor, hours=48):
    """Run a prediction for a mid-fermentation batch."""
    return predictor.predict(
        history=_history(hours), current_gravity=1.025, current_temp=19.5,
        start_gravity=1.050, plateau_gravity=1.010, hours_elapsed=float(hours),
        yeast_temp_min=15.0, yeast_temp_max=22.0,
        yeast_attenuation_min=72.0, yeast_attenuation_max=80.0,
    )


@pytest.fixture(name="predictor")
def predictor_fixture():
    """A predictor with the bundled assets."""
    return FermentationCompletionPredictor()


def _with(predictor, raw, metadata):
    """Predict with a stub model returning *raw* and the given metadata."""
    predictor.model = SimpleNamespace(predict=lambda _features: np.array([raw]))
    predictor.metadata = metadata
    return _predict(predictor)


def test_log_transformed_output_is_converted_to_hours(predictor):
    """A log1p(100) model output with the flag set is 100 hours."""
    assert _with(predictor, np.log1p(100.0), {"log_transformation": True}) == pytest.approx(100.0)


@pytest.mark.parametrize("metadata", [{}, {"log_transformation": False}, None])
def test_raw_output_passes_through_without_the_flag(predictor, metadata):
    """Without the flag the model output is already hours."""
    assert _with(predictor, 42.0, metadata) == pytest.approx(42.0)


@pytest.mark.parametrize("flag", [True, False])
def test_negative_result_clamps_to_zero(predictor, flag):
    """A negative estimate is reported as zero hours."""
    assert _with(predictor, -5.0, {"log_transformation": flag}) == 0.0


def test_bundled_model_predicts_plausible_hours_for_mid_fermentation(predictor):
    """The shipped model, mid fermentation, no longer lands in the 0-5 h range."""
    assert predictor.metadata.get("log_transformation") is True
    hours = _predict(predictor)
    assert hours is not None
    assert hours > 5.0
