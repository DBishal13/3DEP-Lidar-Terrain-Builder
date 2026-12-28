import pytest

from pipeline.config import JobConfig

AOI = {"type": "Polygon", "coordinates": [[[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]]}


def test_from_dict_applies_defaults():
    job = JobConfig.from_dict({"aoi": AOI})
    assert job.products == ["dtm"]
    assert job.dataset_mode == "auto"
    assert job.output_crs is None


def test_from_dict_requires_aoi():
    with pytest.raises(ValueError, match="aoi"):
        JobConfig.from_dict({})


def test_from_dict_rejects_unknown_product():
    with pytest.raises(ValueError, match="Unknown product"):
        JobConfig.from_dict({"aoi": AOI, "products": ["dtm", "not_a_product"]})


def test_from_dict_rejects_manual_mode_without_datasets():
    with pytest.raises(ValueError, match="dataset_mode is 'manual'"):
        JobConfig.from_dict({"aoi": AOI, "dataset_mode": "manual"})


def test_from_dict_accepts_manual_mode_with_datasets():
    job = JobConfig.from_dict({"aoi": AOI, "dataset_mode": "manual", "datasets": ["USGS_LPC_CO_something"]})
    assert job.datasets == ["USGS_LPC_CO_something"]


def test_from_dict_rejects_bad_units():
    with pytest.raises(ValueError, match="contour_units"):
        JobConfig.from_dict({"aoi": AOI, "contour_units": "furlongs"})


@pytest.mark.parametrize("epsg", [3857, 4326])
def test_from_dict_rejects_crs_without_true_distances(epsg):
    with pytest.raises(ValueError, match="ground distance"):
        JobConfig.from_dict({"aoi": AOI, "output_crs": epsg})


def test_to_dict_roundtrip():
    job = JobConfig.from_dict({"aoi": AOI, "products": ["dtm", "hillshade"], "name": "my_job"})
    data = job.to_dict()
    job2 = JobConfig.from_dict(data)
    assert job2.name == "my_job"
    assert job2.products == ["dtm", "hillshade"]
