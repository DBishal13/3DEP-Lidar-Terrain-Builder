import math

from pipeline.geometry import (
    aoi_to_gcs_and_projected,
    estimate_utm_epsg,
    load_aoi_from_geojson,
    reproject_geom,
    transform_wkt,
)

SQUARE_GEOJSON = {
    "type": "Polygon",
    "coordinates": [[[-105.1, 40.0], [-105.0, 40.0], [-105.0, 40.1], [-105.1, 40.1], [-105.1, 40.0]]],
}

FEATURE_COLLECTION = {
    "type": "FeatureCollection",
    "features": [
        {"type": "Feature", "properties": {}, "geometry": SQUARE_GEOJSON},
    ],
}


def test_load_aoi_from_bare_geometry():
    geom = load_aoi_from_geojson(SQUARE_GEOJSON)
    assert geom.is_valid
    assert geom.bounds == (-105.1, 40.0, -105.0, 40.1)


def test_load_aoi_from_feature_collection():
    geom = load_aoi_from_geojson(FEATURE_COLLECTION)
    assert geom.is_valid
    assert geom.area > 0


def test_reproject_geom_identity_when_same_crs():
    geom = load_aoi_from_geojson(SQUARE_GEOJSON)
    same = reproject_geom(geom, 4326, 4326)
    assert same.equals(geom)


def test_aoi_to_gcs_and_projected_web_mercator():
    gcs, projected = aoi_to_gcs_and_projected(SQUARE_GEOJSON, target_epsg=3857)
    assert gcs.bounds == (-105.1, 40.0, -105.0, 40.1)
    # Web Mercator coordinates are in meters, so they should be much larger in
    # magnitude than the WGS84 degree coordinates.
    assert abs(projected.bounds[0]) > 1000


def test_transform_wkt_roundtrip():
    geom = load_aoi_from_geojson(SQUARE_GEOJSON)
    wkt_3857 = transform_wkt(geom.wkt, target_epsg=3857, source_epsg=4326)
    wkt_back = transform_wkt(wkt_3857, target_epsg=4326, source_epsg=3857)
    from shapely import wkt as shapely_wkt

    roundtripped = shapely_wkt.loads(wkt_back)
    assert math.isclose(roundtripped.bounds[0], geom.bounds[0], abs_tol=1e-6)


def test_estimate_utm_epsg_northern_hemisphere():
    # Boulder, CO -> UTM zone 13N
    assert estimate_utm_epsg(-105.27, 40.02) == 32613


def test_estimate_utm_epsg_southern_hemisphere():
    assert estimate_utm_epsg(151.2, -33.9) == 32756
