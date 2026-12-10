"""Unit tests for pin coordinate validation and dynamic poster location attachment."""
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
import uuid

from app.core.geo import attach_poster_coordinates, to_wkt_point, valid_coordinates
from app.crud.job import get_open_jobs_nearby
from app.crud.service import get_services_nearby
from app.models.job import Job
from app.models.service import ServiceListing


def test_valid_coordinates_rejects_null_island_and_out_of_range():
    assert valid_coordinates(0, 0) == (None, None)
    assert valid_coordinates(0.0, 0.0) == (None, None)
    assert valid_coordinates(None, 3.3792) == (None, None)
    assert valid_coordinates(91.0, 3.3792) == (None, None)
    assert valid_coordinates(6.5244, 181.0) == (None, None)
    assert valid_coordinates(float("nan"), 3.3792) == (None, None)
    assert valid_coordinates(6.5244, 3.3792) == (6.5244, 3.3792)


def test_job_and_service_models_treat_zero_zero_as_none():
    job = Job(title="Zero pin", description="Test", client_id=uuid.uuid4())
    job.location = to_wkt_point(0.0, 0.0)
    assert job.latitude is None
    assert job.longitude is None

    service = ServiceListing(
        title="Zero svc",
        provider_id=uuid.uuid4(),
        category_id=uuid.uuid4(),
        location=to_wkt_point(0.0, 0.0),
    )
    assert service.latitude is None
    assert service.longitude is None


def test_attach_poster_coordinates_does_not_mutate_listing_location():
    job = Job(title="No coords job", description="Needs help", client_id=uuid.uuid4())
    job.location = None
    attach_poster_coordinates(job, 6.4541, 3.3947)
    assert job.location is None
    assert job.latitude is None
    assert job.longitude is None
    assert job.poster_latitude == 6.4541
    assert job.poster_longitude == 3.3947

    attach_poster_coordinates(job, 0.0, 0.0)
    assert job.poster_latitude is None
    assert job.poster_longitude is None


async def test_get_open_jobs_nearby_attaches_poster_coords_and_unlocated():
    job_with_own = Job(
        id=uuid.uuid4(),
        client_id=uuid.uuid4(),
        title="Own coords",
        description="Has location",
        price=5000,
        status="open",
        location=to_wkt_point(6.5244, 3.3792),
    )
    job_with_poster_only = Job(
        id=uuid.uuid4(),
        client_id=uuid.uuid4(),
        title="Poster coords",
        description="Inherits live poster location",
        price=7000,
        status="open",
        location=None,
    )
    job_unlocated = Job(
        id=uuid.uuid4(),
        client_id=uuid.uuid4(),
        title="Unlocated job",
        description="Neither listing nor poster has coordinates",
        price=9000,
        status="open",
        location=None,
    )

    fake_result = SimpleNamespace(
        all=lambda: [
            (job_with_own, 1200.0, 6.6, 3.5),
            (job_with_poster_only, 2500.0, 6.45, 3.40),
            (job_unlocated, None, None, None),
        ]
    )
    fake_db = AsyncMock()
    fake_db.execute = AsyncMock(return_value=fake_result)

    results = await get_open_jobs_nearby(
        fake_db, 6.52, 3.38, radius_km=10.0, include_unlocated=True
    )

    assert len(results) == 3
    assert results[0].latitude == 6.5244
    assert results[0].distance_km == 1.2
    assert results[1].location is None
    assert results[1].latitude is None
    assert results[1].poster_latitude == 6.45
    assert results[1].poster_longitude == 3.40
    assert results[2].latitude is None
    assert results[2].poster_latitude is None
    assert results[2].distance_km is None


async def test_get_services_nearby_attaches_provider_coords():
    svc = ServiceListing(
        id=uuid.uuid4(),
        provider_id=uuid.uuid4(),
        category_id=uuid.uuid4(),
        title="Plumber",
        price=8000,
        location=to_wkt_point(6.50, 3.37),
        created_at=datetime.now(timezone.utc),
    )
    fake_result = SimpleNamespace(all=lambda: [(svc, 950.0, 1, 6.51, 3.38)])
    fake_db = AsyncMock()
    fake_db.execute = AsyncMock(return_value=fake_result)

    results = await get_services_nearby(
        fake_db, 6.50, 3.37, radius_km=10.0, include_unlocated=True
    )
    assert len(results) == 1
    assert results[0].poster_latitude == 6.51
    assert results[0].poster_longitude == 3.38
    assert results[0].distance_km == 0.95
