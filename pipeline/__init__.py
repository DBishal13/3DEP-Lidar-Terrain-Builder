"""Reusable USGS 3DEP lidar-to-terrain-product pipeline.

This package factors out the logic from the notebooks in ``notebooks/`` into
importable, testable functions so it can be driven either from a notebook,
a CLI (``python -m pipeline.cli``) or your own scripts. The browser app in
``web/`` does not depend on it.
"""
