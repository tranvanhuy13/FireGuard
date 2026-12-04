import logging
from fastapi import APIRouter, Depends
from app.auth.dependencies import get_current_user, require_admin
from app.notifications import service as notification

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/test-notification", dependencies=[Depends(require_admin)])
def test_notification(current_user=Depends(get_current_user)):
    """Trigger a test notification."""
    from app.auth.audit import log_action
    results = notification.trigger_notifications("fire", .968, None, camera_name="Camera thử nghiệm",
                                                 is_test=True, bypass_cooldown=True, owner_user_id=current_user.id)
    results = results if isinstance(results, dict) else {}
    sent = sum(result.get("status") == "sent" for result in results.values())
    status = "ok" if results and sent == len(results) else "partial" if sent else "error"
    log_action(current_user, "notification.test", "system", detail=f"status:{status}")
    return {"status": status, "channels": results,
            "message": "Test notification sent" if status == "ok" else
                       "Some channels did not send; check per-channel outcomes" if status == "partial" else
                       "No notification sent; check enabled channels, credentials and recipients"}
