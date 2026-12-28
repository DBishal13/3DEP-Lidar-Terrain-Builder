"""Job configuration schema for the raw-lidar command line.

Jobs are plain JSON; :func:`JobConfig.from_dict` validates one before :mod:`pipeline.cli` runs anything.
"""

from __future__ import annotations

from dataclasses import dataclass, field

VALID_PRODUCTS = {"pointcloud", "dtm", "dsm", "hillshade", "slope", "aspect", "contours"}
VALID_DATASET_MODES = {"auto", "manual"}
VALID_UNITS = {"feet", "meters"}

RESOLUTION_PRESETS = {
    "full": 1.0,
    "high": 2.0,
    "mid": 5.0,
    "low": 10.0,
}


@dataclass
class JobConfig:
    aoi: dict
    name: str = "lidar_job"
    products: list[str] = field(default_factory=lambda: ["dtm"])
    pointcloud_resolution: float = 2.0
    dem_resolution: float = 1.0
    dem_resolution_units: str = "meters"
    dataset_mode: str = "auto"
    datasets: list[str] = field(default_factory=list)
    filter_noise: bool = True
    reclassify_ground: bool = False
    output_crs: int | None = None  # None = the local NAD83 UTM zone
    contour_intervals: list[float] = field(default_factory=lambda: [1, 5])
    contour_units: str = "feet"
    fill_voids: bool = True
    hillshade_azimuth: float = 315
    hillshade_altitude: float = 45
    hillshade_z_factor: float = 1
    output_dir: str = "output"

    @classmethod
    def from_dict(cls, data: dict) -> "JobConfig":
        data = dict(data)  # shallow copy, don't mutate caller's dict

        if not data.get("aoi"):
            raise ValueError("config.aoi (GeoJSON) is required")

        products = data.get("products") or ["dtm"]
        unknown = set(products) - VALID_PRODUCTS
        if unknown:
            raise ValueError(f"Unknown product(s): {sorted(unknown)}. Valid: {sorted(VALID_PRODUCTS)}")
        data["products"] = products

        dataset_mode = data.get("dataset_mode", "auto")
        if dataset_mode not in VALID_DATASET_MODES:
            raise ValueError(f"dataset_mode must be one of {sorted(VALID_DATASET_MODES)}")
        if dataset_mode == "manual" and not data.get("datasets"):
            raise ValueError("dataset_mode is 'manual' but no datasets were specified")

        contour_units = data.get("contour_units", "feet")
        if contour_units not in VALID_UNITS:
            raise ValueError(f"contour_units must be one of {sorted(VALID_UNITS)}")

        dem_resolution_units = data.get("dem_resolution_units", "meters")
        if dem_resolution_units not in VALID_UNITS:
            raise ValueError(f"dem_resolution_units must be one of {sorted(VALID_UNITS)}")

        if data.get("output_crs") is not None:
            from .geometry import metres_per_unit

            metres_per_unit(data["output_crs"])  # rejects lon/lat and Web Mercator

        known_fields = {f for f in cls.__dataclass_fields__}
        filtered = {k: v for k, v in data.items() if k in known_fields}
        return cls(**filtered)

    def to_dict(self) -> dict:
        return {
            "aoi": self.aoi,
            "name": self.name,
            "products": self.products,
            "pointcloud_resolution": self.pointcloud_resolution,
            "dem_resolution": self.dem_resolution,
            "dem_resolution_units": self.dem_resolution_units,
            "dataset_mode": self.dataset_mode,
            "datasets": self.datasets,
            "filter_noise": self.filter_noise,
            "reclassify_ground": self.reclassify_ground,
            "output_crs": self.output_crs,
            "contour_intervals": self.contour_intervals,
            "contour_units": self.contour_units,
            "fill_voids": self.fill_voids,
            "hillshade_azimuth": self.hillshade_azimuth,
            "hillshade_altitude": self.hillshade_altitude,
            "hillshade_z_factor": self.hillshade_z_factor,
            "output_dir": self.output_dir,
        }
