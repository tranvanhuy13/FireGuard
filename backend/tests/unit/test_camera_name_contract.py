"""Camera names are plain text, with the API's existing 255-character limit."""
import pytest
from pydantic import ValidationError
from app.cameras.schemas import CameraModel


def test_accepts_maximum_length_name():  # [TC_CAM_045]
    assert CameraModel(name='A' * 255).name == 'A' * 255


@pytest.mark.parametrize('name', ['A' * 256, 'A' * 500, '', '   '])
def test_rejects_invalid_length_or_blank_name(name):  # [TC_CAM_046, TC_CAM_047, TC_CAM_048, TC_CAM_049]
    with pytest.raises(ValidationError):
        CameraModel(name=name)


def test_preserves_html_looking_name_as_plain_text():  # [TC_CAM_050]
    name = '<script>alert(1)</script>'
    assert CameraModel(name=name).name == name
