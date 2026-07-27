from shapely.geometry import box

from pipeline.dataset_lookup import DatasetCandidate, extract_year_from_url, find_intersecting_datasets


def make_candidate(name, year, bounds, num_points=1000):
    geom = box(*bounds)
    return DatasetCandidate(
        name=name,
        url=f"https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{name}/ept.json" if year is None else
        f"https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{name}_{year}/ept.json",
        year=year,
        num_points=num_points,
        geometry_gcs=geom,
        geometry_projected=geom,
    )


def test_extract_year_from_url():
    assert extract_year_from_url("https://example.com/CO_Boulder_2019/ept.json") == 2019
    assert extract_year_from_url("https://example.com/no-year-here/ept.json") is None


def test_find_intersecting_prefers_most_recent_full_coverage():
    aoi = box(0, 0, 10, 10)
    old = make_candidate("old_flight", 2015, (0, 0, 10, 10))
    new = make_candidate("new_flight", 2022, (0, 0, 10, 10))

    selected, covered = find_intersecting_datasets([old, new], aoi, mode="latest_coverage")

    assert covered is True
    assert [c.name for c in selected] == ["new_flight"]


def test_find_intersecting_falls_back_to_older_when_newest_is_partial():
    aoi = box(0, 0, 10, 10)
    partial_new = make_candidate("partial_new", 2022, (0, 0, 5, 10))
    full_old = make_candidate("full_old", 2015, (0, 0, 10, 10))

    selected, covered = find_intersecting_datasets([partial_new, full_old], aoi, mode="latest_coverage")

    assert covered is True
    names = [c.name for c in selected]
    assert "partial_new" in names
    assert "full_old" in names


def test_find_intersecting_reports_incomplete_coverage():
    aoi = box(0, 0, 10, 10)
    partial = make_candidate("partial", 2020, (0, 0, 3, 10))

    selected, covered = find_intersecting_datasets([partial], aoi, mode="latest_coverage")

    assert covered is False
    assert len(selected) == 1


def test_find_intersecting_excludes_non_overlapping_datasets():
    aoi = box(0, 0, 10, 10)
    far_away = make_candidate("far_away", 2020, (100, 100, 110, 110))

    selected, covered = find_intersecting_datasets([far_away], aoi, mode="latest_coverage")

    assert selected == []
    assert covered is False


def test_mode_all_ignores_year_ordering():
    aoi = box(0, 0, 10, 10)
    a = make_candidate("a", None, (0, 0, 10, 10))
    b = make_candidate("b", 2020, (5, 5, 15, 15))

    selected, _ = find_intersecting_datasets([a, b], aoi, mode="all")

    assert {c.name for c in selected} == {"a", "b"}


def test_estimated_points_in_aoi_scales_with_overlap_area():
    aoi = box(0, 0, 5, 10)  # half of the 10x10 dataset extent
    candidate = make_candidate("half_overlap", 2020, (0, 0, 10, 10), num_points=1000)

    estimate = candidate.estimated_points_in_aoi(aoi)

    assert 400 <= estimate <= 600
