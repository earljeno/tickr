from datetime import datetime, time
from unittest.mock import patch

from models.models import Attendance, Schedule, User, db
from utils.timezone import MANILA_TZ


def test_on_duty_unauthenticated(client):
    """Unauthenticated users cannot access the on-duty roster."""
    res = client.get("/api/on-duty")
    assert res.status_code in [302, 401]


def test_on_duty_authenticated_gia_empty(app, gia_client):
    """Authenticated GIA can access /api/on-duty and sees formatted structure."""
    res = gia_client.get("/api/on-duty")
    assert res.status_code == 200
    data = res.get_json()
    assert data["success"] is True
    assert "assistants" in data
    assert "counts" in data
    assert data["current_user_id"] == "2024001"
    assert data["current_user_lab"] == "Lab 101"


def test_on_duty_active_and_scheduled_status(app, gia_client):
    """Test active clock-in vs scheduled on-duty status evaluation."""
    fixed_now = datetime(2026, 11, 26, 10, 0, 0, tzinfo=MANILA_TZ)  # Thursday 10:00 AM

    with app.app_context():
        # Create second active GIA
        gia2 = User(
            user_id="2024003",
            first_name="Alice",
            last_name="Guo",
            role="gia",
            status="active",
            laboratory="Lab 101",
        )
        gia2.set_password("admin123")
        db.session.add(gia2)

        # Create third GIA in another lab scheduled later
        gia3 = User(
            user_id="2024004",
            first_name="Bob",
            last_name="Builder",
            role="gia",
            status="active",
            laboratory="Lab 202",
        )
        gia3.set_password("admin123")
        db.session.add(gia3)

        # Schedules for Thursday (tth)
        # John (2024001) already has 8:00 - 17:00 from conftest
        # Alice (2024003) has 8:00 - 12:00
        sched_alice = Schedule(
            user_id="2024003",
            day="tth",
            start_time=time(8, 0),
            end_time=time(12, 0),
        )
        db.session.add(sched_alice)

        # Bob (2024004) has upcoming shift 13:00 - 17:00
        sched_bob = Schedule(
            user_id="2024004",
            day="tth",
            start_time=time(13, 0),
            end_time=time(17, 0),
        )
        db.session.add(sched_bob)

        # John (2024001) is actively clocked in at 9:00 AM
        att_john = Attendance(
            user_id="2024001",
            date=fixed_now.date(),
            clock_in=time(9, 0),
            clock_out=None,
        )
        db.session.add(att_john)

        db.session.commit()

    with patch("routes.api.get_now", return_value=fixed_now):
        res = gia_client.get("/api/on-duty")
        assert res.status_code == 200
        data = res.get_json()

        assert data["success"] is True
        counts = data["counts"]
        assert counts["active"] == 1  # John is clocked in
        assert counts["scheduled"] == 1  # Alice is scheduled 8-12 at 10 AM, but not clocked in
        assert counts["total_on_duty"] == 2

        # Verify chronological duty start and name sorting:
        # Alice (08:00) -> John (08:00) -> Bob (13:00)
        assert data["assistants"][0]["user_id"] == "2024003"  # Alice
        assert data["assistants"][1]["user_id"] == "2024001"  # John
        assert data["assistants"][2]["user_id"] == "2024004"  # Bob

        assistants = {a["user_id"]: a for a in data["assistants"]}

        # John Doe (2024001): Active Now
        john = assistants["2024001"]
        assert john["status"] == "active"
        assert john["is_on_duty_now"] is True
        assert john["is_current_user"] is True
        assert john["clock_in_time"] == "9:00 AM"
        assert "1h 0m" in john["active_duration"]

        # Alice (2024003): Based on Schedule
        alice = assistants["2024003"]
        assert alice["status"] == "scheduled"
        assert alice["is_on_duty_now"] is True
        assert alice["is_current_user"] is False
        assert alice["is_same_lab"] is True

        # Bob (2024004): Upcoming shift
        bob = assistants["2024004"]
        assert bob["status"] == "upcoming"
        assert bob["is_on_duty_now"] is False
        assert bob["is_same_lab"] is False


def test_on_duty_completed_shift(app, gia_client):
    """Test user who completed shift earlier today is marked completed."""
    fixed_now = datetime(2026, 11, 26, 18, 0, 0, tzinfo=MANILA_TZ)  # Thursday 6:00 PM

    with app.app_context():
        # John clocked in 8:00 AM and clocked out 17:00 PM
        att = Attendance(
            user_id="2024001",
            date=fixed_now.date(),
            clock_in=time(8, 0),
            clock_out=time(17, 0),
        )
        db.session.add(att)
        db.session.commit()

    with patch("routes.api.get_now", return_value=fixed_now):
        res = gia_client.get("/api/on-duty")
        assert res.status_code == 200
        data = res.get_json()

        john = next(a for a in data["assistants"] if a["user_id"] == "2024001")
        assert john["status"] == "completed"
        assert john["is_on_duty_now"] is False


def test_on_duty_shift_completed_within_scheduled_window(app, gia_client):
    """Test user who completed shift early within scheduled window is marked completed, not based on schedule."""
    fixed_now = datetime(2026, 11, 26, 10, 30, 0, tzinfo=MANILA_TZ)  # Thursday 10:30 AM (during 8:00 - 17:00 shift)

    with app.app_context():
        # John clocked in 8:00 AM and clocked out 10:00 AM (duty done)
        att = Attendance(
            user_id="2024001",
            date=fixed_now.date(),
            clock_in=time(8, 0),
            clock_out=time(10, 0),
        )
        db.session.add(att)
        db.session.commit()

    with patch("routes.api.get_now", return_value=fixed_now):
        res = gia_client.get("/api/on-duty")
        assert res.status_code == 200
        data = res.get_json()

        john = next(a for a in data["assistants"] if a["user_id"] == "2024001")
        # Should be completed, NOT "scheduled" / "Based on Schedule"
        assert john["status"] == "completed"
        assert john["status_label"] == "Shift Completed"
        assert john["is_on_duty_now"] is False
        assert "Clocked out at 10:00 AM" in john["details"]
        assert data["counts"]["scheduled"] == 0
        assert data["counts"]["active"] == 0


def test_on_duty_special_user_not_on_active_duty_unless_clocked_in(app, gia_client, monkeypatch):
    """Special user ID is shown in All Today, but not on active duty unless actually clocked in."""
    monkeypatch.setenv("SPECIAL_USER_IDS", "2024001")
    fixed_now = datetime(2026, 11, 26, 10, 0, 0, tzinfo=MANILA_TZ)

    # 1. When not clocked in: off duty (not on active duty), but still included in All Today
    with patch("routes.api.get_now", return_value=fixed_now):
        res = gia_client.get("/api/on-duty")
        assert res.status_code == 200
        data = res.get_json()
        assert data["success"] is True

        john = next(a for a in data["assistants"] if a["user_id"] == "2024001")
        assert john["status"] == "off_duty"
        assert john["status_label"] == "Off Duty"
        assert john["badge_class"] == "off"
        assert john["details"] == "Shift: Unavailable (Not clocked in)"
        assert john["is_on_duty_now"] is False
        assert john["has_schedule_today"] is True
        assert data["counts"]["scheduled"] == 0
        assert data["counts"]["active"] == 0
        assert data["counts"]["total_today"] == 1

    # 2. When actually clocked in: active, is_on_duty_now is True
    with app.app_context():
        att = Attendance(
            user_id="2024001",
            date=fixed_now.date(),
            clock_in=time(9, 30),
            clock_out=None,
        )
        db.session.add(att)
        db.session.commit()

    with patch("routes.api.get_now", return_value=fixed_now):
        res2 = gia_client.get("/api/on-duty")
        assert res2.status_code == 200
        data2 = res2.get_json()

        john2 = next(a for a in data2["assistants"] if a["user_id"] == "2024001")
        assert john2["status"] == "active"
        assert john2["status_label"] == "Active Now"
        assert john2["badge_class"] == "active"
        assert john2["is_on_duty_now"] is True
        assert john2["has_schedule_today"] is True
        assert data2["counts"]["active"] == 1
        assert data2["counts"]["total_today"] == 1
