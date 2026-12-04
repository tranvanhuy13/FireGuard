"""Offline unit tests covering high-priority gaps: FireDetector, camera streaming, and ListTimingMiddleware."""
import asyncio
import sys
import types
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest
from fastapi import HTTPException

from app.cameras import streaming as cam_streaming
from app.core.timing import ListTimingMiddleware


class _FakeTensor:
    def __init__(self, values):
        self._values = values

    def tolist(self):
        return list(self._values)


class TestFireDetector:
    def _import_detector(self, fake_yolo_cls):
        fake_ultralytics = types.ModuleType("ultralytics")
        fake_ultralytics.YOLO = fake_yolo_cls
        with patch.dict(sys.modules, {"ultralytics": fake_ultralytics}):
            sys.modules.pop("app.detection.detector", None)
            from app.detection.detector import FireDetector
            return FireDetector

    def test_init_requires_both_fire_and_smoke_classes(self):  # [TC_DET_006]
        missing_smoke_model = Mock(names={0: "fire", 1: "person"})
        FireDetector = self._import_detector(Mock(return_value=missing_smoke_model))
        with pytest.raises(ValueError, match="fire and smoke"):
            FireDetector("missing_smoke.pt")

        empty_names_model = Mock(names={})
        FireDetector = self._import_detector(Mock(return_value=empty_names_model))
        with pytest.raises(ValueError, match="fire and smoke"):
            FireDetector("empty.pt")

    def test_process_frame_extracts_detections_and_handles_empty_results(self):  # [TC_DET_007]
        box1 = SimpleNamespace(cls=[0], conf=[0.87], xyxy=[_FakeTensor([10.0, 20.0, 100.0, 200.0])])
        box2 = SimpleNamespace(cls=[1], conf=[0.42], xyxy=[_FakeTensor([5.0, 6.0, 50.0, 60.0])])
        fake_model = Mock(names={0: "Fire", 1: "Smoke"})
        fake_model.side_effect = [
            [SimpleNamespace(boxes=[box1, box2])],
            [SimpleNamespace(boxes=[])],
        ]
        FireDetector = self._import_detector(Mock(return_value=fake_model))
        detector = FireDetector("best.pt")
        assert detector.supported_classes == ["fire", "smoke"]

        sentinel_frame = object()
        out_frame, detections = detector.process_frame(sentinel_frame)
        assert out_frame is sentinel_frame
        assert detections == [
            {"class": "Fire", "confidence": 0.87, "bbox": [10.0, 20.0, 100.0, 200.0]},
            {"class": "Smoke", "confidence": 0.42, "bbox": [5.0, 6.0, 50.0, 60.0]},
        ]
        fake_model.assert_any_call(sentinel_frame, conf=0.01, verbose=False)

        _, empty_detections = detector.process_frame(sentinel_frame)
        assert empty_detections == []


class TestCameraStreaming:
    def test_generate_camera_stream_sends_frame_and_stops_on_disconnect(self):  # [TC_DET_008]
        cam = SimpleNamespace(running=True, is_active=True, owner_user_id=1)
        mgr = SimpleNamespace(
            cameras={10: cam},
            get_frame_id=Mock(return_value=1),
            get_jpeg=Mock(return_value=(1, b"\xff\xd8JPEG")),
        )
        disconnect_states = iter([False, True])
        req = SimpleNamespace(
            query_params={"token": "tok"},
            is_disconnected=AsyncMock(side_effect=lambda: next(disconnect_states)),
        )

        async def collect():
            chunks = []
            with patch.object(cam_streaming, "runtime", SimpleNamespace(camera_manager=mgr)), \
                 patch.object(cam_streaming, "stream_is_authorized", return_value=SimpleNamespace(id=1)):
                async for chunk in cam_streaming.generate_camera_stream(10, req):
                    chunks.append(chunk)
            return chunks

        chunks = asyncio.run(collect())
        assert len(chunks) == 1
        assert b"Content-Type: image/jpeg\r\n\r\n\xff\xd8JPEG\r\n" in chunks[0]

    def test_generate_camera_stream_stops_for_inactive_or_wrong_owner_or_expired_token(self):  # [TC_DET_009]
        req = SimpleNamespace(query_params={"token": "tok"}, is_disconnected=AsyncMock(return_value=False))

        for cam, auth_user in [
            (SimpleNamespace(running=True, is_active=False, owner_user_id=1), SimpleNamespace(id=1)),
            (SimpleNamespace(running=False, is_active=True, owner_user_id=1), SimpleNamespace(id=1)),
            (SimpleNamespace(running=True, is_active=True, owner_user_id=2), SimpleNamespace(id=1)),
            (SimpleNamespace(running=True, is_active=True, owner_user_id=1), None),
        ]:
            mgr = SimpleNamespace(cameras={10: cam}, get_frame_id=Mock(), get_jpeg=Mock())

            async def collect():
                with patch.object(cam_streaming, "runtime", SimpleNamespace(camera_manager=mgr)), \
                     patch.object(cam_streaming, "stream_is_authorized", return_value=auth_user):
                    return [c async for c in cam_streaming.generate_camera_stream(10, req)]

            assert asyncio.run(collect()) == []
            mgr.get_jpeg.assert_not_called()

    def test_video_feed_default_returns_404_when_no_owned_camera(self):  # [TC_DET_010]
        mgr = SimpleNamespace(cameras={1: SimpleNamespace(owner_user_id=99)})
        req = SimpleNamespace()
        with patch.object(cam_streaming, "runtime", SimpleNamespace(camera_manager=mgr)):
            with pytest.raises(HTTPException) as exc:
                asyncio.run(cam_streaming.video_feed_default(req, current_user=SimpleNamespace(id=1)))
            assert exc.value.status_code == 404

    def test_ws_detections_isolates_owner_and_exits_on_reauth_failure(self):  # [TC_DET_011]
        mgr = SimpleNamespace(
            cameras={
                1: SimpleNamespace(owner_user_id=10),
                2: SimpleNamespace(owner_user_id=20),
            },
            detection_states=Mock(return_value=[
                {"camera_id": 1, "fire": True},
                {"camera_id": 2, "fire": True},
            ]),
        )

        # Case 1: initial auth fails -> never accepts
        ws_denied = SimpleNamespace(accept=AsyncMock(), send_json=AsyncMock(), state=SimpleNamespace())
        with patch.object(cam_streaming, "authorize_websocket", AsyncMock(return_value=False)):
            asyncio.run(cam_streaming.camera_detection_updates(ws_denied))
        ws_denied.accept.assert_not_called()

        # Case 2: initial auth succeeds, sends only owner's camera, then exits when re-auth fails
        ws_ok = SimpleNamespace(
            accept=AsyncMock(),
            send_json=AsyncMock(),
            state=SimpleNamespace(media_user=SimpleNamespace(id=10)),
        )
        auth_results = AsyncMock(side_effect=[True, False])
        clock_ticks = iter([0.0, 1.0, 31.0])
        with patch.object(cam_streaming, "runtime", SimpleNamespace(camera_manager=mgr)), \
             patch.object(cam_streaming, "authorize_websocket", auth_results), \
             patch.object(cam_streaming, "time", SimpleNamespace(monotonic=lambda: next(clock_ticks, 31.0))), \
             patch.object(cam_streaming.asyncio, "sleep", AsyncMock()):
            asyncio.run(cam_streaming.camera_detection_updates(ws_ok))

        ws_ok.accept.assert_awaited_once()
        ws_ok.send_json.assert_awaited_once_with({"cameras": [{"camera_id": 1, "fire": True}]})


class TestListTimingMiddleware:
    def test_adds_server_timing_and_no_store_on_list_endpoints_only(self):  # [TC_SYS_007]
        async def app(scope, receive, send):
            await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"application/json")]})
            await send({"type": "http.response.body", "body": b"{}"})

        mw = ListTimingMiddleware(app)

        for path in ("/history", "/audit-log"):
            sent = []
            scope = {"type": "http", "path": path, "state": {"auth_ms": 12.5}}
            asyncio.run(mw(scope, AsyncMock(), AsyncMock(side_effect=sent.append)))
            headers = dict(sent[0]["headers"])
            assert b"server-timing" in headers
            assert b"auth;dur=12.5" in headers[b"server-timing"]
            assert headers[b"cache-control"] == b"no-store"

        # Non-list path passes through untouched
        sent_other = []
        asyncio.run(mw({"type": "http", "path": "/cameras"}, AsyncMock(), AsyncMock(side_effect=sent_other.append)))
        headers_other = dict(sent_other[0]["headers"])
        assert b"server-timing" not in headers_other
        assert b"cache-control" not in headers_other

    def test_propagates_downstream_exception(self):  # [TC_SYS_008]
        async def failing_app(scope, receive, send):
            raise RuntimeError("db timeout")

        mw = ListTimingMiddleware(failing_app)
        with pytest.raises(RuntimeError, match="db timeout"):
            asyncio.run(mw({"type": "http", "path": "/history"}, AsyncMock(), AsyncMock()))
