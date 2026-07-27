"""Find which USGS 3DEP EPT lidar collection(s) cover a given AOI.

Ports the dataset-selection logic from ``notebooks/Generate_DEM_AOI.ipynb``
into a reusable, testable form. Fixes two bugs present in the original
notebook cell:

* ``geometries_StatePlane`` was referenced but never defined (only GCS and
  EPSG:3857 geometries existed) -- intersection is now always computed in a
  single, explicit projected CRS.
* the boundary GeoJSON was fetched with ``verify=False`` (TLS verification
  disabled) -- this now verifies by default.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

import requests
from shapely.geometry.base import BaseGeometry
from shapely.geometry import Polygon

from .geometry import WEB_MERCATOR_EPSG, WGS84_EPSG, reproject_geom

RESOURCES_URL = (
    "https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson"
)

YEAR_RE = re.compile(r"(\d{4})")


@dataclass
class DatasetCandidate:
    name: str
    url: str
    year: Optional[int]
    num_points: int
    geometry_gcs: BaseGeometry
    geometry_projected: BaseGeometry

    def estimated_points_in_aoi(self, aoi_projected: BaseGeometry) -> int:
        """Rough point-count estimate for the AOI, scaled by area overlap."""
        if self.geometry_projected.area == 0:
            return 0
        overlap = self.geometry_projected.intersection(aoi_projected).area
        return int((overlap / self.geometry_projected.area) * self.num_points)

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "url": self.url,
            "year": self.year,
            "num_points": self.num_points,
        }


def extract_year_from_url(url: str) -> Optional[int]:
    match = YEAR_RE.search(url)
    return int(match.group(1)) if match else None


def fetch_3dep_boundaries(url: str = RESOURCES_URL, timeout: int = 60) -> list[DatasetCandidate]:
    """Download the USGS 3DEP EPT boundary index and return it as a list of
    :class:`DatasetCandidate` (geometries in EPSG:4326).
    """
    response = requests.get(url, timeout=timeout)
    response.raise_for_status()
    geojson = response.json()
    return _candidates_from_geojson(geojson)


def _candidates_from_geojson(geojson: dict) -> list[DatasetCandidate]:
    from shapely.geometry import shape

    candidates = []
    for feature in geojson.get("features", []):
        props = feature.get("properties", {})
        name = props.get("name")
        url = props.get("url", "")
        num_points = int(props.get("count", 0) or 0)
        geom_gcs = shape(feature["geometry"])
        geom_projected = reproject_geom(geom_gcs, WGS84_EPSG, WEB_MERCATOR_EPSG)
        candidates.append(
            DatasetCandidate(
                name=name,
                url=url,
                year=extract_year_from_url(url),
                num_points=num_points,
                geometry_gcs=geom_gcs,
                geometry_projected=geom_projected,
            )
        )
    return candidates


def find_intersecting_datasets(
    candidates: list[DatasetCandidate],
    aoi_projected: BaseGeometry,
    mode: str = "latest_coverage",
) -> tuple[list[DatasetCandidate], bool]:
    """Select the 3DEP dataset(s) that cover ``aoi_projected``.

    ``mode``:
      * ``"latest_coverage"`` (default) -- prefer the most recent flight(s)
        that, together, fully cover the AOI. Mirrors the original notebook's
        "single vendor/flight, most recent" intent.
      * ``"all"`` -- return every dataset that intersects the AOI at all,
        regardless of year.

    Returns ``(selected_candidates, fully_covered)``.
    """
    intersecting = [c for c in candidates if c.geometry_projected.intersects(aoi_projected)]

    if mode == "all":
        return intersecting, _covers(intersecting, aoi_projected)

    if mode != "latest_coverage":
        raise ValueError(f"Unknown mode: {mode!r}")

    dated = [c for c in intersecting if c.year is not None]
    dated.sort(key=lambda c: c.year, reverse=True)

    selected: list[DatasetCandidate] = []
    covered = Polygon()
    for candidate in dated:
        if covered.covers(aoi_projected):
            break
        covered = covered.union(candidate.geometry_projected)
        selected.append(candidate)

    return selected, covered.covers(aoi_projected)


def _covers(candidates: list[DatasetCandidate], aoi_projected: BaseGeometry) -> bool:
    covered = Polygon()
    for c in candidates:
        covered = covered.union(c.geometry_projected)
    return covered.covers(aoi_projected)
