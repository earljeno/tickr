from datetime import date, time

from models.models import Attendance, GlobalSettings, Schedule, db
from tasks import auto_clock_out, auto_clock_out_strict_shift


def test_admin_dashboard_view(admin_client):
    res = admin_client.get("/admin/dashboard")
    assert res.status_code == 200
    assert b"Dashboard" in res.data


def test_admin_users_view(admin_client):
    res = admin_client.get("/admin/users")
    assert res.status_code == 200
    assert b"User Management" in res.data or b"View Users" in res.data


def test_admin_schedule_view(admin_client):
    res = admin_client.get("/admin/gia-schedule")
    assert res.status_code == 200
    assert b"Schedule" in res.data


def test_admin_daily_logs_view(admin_client):
    res = admin_client.get("/admin/daily-logs")
    assert res.status_code == 200
    assert b"Daily Logs" in res.data


def test_admin_audit_logs_view(admin_client):
    res = admin_client.get("/admin/audit-logs")
    assert res.status_code == 200
    assert b"Audit Logs" in res.data


def test_admin_settings_view(admin_client):
    res = admin_client.get("/admin/settings")
    assert res.status_code == 200
    assert b"Settings" in res.data


def test_admin_profile_view(admin_client):
    res = admin_client.get("/admin/profile")
    assert res.status_code == 200
    assert b"Profile" in res.data


def test_account_settings_redirects_to_profile(admin_client):
    res = admin_client.get("/admin/account-settings")
    assert res.status_code == 302
    assert "/admin/profile" in res.headers["Location"]


def test_export_pdf_view(admin_client):
    res = admin_client.get("/admin/export?month=2026-11")
    assert res.status_code == 200
    assert b"DAILY TIME RECORD" in res.data or b"DTR" in res.data


def test_gia_logs_view(admin_client):
    res = admin_client.get("/admin/gia-logs")
    assert res.status_code == 200
    assert b"GIA Logs & Analytics" in res.data


def test_export_gia_logs_csv(admin_client):
    res = admin_client.get("/api/export-gia-logs?user_id=2024001&month=2026-11")
    assert res.status_code == 200
    assert res.headers.get("Content-Type") == "text/csv; charset=utf-8"



def test_auto_clock_out_task(app):
    with app.app_context():
        # Create an old lingering open record from yesterday
        yesterday = date(2026, 11, 1)
        record = Attendance(
            user_id="2024001",
            date=yesterday,
            clock_in=time(8, 0),
            clock_out=None,
        )
        db.session.add(record)
        db.session.commit()

        # Run task
        updated = auto_clock_out()
        assert updated >= 1

        # Verify record was closed
        reloaded = db.session.get(Attendance, record.id)
        assert reloaded.clock_out is not None


def test_auto_clock_out_strict_shift_task(app):
    with app.app_context():
        settings = GlobalSettings.get_or_create()
        settings.enable_strict_schedule = True
        db.session.commit()

        # Monday: 2026-11-23
        target_monday = date(2026, 11, 23)

        # Set user schedule on Monday (mw) with any start time (e.g., 13:00 / 1:00 PM) and end time 20:30 (8:30 PM)
        sched = Schedule.query.filter_by(user_id="2024001", day="mw").first()
        if not sched:
            sched = Schedule(user_id="2024001", day="mw")
            db.session.add(sched)
        sched.start_time = time(13, 0)
        sched.end_time = time(20, 30)
        sched.is_open_time = False

        # Create open attendance record on that Monday
        record = Attendance(
            user_id="2024001",
            date=target_monday,
            clock_in=time(13, 5),
            clock_out=None,
        )
        db.session.add(record)
        db.session.commit()

        # Execute task for that Monday
        updated = auto_clock_out_strict_shift(target_date=target_monday)
        assert updated == 1

        reloaded = db.session.get(Attendance, record.id)
        assert reloaded.clock_out == time(20, 30)


def test_auto_clock_out_strict_endpoint(client, app):
    with app.app_context():
        app.config["CRON_SECRET_KEY"] = "super-secret-cron-key"

        # Unauthorized attempt
        res = client.post("/api/tasks/auto-clock-out-strict")
        assert res.status_code == 401

        # Authorized attempt with header
        res = client.post(
            "/api/tasks/auto-clock-out-strict",
            headers={"X-Cron-Key": "super-secret-cron-key"},
        )
        assert res.status_code == 200
        data = res.get_json()
        assert data["success"] is True
        assert "updated_count" in data


def test_user_admin_format_name(app):
    from models.models import User

    with app.app_context():
        u1 = User(user_id="99001", first_name="Juan", last_name="Santos", middle_name="Mercado")
        assert u1.admin_format_name == "Santos, Juan M."

        u2 = User(user_id="99002", first_name="Maria", last_name="Dela Cruz", middle_name="")
        assert u2.admin_format_name == "Dela Cruz, Maria"

        u3 = User(user_id="99003", first_name="Pedro", last_name="Penduko", middle_name=None)
        assert u3.admin_format_name == "Penduko, Pedro"


def test_admin_user_list_sorting(admin_client, app):
    from models.models import User

    with app.app_context():
        # Clean up any test users if present
        User.query.filter(User.user_id.in_(["99101", "99102", "99103", "99104"])).delete()
        db.session.commit()

        u_b = User(user_id="99101", first_name="Ana", last_name="Bautista", middle_name="C", role="gia", status="active")
        u_b.set_password("pass123")
        u_a = User(user_id="99102", first_name="Carlos", last_name="Alvarez", middle_name="B", role="gia", status="active")
        u_a.set_password("pass123")
        u_a2 = User(user_id="99103", first_name="Bernardo", last_name="Alvarez", middle_name="A", role="gia", status="active")
        u_a2.set_password("pass123")
        u_admin = User(user_id="99104", first_name="Zachary", last_name="Zuniga", role="admin", status="active")
        u_admin.set_password("pass123")

        db.session.add_all([u_b, u_a, u_a2, u_admin])
        db.session.commit()

        # Check /api/users-data sorting: admin first, then users (each group sorted by surname, first name, middle name)
        res = admin_client.get("/api/users-data?per_page=100")
        assert res.status_code == 200
        users = res.get_json()["users"]

        # Filter to our test users
        test_users = [u for u in users if u["user_id"] in ["99101", "99102", "99103", "99104"]]
        names = [f"{u['last_name']}, {u['first_name']}" for u in test_users]
        assert names == ["Zuniga, Zachary", "Alvarez, Bernardo", "Alvarez, Carlos", "Bautista, Ana"]

        # Check /api/get-schedules sorting (schedules exclude admins, sorted by surname, first name)
        sched_res = admin_client.get("/api/get-schedules?per_page=100")
        assert sched_res.status_code == 200
        sched_users = sched_res.get_json()["users"]
        test_sched_users = [u for u in sched_users if u["user_id"] in ["99101", "99102", "99103"]]
        sched_names = [f"{u['last_name']}, {u['first_name']}" for u in test_sched_users]
        assert sched_names == ["Alvarez, Bernardo", "Alvarez, Carlos", "Bautista, Ana"]

        # Clean up
        User.query.filter(User.user_id.in_(["99101", "99102", "99103", "99104"])).delete()
        db.session.commit()


def test_superadmin_hidden_from_audit_logs_and_trails(admin_client, app):
    """Superadmin activities must be hidden from /api/get-logs and dashboard recent logs."""
    from models.models import Logs

    with app.app_context():
        # Clean up any test logs
        Logs.query.filter(Logs.action.in_(["Superadmin Action", "Admin Action", "GIA Action"])).delete()
        db.session.commit()

        # Create log entries
        log_superadmin = Logs(
            user_id="superadmin",
            action="Superadmin Action",
            details="Superadmin sensitive configuration change",
        )
        log_admin = Logs(
            user_id="admin",
            action="Admin Action",
            details="Admin regular event",
        )
        log_gia = Logs(
            user_id="2024001",
            action="GIA Action",
            details="GIA clock event",
        )
        db.session.add_all([log_superadmin, log_admin, log_gia])
        db.session.commit()

    # Check /api/get-logs
    res = admin_client.get("/api/get-logs?per_page=100")
    assert res.status_code == 200
    logs = res.get_json()["logs"]
    actions = [log_entry["action"] for log_entry in logs]
    assert "Superadmin Action" not in actions
    assert "Admin Action" in actions
    assert "GIA Action" in actions

    # Check dashboard view recent logs
    dash_res = admin_client.get("/admin/dashboard")
    assert dash_res.status_code == 200
    assert b"Superadmin sensitive configuration change" not in dash_res.data
    assert b"Admin regular event" in dash_res.data or b"Admin Action" in dash_res.data

    with app.app_context():
        # Clean up
        Logs.query.filter(Logs.action.in_(["Superadmin Action", "Admin Action", "GIA Action"])).delete()
        db.session.commit()



