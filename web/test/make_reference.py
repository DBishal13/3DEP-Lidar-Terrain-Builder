"""Writes test/ponding-reference.json from the original Python model.

    PYTHONPATH=<surge-exposure>/src python test/make_reference.py
"""
import json, pathlib
import numpy as np
from surge_exposure.data.ponding import prepare, simulate

rng = np.random.default_rng(7)
cases = []
for rows, cols, min_depth in [(30, 44, 0.0), (52, 37, 0.1), (60, 60, 0.0)]:
    y, x = np.mgrid[0:rows, 0:cols]
    z = 9 + np.sin(x / 5) + np.cos(y / 6) + 0.03 * x + rng.normal(0, 0.12, (rows, cols))
    if rows == 60:
        z[20:24, 30:36] = np.nan
    z = np.round(z, 4)
    st = prepare(z, 3.0, min_depth=min_depth)
    runs = []
    for rain, rc in [(0.02, 1.0), (0.25, 0.6), (0.9, 0.5), (20, 1.0)]:
        res = simulate(st, rain, rc)
        runs.append(dict(rain=rain, runoff=rc, off=res.outflow_off_grid, volume=res.rain_volume,
                         depth=np.round(res.depth, 6).ravel().tolist()))
    cases.append(dict(rows=rows, cols=cols, minDepth=min_depth, nDep=int(st.n_depressions),
                      z=[None if np.isnan(v) else float(v) for v in z.ravel()], runs=runs))
pathlib.Path(__file__).with_name("ponding-reference.json").write_text(json.dumps(cases))
