"""Offline regressions: detection rules, model scheduling, and settings.
Run: python -m unittest discover -s tests -p test_realtime_detection.py
"""

from tests.source import application_source
import ast
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from app.detection.rules import read_settings, filter_detections, confirm_frame
from app.detection.scheduler import InferenceScheduler


def detection(name="smoke", confidence=0.8):
    return {"class": name, "confidence": confidence, "bbox": [4, 20, 50, 50]}


def wait_for(predicate, timeout=4):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(0.01)
    raise AssertionError("Timed out waiting for condition")


class RulesTests(unittest.TestCase):
    def test_retired_keys_do_not_affect_runtime_defaults(self):  # [TC_DET_020]
        values = {"ai_confidence_threshold": "0.99", "ai_persistence_frames": "30", "ai_cooldown_seconds": "3600"}
        self.assertEqual(read_settings(lambda key, default: values.get(key, default)),
                         {"fire": .5, "smoke": .3, "persistence": 2, "cooldown": 15})

    def test_canonical_thresholds(self):  # [TC_DET_016]
        values = {"fire_threshold": "30", "smoke_threshold": "70", "persistence": "3"}
        settings = read_settings(lambda key, default: values.get(key, default))
        self.assertEqual(settings["fire"], 0.3)
        self.assertEqual(settings["smoke"], 0.7)
        self.assertEqual(settings["persistence"], 3)
        self.assertEqual([d["class"] for d in filter_detections([
            detection("Flame", 0.4), detection("Smoke", 0.6), detection("person", 0.99)
        ], settings)], ["fire"])

    def test_invalid_settings_and_multiple_boxes(self):  # [TC_DET_015]
        settings = read_settings(lambda key, default: "nan")
        self.assertEqual(settings["smoke"], 0.3)
        streak = {}
        self.assertEqual(confirm_frame(streak, [detection(), detection()], 2), {})
        self.assertEqual(streak["smoke"], 1)
        self.assertIn("smoke", confirm_frame(streak, [detection()], 2))
        confirm_frame(streak, [], 2)
        self.assertEqual(confirm_frame(streak, [detection()], 2), {})

    def test_high_confidence_still_requires_confirmation(self):  # [TC_DET_014]
        self.assertEqual(confirm_frame({}, [detection(confidence=0.99)], 2), {})


class SchedulerTests(unittest.TestCase):
    def test_camera_priority_and_no_concurrent_model_calls(self):  # [TC_DET_017]
        first_started, release = threading.Event(), threading.Event()
        calls = []
        def process(frame):
            calls.append(frame)
            if frame == "first":
                first_started.set()
                self.assertTrue(release.wait(2))
            return frame, []
        scheduler = InferenceScheduler(Mock(process_frame=process))
        first = threading.Thread(target=lambda: scheduler.detect("first", background=True))
        bg_thread = threading.Thread(target=lambda: scheduler.detect("background", background=True))
        camera = threading.Thread(target=lambda: scheduler.detect("camera"))
        first.start()
        self.assertTrue(first_started.wait(1))
        bg_thread.start()
        camera.start()
        wait_for(lambda: scheduler._cameras_waiting == 1)
        release.set()
        for thread in (first, bg_thread, camera):
            thread.join(2)
            self.assertFalse(thread.is_alive())
        self.assertEqual(calls, ["first", "camera", "background"])

    def test_cancel_before_model_call(self):  # [TC_DET_018]
        model = Mock()
        cancelled = threading.Event()
        cancelled.set()
        with self.assertRaises(InterruptedError):
            InferenceScheduler(model).detect(None, background=True, cancelled=cancelled)
        model.process_frame.assert_not_called()


class SettingsTests(unittest.TestCase):
    def setUp(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.auth.dependencies import get_current_user
        from app.settings import routes as settings_routes

        self.values = {"fire_threshold": "50", "smoke_threshold": "30", "persistence": "2", "cooldown": "15"}
        self.database = Mock()
        self.database.get_setting.side_effect = lambda key, default=None: self.values.get(key, default)
        self.database.get_all_settings.side_effect = lambda: dict(self.values)
        self.database.set_setting.side_effect = lambda key, value: self.values.update({key: value})

        app = FastAPI()
        app.include_router(settings_routes.router)
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1, role="admin")

        self._patches = [
            patch.object(settings_routes, "database", self.database),
            patch.object(settings_routes.notification, "configuration_status", return_value=({}, {})),
        ]
        for p in self._patches:
            p.start()
            self.addCleanup(p.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def test_ui_settings_expose_effective_values_and_update_rules(self):  # [TC_CFG_007]
        res_get = self.client.get("/settings")
        self.assertEqual(res_get.status_code, 200)
        self.assertEqual(float(res_get.json()["settings"]["smoke_threshold"]), 30)
        res_post = self.client.post("/settings", json={"key": "smoke_threshold", "value": "80"})
        self.assertEqual(res_post.status_code, 200)
        settings = read_settings(lambda key, default: self.values.get(key, default))
        self.assertEqual(settings["smoke"], 0.8)
        self.assertEqual(settings["fire"], 0.5)
        self.assertEqual(filter_detections([detection(confidence=0.7)], settings), [])

    def test_invalid_settings_are_rejected(self):  # [TC_CFG_006]
        for key, value in [("smoke_threshold", "nan"), ("fire_threshold", "101"),
                           ("persistence", "0"), ("persistence", "1.5"), ("cooldown", "-1")]:
            with self.subTest(key=key, value=value):
                res = self.client.post("/settings", json={"key": key, "value": value})
                self.assertEqual(res.status_code, 400)
        self.database.set_setting.assert_not_called()

    def test_retired_keys_are_hidden_and_cannot_be_recreated(self):  # [TC_CFG_014]
        for key in ("ai_confidence_threshold", "ai_persistence_frames", "ai_cooldown_seconds"):
            self.values[key] = "1"
            with self.subTest(key=key):
                res_post = self.client.post("/settings", json={"key": key, "value": "1"})
                self.assertEqual(res_post.status_code, 400)
                res_get = self.client.get("/settings")
                self.assertEqual(res_get.status_code, 200)
                self.assertNotIn(key, res_get.json()["settings"])
        self.database.set_setting.assert_not_called()


if __name__ == "__main__":
    unittest.main()
